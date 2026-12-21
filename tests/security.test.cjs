/* Production functions with an isolated Prisma substitute. Never reads env files or connects to a DB.
 * The queued transactions model the league lock schedule; PostgreSQL locking still requires integration verification.
 */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const ts = require('typescript');
const root = path.resolve(__dirname, '..');
const clone = value => structuredClone(value);
const test = require('node:test');
const redirectError = Object.assign(new Error('mock redirect'), { redirect: true });

function load(file, world) {
  const module = { exports: {} };
  const mocks = {
    '@/lib/prisma': { prisma: world.db },
    '@/lib/auth': { authOptions: {} },
    'next-auth': { getServerSession: async () => {
      world.sessionCalls++;
      return world.actor ? { user: { id: world.actor } } : null;
    } },
    '@prisma/client': require('@prisma/client'),
    'next/navigation': { redirect: () => { throw redirectError; } },
    'next/cache': { revalidatePath: () => {} },
    react: { cache: fn => fn, Suspense: 'Suspense' },
    'react/jsx-runtime': { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }) },
  };
  const source = fs.readFileSync(path.join(root, file), 'utf8');
  const compiled = ts.transpileModule(source, { fileName: file, compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX,
    esModuleInterop: true,
  } }).outputText;
  const context = {
    module, exports: module.exports, console, Date: world.Clock || Date, FormData, URL, Response, AbortController, process: { env: {} },
    // Skip only the anti-bruteforce delay; production uses a real 2-second timer.
    setTimeout: world.setTimeout || (fn => { fn(); return 0; }),
    clearTimeout: world.clearTimeout || clearTimeout,
    setInterval: world.setInterval || setInterval, clearInterval,
    window: world.window, document: world.document, fetch: world.fetch,
    require: name => {
      if (world.modules?.[name]) return world.modules[name];
      if (mocks[name]) return mocks[name];
      if (name === 'server-only') return {};
      if (name === '@/lib/invite-codes.cjs') return require('../src/lib/invite-codes.cjs');
      if (name.startsWith('@/lib/')) return load('src/lib/' + name.split('/').at(-1) + '.ts', world);
      if (name.startsWith('@/actions/')) return load(`src/actions/${name.split('/').at(-1)}.ts`, world);
      if (name.startsWith('./_components/')) return load(path.posix.join(path.posix.dirname(file), name + '.tsx'), world);
      if (name.startsWith('@/components/')) {
        const label = name.split('/').at(-1);
        return new Proxy({ __esModule: true, default: label }, { get: (target, key) => target[key] ?? String(key) });
      }
      if (name === 'next/link') return { __esModule: true, default: 'Link' };
      if (name === 'lucide-react') return new Proxy({}, { get: (_, key) => String(key) });
      if (name === 'crypto' || name === 'node:crypto') return require('node:crypto');
      throw new Error(`Unexpected import: ${name}`);
    },
  };
  vm.runInNewContext(compiled, context, { filename: file });
  return module.exports;
}

function world() {
  const w = {
    actor: 'player', sessionCalls: 0, bets: [], ledgers: [], logs: [], notifications: [],
    team: 'A', nextId: 0, beforeTransaction: null, beforeMatchdayRead: null,
    league: { id: 'league', adminId: 'admin', name: 'Test', homeTeam: 'A', coinName: 'Coin', updatedAt: new Date(),
      inviteCode: 'VOLLEY-' + '1'.repeat(32), mandatoryFee: false, teams: ['A', 'B', 'C', 'D'].map(name => ({ name })) },
    md: { id: 'day', leagueId: 'league', number: 1, status: 'OPEN',
      deadline: new Date(Date.now() + 3600000), opensAt: null, restingTeam: null, mandatoryFee: false },
    matches: [{ id: 'm1', matchDayId: 'day', teamA: 'A', teamB: 'B' },
      { id: 'm2', matchDayId: 'day', teamA: 'C', teamB: 'D' }],
  };
  const matchSnapshot = () => clone({ ...w.md, matches: w.matches.map(m => ({ ...m,
    bets: w.bets.filter(b => b.matchId === m.id).map(b => ({ ...b, user: { id: b.userId, name: b.userId } })),
  })) });
  const add = (list, data) => {
    const row = { id: `record-${++w.nextId}`, ...clone(data) };
    list.push(row); return clone(row);
  };
  const matchWhere = (row, where) => Object.entries(where).every(([key, value]) => {
    if (value && typeof value === 'object') {
      if ('lt' in value) return row[key] < value.lt;
      if ('gt' in value) return row[key] > value.gt;
      if ('lte' in value) return row[key] != null && row[key] <= value.lte;
      if ('contains' in value) return String(row[key]).includes(value.contains);
      if ('in' in value) return value.in.includes(row[key]);
      if ('not' in value) return row[key] !== value.not;
    }
    return row[key] === value;
  });
  w.db = {
    league: {
      findUnique: async ({ where }) => {
        if (where.id && where.id !== w.league.id) return null;
        if (where.inviteCode && where.inviteCode !== w.league.inviteCode) return null;
        if (where.users && !w.active.has(where.users.some.id)) return null;
        return clone(w.league);
      }, update: async () => clone(w.league),
    },
    user: {
      findUnique: async ({ where }) => ({ id: where.id, name: where.id,
        leagues: [clone(w.league)] }),
      findMany: async () => ['admin', 'player'].map(id => ({ id, name: id,
        email: `${id}@example.invalid`, emailVerified: new Date(), image: null,
        memberships: [{ teamName: w.team }], ledgers: clone(w.ledgers.filter(l => l.userId === id)),
        bets: clone(w.bets.filter(b => b.userId === id)) })),
    },
    leagueMember: {
      findUnique: async () => ({ teamName: w.team }),
      upsert: async ({ update }) => { w.team = update.teamName; return { teamName: w.team }; },
    },
    matchDay: {
      findUnique: async () => {
        const snapshot = matchSnapshot();
        if (w.beforeMatchdayRead) await w.beforeMatchdayRead();
        return snapshot;
      },
      findMany: async () => [matchSnapshot()],
      update: async ({ data }) => { Object.assign(w.md, clone(data)); return clone(w.md); },
    },
    match: {
      findMany: async () => clone(w.matches),
      update: async ({ where, data }) => Object.assign(w.matches.find(m => m.id === where.id), clone(data)),
      deleteMany: async () => { w.matches = []; },
      createMany: async ({ data }) => { w.matches.push(...data.map(d => ({ id: `m-${++w.nextId}`, ...d }))); },
    },
    bet: {
      upsert: async ({ where, update, create }) => {
        const existing = w.bets.find(b => b.userId === where.userId_matchId.userId && b.matchId === where.userId_matchId.matchId);
        if (existing) return Object.assign(existing, clone(update));
        return add(w.bets, create);
      },
      update: async ({ where, data }) => Object.assign(w.bets.find(b => b.id === where.id), clone(data)),
      updateMany: async ({ where, data }) => {
        const rows = w.bets.filter(b => matchWhere(b, where));
        rows.forEach(b => Object.assign(b, clone(data)));
        return { count: rows.length };
      },
      deleteMany: async ({ where }) => { w.bets = w.bets.filter(b => !matchWhere(b, where)); },
    },
    ledger: {
      findFirst: async ({ where }) => clone(w.ledgers.find(l => matchWhere(l, where)) ?? null),
      findMany: async ({ where }) => clone(w.ledgers.filter(l => matchWhere(l, where))),
      create: async ({ data }) => add(w.ledgers, data),
      createMany: async ({ data }) => { data.forEach(d => add(w.ledgers, d)); return { count: data.length }; },
      deleteMany: async ({ where }) => { w.ledgers = w.ledgers.filter(l => !matchWhere(l, where)); },
    },
    auditLog: { create: async ({ data }) => add(w.logs, data) },
    notification: {
      create: async ({ data }) => add(w.notifications, data),
      createMany: async ({ data }) => data.forEach(d => add(w.notifications, d)),
    },
    team: { findMany: async () => clone(w.league.teams) },
    $transaction: async fn => {
      if (w.beforeTransaction) await w.beforeTransaction();
      return fn(w.db);
    },
  };
  hardenWorld(w, clone, matchSnapshot, add, matchWhere);
  return w;
}

const form = entries => {
  const f = new FormData();
  for (const [key, value] of Object.entries(entries)) f.set(key, value);
  return f;
};
async function call(fn, ...args) {
  try { return await fn(...args); } catch (e) { if (!e.redirect) throw e; }
}

function hardenWorld(w, clone, snapshot, add, matchWhere) {
  w.active = new Set(['admin', 'player']);
  w.memberships = new Map(['player', 'admin'].map(userId => [userId, {
    id: `member-${userId}`, userId, leagueId: w.league.id, teamName: 'A', activeSince: new Date(0),
  }]));
  w.events = [];
  w.rate = new Map();
  w.db.league.updateMany = async ({ where }) => {
    w.events.push('lock');
    if (w.beforeLock) { const hook = w.beforeLock; w.beforeLock = null; await hook(); }
    return { count: where.id === w.league.id ? 1 : 0 };
  };
  w.db.league.findFirst = async ({ where }) => where.id === w.league.id && w.active.has(where.users.some.id) ? clone(w.league) : null;
  w.db.league.update = async ({ data }) => {
    if (data.users?.connect) w.active.add(data.users.connect.id);
    else Object.assign(w.league, clone(data));
    return clone(w.league);
  };
  w.db.user.findFirst = async ({ where }) => w.active.has(where.id) ? { id: where.id, name: where.id } : null;
  w.db.user.update = async ({ where, data }) => { if (data.leagues?.disconnect) w.active.delete(where.id); return { id: where.id }; };
  w.db.leagueMember.findUnique = async ({ where }) => {
    const { userId, leagueId } = where.userId_leagueId;
    const member = w.memberships.get(userId);
    return member?.leagueId === leagueId ? clone(member) : null;
  };
  w.db.leagueMember.create = async ({ data }) => {
    const member = { id: `member-${data.userId}`, ...clone(data) };
    w.memberships.set(member.userId, member);
    return clone(member);
  };
  w.db.leagueMember.update = async ({ where, data }) => {
    const member = Array.from(w.memberships.values()).find(row => row.id === where.id);
    assert.ok(member, `Unknown league member: ${where.id}`);
    return clone(Object.assign(member, clone(data)));
  };
  w.db.team.findFirst = async ({ where }) => w.league.teams.find(t => t.name === where.name) ?? null;
  const readDay = async ({ where }) => {
    w.events.push('day-read');
    if (where.id && where.id !== w.md.id || where.leagueId && where.leagueId !== w.md.leagueId || where.number && where.number !== w.md.number) return null;
    return snapshot();
  };
  w.db.matchDay.findFirst = readDay;
  w.db.matchDay.findUnique = readDay;
  w.db.matchDay.count = async ({ where: { OR, ...where } }) =>
    Number(matchWhere(w.md, where) && (!OR || OR.some(condition => matchWhere(w.md, condition))));
  w.db.matchDay.aggregate = async () => ({ _max: { number: w.md.number } });
  w.db.matchDay.create = async ({ data }) => { w.createdDay = data; return data; };
  w.db.matchDay.delete = async () => { w.deletedDay = true; };
  w.db.match.count = async ({ where }) => w.matches.filter(m => (!where.matchDayId || m.matchDayId === where.matchDayId) && (!where.OR || where.OR.some(cond => matchWhere(m, cond)))).length;
  w.db.match.create = async ({ data }) => add(w.matches, data);
  w.db.bet.findMany = async ({ where }) => w.bets.filter(b => (!where.userId || b.userId === where.userId) && (!where.match?.matchDayId || w.matches.some(m => m.id === b.matchId && m.matchDayId === where.match.matchDayId)));
  w.db.bet.groupBy = async () => [];
  w.db.ledger.groupBy = async () => [];
  w.db.bet.create = async ({ data }) => add(w.bets, data);
  w.db.bet.count = async ({ where }) => w.bets.filter(b => {
    if (where.userId && b.userId !== where.userId) return false;
    const match = w.matches.find(m => m.id === b.matchId);
    return !where.match || match && (!where.match.matchDayId || match.matchDayId === where.match.matchDayId) && (!where.match.matchDay?.leagueId || where.match.matchDay.leagueId === w.md.leagueId);
  }).length;
  w.db.ledger.count = async ({ where }) => w.ledgers.filter(l => matchWhere(l, where)).length;
  w.db.$queryRaw = async (_, key, expiresAt, now, limit) => {
    const old = w.rate.get(key);
    const record = old && old.expiresAt > now ? { attempts: Math.min(old.attempts + 1, limit), expiresAt: old.expiresAt } : { attempts: 1, expiresAt };
    w.rate.set(key, record); return [{ attempts: record.attempts }];
  };
  let queue = Promise.resolve();
  w.db.$transaction = (fn, options) => {
    const run = queue.then(async () => {
      const backup = clone({ bets: w.bets, ledgers: w.ledgers, md: w.md, matches: w.matches, league: w.league, logs: w.logs, notifications: w.notifications, active: w.active, memberships: w.memberships });
      try {
        if (w.beforeTransaction) { const hook = w.beforeTransaction; w.beforeTransaction = null; await hook(); }
        assert.equal(options?.isolationLevel, 'ReadCommitted');
        return await fn(w.db);
      } catch (e) { Object.assign(w, backup); throw e; }
    });
    queue = run.catch(() => {});
    return run;
  };
}

const matchesForm = () => form({ numRows: '2', teamA_0: 'A', teamB_0: 'B', teamA_1: 'C', teamB_1: 'D' });
const resultsForm = () => form({ result_m1: '3-0', result_m2: '3-0' });
const positiveTotal = w => w.ledgers.filter(l => l.amount > 0).reduce((sum, l) => sum + l.amount, 0);
function seedScoring(w) {
  w.actor = 'admin'; w.md.deadline = new Date(Date.now() - 1000);
  w.bets.push({ id: 'b1', userId: 'player', matchId: 'm2', predictedA: 3, predictedB: 0 });
  w.ledgers.push({ userId: 'player', leagueId: 'league', matchDayId: 'day', amount: -1, reason: 'Entry Fee' });
}

test('S04: rejects huge, nonfinite and malformed match counts before entering a transaction', async () => {
  for (const input of ['9'.repeat(400), 'Infinity', '2x', '-1', '0', '33']) {
    const w = world(); w.actor = 'admin';
    await assert.rejects(() => load('src/actions/matchday.ts', w).setMatches('league', 'day', form({ numRows: input })));
    assert.equal(w.events.length, 0);
  }
});
test('match configuration accepts bounded valid input and rejects unknown or duplicate teams', async () => {
  const w = world(); w.actor = 'admin';
  await call(load('src/actions/matchday.ts', w).setMatches, 'league', 'day', matchesForm());
  assert.equal(w.matches.length, 2);
  for (const team of ['C', 'Unknown']) {
    const f = matchesForm(); f.set('teamB_0', team);
    await assert.rejects(() => load('src/actions/matchday.ts', w).setMatches('league', 'day', f));
    assert.equal(w.matches.length, 2);
  }
});
test('S05: existing membership cannot change team, including after leave and rejoin', async () => {
  const w = world(), actions = load('src/actions/league.ts', w);
  const rateLimitQuery = w.db.$queryRaw;
  w.db.$queryRaw = async (query, ...values) => {
    if (Array.isArray(query)) return rateLimitQuery(query, ...values);
    assert.match(query.text, /day\."mandatoryFee"/);
    assert.ok(query.values.includes('league'));
    assert.ok(query.values.includes('player'));
    return [];
  };
  const joining = teamName => form({ inviteCode: w.league.inviteCode, teamName });
  assert.match((await actions.joinLeague(null, joining('C'))).error, /squadra/);
  await call(actions.leaveLeague, 'league');
  assert.equal(w.active.has('player'), false);
  assert.equal(w.memberships.get('player').teamName, 'A');
  assert.match((await actions.joinLeague(null, joining('C'))).error, /squadra/);
  await call(actions.joinLeague, null, joining('A'));
  assert.equal(w.active.has('player'), true);
  assert.equal(w.memberships.get('player').teamName, 'A');
  assert.ok(w.memberships.get('player').activeSince.getTime() > 0);
});
test('S05: own-team bets and rejoining without a recoverable historical team are rejected', async () => {
  const w = world();
  await assert.rejects(() => load('src/lib/betting.ts', w).saveBets('player', 'league', 'day', form({ bet_m1: '3-0' })), /squadra/);
  w.memberships.delete('player'); w.active.delete('player');
  w.ledgers.push({ userId: 'player', leagueId: 'league', amount: -1 });
  assert.match((await load('src/actions/league.ts', w).joinLeague(null, form({ inviteCode: w.league.inviteCode, teamName: 'C' }))).error, /storica/);
});
test('S06: concurrent scoring and rescore replace payouts without duplicating money', async () => {
  const w = world(); seedScoring(w);
  const score = load('src/actions/score.ts', w).scoreMatchDay;
  await Promise.all([call(score, 'league', 'day', resultsForm()), call(score, 'league', 'day', resultsForm())]);
  assert.equal(positiveTotal(w), 1); assert.equal(w.bets[0].pointsEarned, 3);
  assert.deepEqual(w.events, ['lock', 'day-read', 'lock', 'day-read']);
  const f = resultsForm(); f.set('result_m2', '0-3');
  await call(score, 'league', 'day', f);
  assert.equal(positiveTotal(w), 1); assert.equal(w.bets[0].pointsEarned, 0);
});
test('scoring a populated day fits the transaction budget with simulated 100ms database round trips', async () => {
  const w = world(); seedScoring(w); w.bets = []; w.ledgers = [];
  w.matches = Array.from({ length: 6 }, (_, i) => ({ id: `m${i}`, matchDayId: 'day', teamA: `A${i}`, teamB: `B${i}` }));
  const f = form(Object.fromEntries(w.matches.map(m => [`result_${m.id}`, '3-0'])));
  for (let i = 0; i < 120; i++) {
    const userId = `user${i}`;
    w.ledgers.push({ userId, leagueId: 'league', matchDayId: 'day', amount: -1 });
    for (const m of w.matches) w.bets.push({ id: `${userId}-${m.id}`, userId, matchId: m.id,
      predictedA: i % 3 === 2 ? 0 : 3, predictedB: i % 3 === 0 ? 0 : i % 3 === 1 ? 1 : 3 });
  }
  for (let i = 0; i < 40; i++) w.ledgers.push({ userId: `legacy${i}`, leagueId: 'league', matchDayId: 'day', amount: -1 });
  let inTransaction = false, elapsed = 0, budget;
  for (const model of Object.values(w.db)) {
    if (!model || typeof model !== 'object') continue;
    for (const [method, query] of Object.entries(model)) model[method] = async (...args) => {
      if (inTransaction && (elapsed += 100) > budget) throw new Error('Transaction expired (simulated database latency)');
      return query(...args);
    };
  }
  const transaction = w.db.$transaction;
  w.db.$transaction = (fn, options) => transaction(async tx => {
    elapsed = 0; budget = options.timeout; inTransaction = true;
    try { return await fn(tx); } finally { inTransaction = false; }
  }, options);
  const score = load('src/actions/score.ts', w).scoreMatchDay;
  for (let run = 0; run < 2; run++) {
    if (run === 1) for (const m of w.matches) f.set(`result_${m.id}`, '0-3');
    await call(score, 'league', 'day', f);
    assert.equal(w.md.status, 'SCORED');
    assert.equal(positiveTotal(w), 160);
    for (let i = 0; i < 120; i++) {
      const bets = w.bets.filter(b => b.userId === `user${i}`);
      assert.ok(bets.every(b => b.pointsEarned === (run === 0 ? [3, 1, 0] : [0, 0, 3])[i % 3]));
      const winnings = w.ledgers.filter(l => l.userId === `user${i}` && l.amount > 0);
      assert.equal(winnings.length, i % 3 === (run === 0 ? 0 : 2) ? 1 : 0);
      if (winnings.length) assert.equal(winnings[0].amount, 3);
    }
    assert.equal(w.ledgers.filter(l => l.userId.startsWith('legacy') && l.amount === 1).length, 40);
  }
});

test('failed batch payouts roll back results, points and previous payouts together', async () => {
  const w = world(); seedScoring(w);
  const score = load('src/actions/score.ts', w).scoreMatchDay;
  await call(score, 'league', 'day', resultsForm());
  const before = clone({ matches: w.matches, bets: w.bets, ledgers: w.ledgers, md: w.md, logs: w.logs, notifications: w.notifications });
  w.db.ledger.createMany = async () => { throw new Error('Database write failed'); };
  const f = resultsForm(); f.set('result_m2', '0-3');
  await assert.rejects(() => call(score, 'league', 'day', f), /Database write failed/);
  for (const [key, value] of Object.entries(before)) assert.deepEqual(w[key], value);
});

test('8 coins split between 5 tied winners give three payouts of 2 and two of 1, stable on rescore', async () => {
  const w = world(); seedScoring(w); w.bets = []; w.ledgers = [];
  for (let i = 0; i < 8; i++) {
    const userId = `player${i}`;
    w.bets.push({ id: `bet${i}`, userId, matchId: 'm2', predictedA: i < 5 ? 3 : 0, predictedB: i < 5 ? 0 : 3 });
    w.ledgers.push({ userId, leagueId: 'league', matchDayId: 'day', amount: -1 });
  }
  const score = load('src/actions/score.ts', w).scoreMatchDay;
  // A historical day can be converted by rescore without leaving fractional credits.
  w.md.status = 'SCORED';
  for (let i = 0; i < 5; i++) w.ledgers.push({ id: `old-credit-${i}`, userId: `player${i}`, leagueId: 'league', matchDayId: 'day', amount: 1.6, reason: 'Payout MatchDay 1' });
  await call(score, 'league', 'day', resultsForm());
  const payouts = () => Object.fromEntries(w.ledgers.filter(l => l.amount > 0).map(l => [l.userId, l.amount]));
  const original = payouts(), seed = w.md.coinDrawSeed;
  assert.match(seed, /^[0-9a-f]{64}$/);
  assert.deepEqual(Object.values(original).sort(), [1, 1, 2, 2, 2]);
  assert.equal(positiveTotal(w), 8);
  assert.equal(w.ledgers.filter(l => l.reason?.includes('Sorteggio resto +1')).length, 3);
  assert.ok(w.logs.some(l => l.action === 'Sorteggio Coin' && l.details.includes(seed)));
  w.bets.reverse(); w.matches.reverse();
  await call(score, 'league', 'day', resultsForm());
  assert.equal(w.md.coinDrawSeed, seed); assert.deepEqual(payouts(), original);
  // Correcting a result and then restoring it must not reroll the original tie.
  const corrected = resultsForm(); corrected.set('result_m2', '0-3');
  await call(score, 'league', 'day', corrected);
  await call(score, 'league', 'day', resultsForm());
  assert.deepEqual(payouts(), original); assert.equal(positiveTotal(w), 8);
});

test('one winner and four seconds distribute 8 whole coins as 5 plus three prizes of 1', async () => {
  const w = world(); seedScoring(w); w.bets = []; w.ledgers = [];
  for (let i = 0; i < 8; i++) {
    const userId = `player${i}`;
    w.bets.push({ id: `bet${i}`, userId, matchId: 'm2', predictedA: i < 5 ? 3 : 0, predictedB: i === 0 ? 0 : i < 5 ? 1 : 3 });
    w.ledgers.push({ userId, leagueId: 'league', matchDayId: 'day', amount: -1 });
  }
  const score = load('src/actions/score.ts', w).scoreMatchDay;
  await call(score, 'league', 'day', resultsForm());
  const paid = w.ledgers.filter(l => l.amount > 0);
  assert.equal(paid.find(l => l.userId === 'player0').amount, 5);
  assert.equal(paid.filter(l => l.userId !== 'player0' && l.amount === 1).length, 3);
  assert.ok(paid.every(l => Number.isInteger(l.amount))); assert.equal(positiveTotal(w), 8);
});

test('integer split conserves every pool, treats ties within one coin and ignores query order', () => {
  const { splitWholeCoins } = load('src/lib/payouts.ts', world());
  for (let count = 1; count <= 20; count++) for (let pool = 0; pool <= 80; pool++) {
    const users = Array.from({ length: count }, (_, i) => `u${i}`);
    const split = splitWholeCoins(pool, users, 'fixed-test-seed', 'first');
    const amounts = Object.values(split.amounts);
    assert.equal(amounts.reduce((sum, value) => sum + value, 0), pool);
    assert.ok(amounts.every(value => Number.isInteger(value) && value >= 0));
    assert.ok(Math.max(...amounts) - Math.min(...amounts) <= 1);
    assert.equal(new Set(split.extraCoinUserIds).size, pool % count);
    assert.deepEqual(splitWholeCoins(pool, users.reverse(), 'fixed-test-seed', 'first'), split);
  }
  for (const pool of [-1, 1.5, NaN, Infinity]) assert.throws(() => splitWholeCoins(pool, ['u1'], 'seed', 'first'));
});

test('S07: betting observes scoring, membership and deadline changes after acquiring the lock', async () => {
  for (const mutate of [w => { w.md.status = 'SCORED'; }, w => { w.md.deadline = new Date(0); }, w => { w.active.delete('player'); }]) {
    const w = world(); w.beforeLock = () => mutate(w);
    await assert.rejects(() => load('src/lib/betting.ts', w).saveBets('player', 'league', 'day', form({ bet_m2: '3-0' })));
    assert.equal(w.bets.length, 0); assert.equal(w.ledgers.length, 0);
  }
});
test('S07: a deadline crossed during save rolls back both bet and fee', async () => {
  const w = world(); w.now = Date.now(); w.md.deadline = new Date(w.now + 1000);
  w.Clock = class extends Date { static now() { return w.now; } };
  const create = w.db.ledger.create;
  w.db.ledger.create = async args => { w.now += 2000; return create(args); };
  await assert.rejects(() => load('src/lib/betting.ts', w).saveBets('player', 'league', 'day', form({ bet_m2: '3-0' })));
  assert.equal(w.bets.length, 0); assert.equal(w.ledgers.length, 0);
});
test('expired and closed days can be reopened by admin, scored days stay locked; deletion remains blocked', async () => {
  for (const status of ['OPEN', 'CLOSED', 'SCORED']) {
    const w = world(); w.actor = 'admin'; w.md.status = status; w.md.deadline = new Date(0);
    const actions = load('src/actions/matchday.ts', w);
    await assert.rejects(() => actions.deleteMatchDay('league', 'day'));
    const update = () => call(actions.updateDeadline, 'league', 'day', form({ deadline: new Date(Date.now() + 3600000).toISOString() }));
    if (status === 'SCORED') {
      await assert.rejects(update); assert.equal(w.md.deadline.getTime(), 0);
    } else {
      await update(); assert.equal(w.md.status, 'OPEN'); assert.ok(w.md.deadline.getTime() > Date.now());
      assert.ok(w.notifications.some(n => n.type === 'DEADLINE_CHANGED'));
    }
    assert.equal(w.deletedDay, undefined);
  }
});
test('scoring before the deadline and scoring by a nonadmin fail without modifying ledgers', async () => {
  const w = world(); w.actor = 'admin';
  await assert.rejects(() => load('src/actions/score.ts', w).scoreMatchDay('league', 'day', resultsForm()), /scadenza/);
  w.actor = 'player'; w.md.deadline = new Date(0);
  await assert.rejects(() => load('src/actions/score.ts', w).scoreMatchDay('league', 'day', resultsForm()), /Unauthorized/);
  assert.equal(w.ledgers.length, 0);
});
test('S10: admin proxy cannot overwrite an existing personal prediction', async () => {
  const w = world(); w.actor = 'admin'; w.bets.push({ userId: 'player', matchId: 'm2', predictedA: 0, predictedB: 3 });
  await assert.rejects(() => load('src/lib/betting.ts', w).saveBets('admin', 'league', 'day', form({ userId: 'player', bet_m2: '3-0' }), true));
  assert.equal(w.bets[0].predictedA, 0); assert.equal(w.ledgers.length, 0);
});

test('admin proxy bypasses opening and deadline while ordinary members remain constrained', async () => {
  for (const state of ['EXPIRED', 'CLOSED', 'SCHEDULED']) {
    const w = world(); w.actor = 'admin';
    if (state === 'EXPIRED') w.md.deadline = new Date(0);
    if (state === 'CLOSED') w.md.status = 'CLOSED';
    if (state === 'SCHEDULED') w.md.opensAt = new Date(Date.now() + 600000);
    const save = load('src/lib/betting.ts', w).saveBets;
    await assert.rejects(() => save('player', 'league', 'day', form({ bet_m2: '3-0' })));
    await assert.rejects(() => save('player', 'league', 'day', form({ userId: 'player', bet_m2: '3-0' }), true), /Unauthorized/);
    await save('admin', 'league', 'day', form({ userId: 'player', bet_m2: '3-0' }), true);
    assert.equal(w.bets.length, 1); assert.equal(w.ledgers.length, 1); assert.equal(w.ledgers[0].amount, -1);
  }
});

test('saved results block proxy bets and deadline changes, including results committed while waiting for lock', async () => {
  for (const afterLock of [false, true]) {
    const w = world(); w.actor = 'admin'; w.md.deadline = new Date(0);
    const publish = () => { w.matches[0].resultA = 3; w.matches[0].resultB = 0; };
    if (afterLock) w.beforeLock = publish; else publish();
    await assert.rejects(() => load('src/lib/betting.ts', w).saveBets('admin', 'league', 'day', form({ userId: 'player', bet_m2: '3-0' }), true), /risultati/i);
    // The isolated transaction mock also rolls back the simulated concurrent write.
    if (afterLock) w.beforeLock = publish;
    await assert.rejects(() => load('src/actions/matchday.ts', w).updateDeadline('league', 'day', form({ deadline: new Date(Date.now() + 3600000).toISOString() })), /risultati/i);
    assert.equal(w.bets.length, 0); assert.equal(w.ledgers.length, 0); assert.equal(w.md.deadline.getTime(), 0);
  }
});

test('partial preview scores exact results and winners, preserves official state and matches final scoring', async () => {
  const w = world(); w.actor = 'admin'; w.md.deadline = new Date(0);
  w.bets.push(
    { id: 'b1', userId: 'player', matchId: 'm1', predictedA: 3, predictedB: 0 },
    { id: 'b2', userId: 'admin', matchId: 'm1', predictedA: 3, predictedB: 1 },
    { id: 'b3', userId: 'admin', matchId: 'm2', predictedA: 0, predictedB: 3 },
  );
  const before = clone({ matches: w.matches, bets: w.bets, ledgers: w.ledgers, md: w.md, logs: w.logs, notifications: w.notifications });
  const actions = load('src/actions/score.ts', w);
  const partial = await actions.previewMatchDay('league', 'day', form({ result_m1: '3-0' }));
  assert.equal(partial.completed, 1); assert.equal(partial.total, 2);
  assert.equal(partial.ranking.find(u => u.id === 'player').points, 3);
  assert.equal(partial.ranking.find(u => u.id === 'admin').points, 1);
  await assert.rejects(() => actions.scoreMatchDay('league', 'day', form({ result_m1: '3-0' })), /tutti i risultati/);
  for (const [key, value] of Object.entries(before)) assert.deepEqual(w[key], value);
  const complete = form({ result_m1: '3-0', result_m2: '0-3' });
  const preview = await actions.previewMatchDay('league', 'day', complete);
  await call(actions.scoreMatchDay, 'league', 'day', complete);
  for (const user of preview.ranking) assert.equal(user.points, w.bets.filter(b => b.userId === user.id).reduce((sum, b) => sum + b.pointsEarned, 0));
});

test('preview rejects nonadmins, open days, missing results and invalid results', async () => {
  const w = world(); const actions = load('src/actions/score.ts', w);
  await assert.rejects(() => actions.previewMatchDay('league', 'day', form({ result_m1: '3-0' })), /Unauthorized/);
  w.actor = 'admin';
  assert.match((await actions.previewMatchDay('league', 'day', form({ result_m1: '3-0' }))).error, /scadenza/);
  w.md.deadline = new Date(0);
  assert.match((await actions.previewMatchDay('league', 'day', form({}))).error, /almeno/);
  assert.match((await actions.previewMatchDay('league', 'day', form({ result_m1: '2-2' }))).error, /valido/);
  assert.equal(w.ledgers.length, 0);
});
test('S11: concurrent proxy and personal bets charge a single entry fee', async () => {
  const w = world(), save = load('src/lib/betting.ts', w).saveBets;
  await Promise.all([save('admin', 'league', 'day', form({ userId: 'player', bet_m2: '3-0' }), true), save('player', 'league', 'day', form({ bet_m2: '3-1' }))]);
  assert.equal(w.bets.length, 1); assert.equal(w.bets[0].predictedB, 1);
  assert.equal(w.ledgers.length, 1); assert.equal(w.ledgers[0].amount, -1);
});
test('S11: historical proxy fees are recognized regardless of reason text', async () => {
  const w = world(); w.ledgers.push({ userId: 'player', leagueId: 'league', matchDayId: 'day', amount: -1, reason: 'MatchDay 1 Entry Fee (Proxy)' });
  await load('src/lib/betting.ts', w).saveBets('player', 'league', 'day', form({ bet_m2: '3-0' }));
  assert.equal(w.ledgers.length, 1);
});
test('S12: match replacement is rejected after a prediction or historical fee', async () => {
  for (const seed of [w => w.bets.push({ userId: 'player', matchId: 'm2' }), w => w.ledgers.push({ leagueId: 'league', matchDayId: 'day', amount: -1 })]) {
    const w = world(); w.actor = 'admin'; seed(w);
    await assert.rejects(() => load('src/actions/matchday.ts', w).setMatches('league', 'day', matchesForm()));
    assert.equal(w.matches[0].id, 'm1');
  }
});
test('legacy fees without predictions and zero-score duplicated fees are refunded exactly once', async () => {
  const w = world(); seedScoring(w); w.bets[0].predictedA = 0; w.bets[0].predictedB = 3;
  w.ledgers.push({ userId: 'player', leagueId: 'league', matchDayId: 'day', amount: -1 });
  w.ledgers.push({ userId: 'admin', leagueId: 'league', matchDayId: 'day', amount: -1 });
  const score = load('src/actions/score.ts', w).scoreMatchDay;
  await call(score, 'league', 'day', resultsForm()); await call(score, 'league', 'day', resultsForm());
  assert.equal(positiveTotal(w), 3);
  assert.equal(w.ledgers.filter(l => l.userId === 'player' && l.amount > 0)[0].amount, 2);
});
test('S13: invitation preview requires authentication and enforces a durable per-user limit', async () => {
  const w = world(), actions = load('src/actions/league.ts', w);
  w.actor = null; await assert.rejects(() => actions.getLeaguePreview(w.league.inviteCode), /authenticated/);
  w.actor = 'player';
  for (let i = 0; i < 10; i++) assert.equal((await actions.getLeaguePreview(w.league.inviteCode.toLowerCase())).id, 'league');
  await assert.rejects(() => actions.getLeaguePreview(w.league.inviteCode), /Troppi/);
});
test('S13: invite rotation is admin-only and invalidates the previous capability', async () => {
  const w = world(), actions = load('src/actions/league.ts', w), oldCode = w.league.inviteCode;
  await assert.rejects(() => actions.rotateInviteCode('league'), /Unauthorized/);
  w.actor = 'admin'; await actions.rotateInviteCode('league');
  assert.match(w.league.inviteCode, /^[A-Za-z0-9_-]{21}[AQgw]$/);
  assert.equal((await actions.getLeaguePreview(w.league.inviteCode)).id, 'league');
  assert.ok((await actions.getLeaguePreview(oldCode)).error);
});
test('S13: new leagues use 22-character invite codes', async () => {
  const w = world(), { createLeague } = load('src/actions/league.ts', w);
  w.db.$transaction = async operation => operation(w.db);
  w.db.league.count = async () => 0;
  w.db.league.create = async ({ data }) => Object.assign(w.league, clone(data));
  const data = form({ name: 'Test', homeTeam: 'A' });
  for (const team of ['A', 'B', 'C', 'D']) data.append('teams[]', team);
  await assert.rejects(() => createLeague(data), { redirect: true });
  assert.match(w.league.inviteCode, /^[A-Za-z0-9_-]{21}[AQgw]$/);
});

test('S13: invite links prefill the form and short codes retain their case through enrollment', async () => {
  const w = world(), actions = load('src/actions/league.ts', w);
  const page = load('src/app/league/join/page.tsx', w).default;
  const legacyCode = w.league.inviteCode;
  const shortCode = 'aB3dE5fG7hJ9kL2mN4p-_Q';
  for (const code of [legacyCode, shortCode]) {
    const formElement = await page({ searchParams: Promise.resolve({ code }) });
    assert.equal(formElement.props.initialCode, code);
  }
  w.league.inviteCode = shortCode;
  w.active.delete('player');
  assert.ok((await actions.getLeaguePreview(shortCode.toUpperCase())).error);
  assert.equal((await actions.getLeaguePreview(` ${shortCode} `)).id, 'league');
  await assert.rejects(() => actions.joinLeague(null, form({ inviteCode: shortCode, teamName: 'A' })), { redirect: true });
  assert.equal(w.active.has('player'), true);
});
test('R01: direct stats, predictions and betting page calls reject an outsider before reading league data', async () => {
  for (const file of ['src/app/league/[id]/stats/page.tsx', 'src/app/league/[id]/predictions/page.tsx', 'src/app/league/[id]/matchday/[matchdayId]/page.tsx']) {
    const w = world(); w.actor = 'outsider'; let leaked = false;
    w.db.user.findMany = async () => { leaked = true; return []; };
    w.db.matchDay.findUnique = async () => { leaked = true; return null; };
    w.db.matchDay.findFirst = async () => { leaked = true; return null; };
    w.db.matchDay.findMany = async () => { leaked = true; return []; };
    w.db.$queryRaw = async () => { leaked = true; return []; };
    await assert.rejects(() => load(file, w).default({ params: Promise.resolve({ id: 'league', matchdayId: 'day' }), searchParams: Promise.resolve({}) }), /403/);
    assert.equal(leaked, false);
  }
});

test('round standings show net coins below points, using aggregate queries and including nonparticipants', async () => {
  const w = world(); w.md.status = 'SCORED';
  const { Prisma } = require('@prisma/client');
  w.db.$queryRaw = async (strings, ...values) => {
    const query = Prisma.sql(strings, ...values);
    assert.match(query.text, /FILTER \(WHERE "matchDayId" = \$\d+\)/);
    assert.ok(query.values.includes('day'));
    const make = (name, totalCoins) => ({ id: name, name, totalPoints: 0, totalCoins });
    const standings = [make('Player', 1), make('Absent', 0), make('Admin', -1)];
    return ['points', 'coins'].flatMap(ranking => standings.map(row => ({ ...row, ranking })));
  };
  const tree = await load('src/app/league/[id]/stats/page.tsx', w).default({ params: Promise.resolve({ id: 'league' }), searchParams: Promise.resolve({ round: 'day' }) });
  const cards = [];
  function walk(node) {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'Card') cards.push(node);
    for (const value of Object.values(node)) if (Array.isArray(value)) value.forEach(walk); else if (value && typeof value === 'object') walk(value);
  }
  function renderedText(node) {
    if (node == null || typeof node === 'boolean') return '';
    if (typeof node !== 'object') return String(node);
    if (Array.isArray(node)) return node.map(renderedText).join('');
    return renderedText(node.props?.children);
  }
  walk(tree); assert.equal(cards.length, 2);
  assert.match(renderedText(cards[0]), /Punti Pronostici/);
  const coins = renderedText(cards[1]);
  assert.match(coins, /Resoconto Coin/); assert.match(coins, /PlayerA\+1/);
  assert.match(coins, /AdminA-1/); assert.match(coins, /AbsentA0/);
});

test('scheduled creation validates future instants, order and explicit timezone', async () => {
  const now = Date.now();
  const opening = new Date(now + 3600000).toISOString(), deadline = new Date(now + 7200000).toISOString();
  for (const fields of [
    { opensAt: new Date(0).toISOString() }, { deadline: new Date(0).toISOString() },
    { opensAt: deadline }, { opensAt: new Date(now + 10800000).toISOString() },
    { opensAt: '2029-02-01T12:00' }, { opensAt: '2029-02-30T12:00:00Z' },
    { deadline: 'invalid' }, { openingMode: 'unknown' },
  ]) {
    const w = world(); w.actor = 'admin';
    await assert.rejects(() => load('src/actions/matchday.ts', w).createMatchDay('league', form({ number: '2', openingMode: 'scheduled', opensAt: opening, deadline, ...fields })));
    assert.equal(w.createdDay, undefined);
  }
  for (const openingMode of ['now', 'scheduled']) {
    const w = world(); w.actor = 'admin';
    await call(load('src/actions/matchday.ts', w).createMatchDay, 'league', form({ number: '2', openingMode, opensAt: opening, deadline }));
    assert.equal(w.createdDay.opensAt?.toISOString() ?? null, openingMode === 'now' ? null : opening);
    assert.equal(w.createdDay.deadline.toISOString(), deadline);
    assert.ok(w.notifications[0].message.includes(openingMode === 'now' ? 'aperta' : 'programmata'));
  }
});

test('scheduled days reject personal bets, including after waiting for the league lock', async () => {
  for (const proxy of [false]) {
    const w = world(); w.md.opensAt = new Date(Date.now() + 600000);
    const save = load('src/lib/betting.ts', w).saveBets;
    await assert.rejects(() => save(proxy ? 'admin' : 'player', 'league', 'day', form({ userId: 'player', bet_m2: '3-0' }), proxy));
    assert.equal(w.bets.length, 0); assert.equal(w.ledgers.length, 0);
    w.md.opensAt = null;
    w.beforeLock = () => { w.md.opensAt = new Date(Date.now() + 600000); };
    await assert.rejects(() => save(proxy ? 'admin' : 'player', 'league', 'day', form({ userId: 'player', bet_m2: '3-0' }), proxy));
    assert.equal(w.bets.length, 0);
  }
});

test('scheduled days open automatically at the exact instant and close at the deadline', async () => {
  const w = world(); w.now = Date.now();
  w.Clock = class extends Date { static now() { return w.now; } };
  w.md.opensAt = new Date(w.now + 1000); w.md.deadline = new Date(w.now + 5000);
  const save = load('src/lib/betting.ts', w).saveBets;
  await assert.rejects(() => save('player', 'league', 'day', form({ bet_m2: '3-0' })));
  w.now += 1000;
  await save('player', 'league', 'day', form({ bet_m2: '3-0' }));
  assert.equal(w.bets.length, 1); assert.equal(w.ledgers.length, 1);
  w.now += 4000;
  await assert.rejects(() => save('player', 'league', 'day', form({ bet_m2: '0-3' })));
  assert.equal(w.bets[0].predictedA, 3);
});

test('page refresh timer re-arms for the deadline after the scheduled opening', () => {
  const w = world(); w.now = 1000;
  w.Clock = class extends Date { static now() { return w.now; } };
  let nextId = 0, refreshes = 0, cleanup, focus;
  const timers = new Map();
  w.setTimeout = (fn, delay) => { const id = ++nextId; timers.set(id, { fn, at: w.now + delay }); return id; };
  w.clearTimeout = id => timers.delete(id);
  w.window = { addEventListener: (_, listener) => { focus = listener; }, removeEventListener() {} };
  w.modules = {
    react: { useEffect: fn => { cleanup = fn(); } },
    'next/navigation': { useRouter: () => ({ refresh: () => { refreshes++; } }) },
  };
  const { default: MatchdayRefresh } = load('src/components/MatchdayRefresh.tsx', w);
  MatchdayRefresh({ at: [2000, 4000], renderedAt: w.now });
  for (const expected of [2100, 4100]) {
    assert.equal(timers.size, 1);
    const [id, timer] = timers.entries().next().value;
    assert.equal(timer.at, expected);
    timers.delete(id); w.now = timer.at; timer.fn();
  }
  assert.equal(refreshes, 2); assert.equal(timers.size, 0);
  focus();
  assert.equal(refreshes, 2);
  cleanup();
  MatchdayRefresh({ at: [4000], renderedAt: 3900 });
  assert.equal(refreshes, 3);
  cleanup();
});

test('admin can configure scheduled fixtures and open early; members and expired days cannot', async () => {
  const w = world(); w.actor = 'admin'; w.md.opensAt = new Date(Date.now() + 600000);
  const actions = load('src/actions/matchday.ts', w);
  await call(actions.setMatches, 'league', 'day', matchesForm());
  const opening = w.md.opensAt.toISOString();
  w.actor = 'player';
  await assert.rejects(() => actions.openMatchDayNow('league', 'day'), /Unauthorized/);
  assert.equal(w.md.opensAt.toISOString(), opening);
  w.actor = 'admin';
  await actions.openMatchDayNow('league', 'day');
  assert.equal(w.md.opensAt, null); assert.ok(w.logs.some(l => l.action === 'Aperta Giornata'));
  await assert.rejects(() => actions.openMatchDayNow('league', 'day'), /già aperta/);
  w.md.opensAt = new Date(Date.now() + 600000); w.md.deadline = new Date(0);
  await assert.rejects(() => actions.openMatchDayNow('league', 'day'));
});

test('scheduled deadline cannot precede opening and early opening requires fixtures', async () => {
  const w = world(); w.actor = 'admin'; w.md.opensAt = new Date(Date.now() + 600000);
  const actions = load('src/actions/matchday.ts', w);
  await assert.rejects(() => actions.updateDeadline('league', 'day', form({ deadline: new Date(Date.now() + 300000).toISOString() })), /successiva/);
  w.matches = [];
  await assert.rejects(() => actions.openMatchDayNow('league', 'day'), /accoppiamenti/);
  assert.notEqual(w.md.opensAt, null);
});

test('prediction page excludes open days at the database boundary and returns minimal closed-day props', async () => {
  for (const state of ['OPEN', 'CLOSED', 'SCORED', 'EXPIRED']) {
    const w = world();
    w.md.status = state === 'EXPIRED' ? 'OPEN' : state;
    if (state === 'EXPIRED') w.md.deadline = new Date(0);
    w.bets.push({ id: 'b1', userId: 'player', matchId: 'm2', predictedA: 3, predictedB: 0, pointsEarned: 3 });
    const page = load('src/app/league/[id]/predictions/page.tsx', w).default;
    const readDay = w.db.matchDay.findFirst;
    let reads = 0;
    const assertClosedPredicate = where => {
      assert.equal(where.leagueId, 'league');
      assert.deepEqual(Array.from(where.OR[0].status.in), ['CLOSED', 'SCORED']);
      assert.ok(where.OR[1].deadline.lte instanceof Date);
    };
    w.db.matchDay.findMany = async ({ where, select }) => {
      assertClosedPredicate(where); assert.equal(select.matches, undefined);
      return state === 'OPEN' ? [] : [clone(w.md)];
    };
    w.db.matchDay.findFirst = async args => {
      if (!args.select.matches) {
        assert.equal(args.where.status, 'OPEN');
        return state === 'OPEN' ? { deadline: w.md.deadline } : null;
      }
      assertClosedPredicate(args.where); reads++; return readDay(args);
    };
    const tree = await page({ params: Promise.resolve({ id: 'league' }), searchParams: Promise.resolve({ round: 'day' }) });
    const boards = [];
    function walk(node) {
      if (!node || typeof node !== 'object') return;
      if (node.type === 'PredictionsBoard') boards.push(node);
      for (const value of Object.values(node)) if (Array.isArray(value)) value.forEach(walk); else if (value && typeof value === 'object') walk(value);
    }
    walk(tree);
    assert.equal(reads, state === 'OPEN' ? 0 : 1);
    assert.equal(boards.length, state === 'OPEN' ? 0 : 1);
    if (boards.length) {
      const bet = boards[0].props.matches.find(m => m.id === 'm2').bets[0];
      assert.deepEqual(Object.keys(bet).sort(), ['id', 'name', 'points', 'predictedA', 'predictedB', 'userId']);
      assert.equal(bet.points, state === 'SCORED' ? 3 : null);
    }
  }
});
test('S09/S14: admin client props contain neither prediction values nor private user fields', async () => {
  const w = world(); w.actor = 'admin'; w.bets.push({ userId: 'player', matchId: 'm2', predictedA: 3, predictedB: 1 });
  const tree = await load('src/app/league/[id]/admin/page.tsx', w).default({ params: Promise.resolve({ id: 'league' }), searchParams: Promise.resolve({}) });
  const panels = [];
  function walk(node) {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'AdminMatchdayPanel') panels.push(node);
    for (const val of Object.values(node)) if (Array.isArray(val)) val.forEach(walk); else if (val && typeof val === 'object') walk(val);
  }
  walk(tree); assert.equal(panels.length, 1);
  for (const user of panels[0].props.users) assert.deepEqual(Object.keys(user).sort(), ['betMatchIds', 'hasBets', 'id', 'name', 'teamName']);
  assert.equal(panels[0].props.users.find(u => u.id === 'player').hasBets, true);
});

test('admin only loads archived matchday details on request and ignores IDs outside the current league page', async () => {
  const w = world(); w.actor = 'admin'; w.md.status = 'SCORED';
  const findMany = w.db.matchDay.findMany;
  const detailReads = [];
  w.db.matchDay.findMany = async args => {
    assert.equal(args.where.leagueId, 'league');
    if (args.select.matches) {
      assert.equal(args.select.coinDrawSeed, undefined);
      detailReads.push(...args.where.id.in);
    }
    return findMany(args);
  };
  const admin = load('src/app/league/[id]/admin/page.tsx', w).default;
  for (const day of [undefined, 'not-listed', 'day']) {
    await admin({ params: Promise.resolve({ id: 'league' }), searchParams: Promise.resolve({ day }) });
    assert.deepEqual(detailReads, day === 'day' ? ['day'] : []);
  }
});

test('prediction version only exposes the timestamp of a league the session can read', async () => {
  const w = world();
  const { GET } = load('src/app/api/leagues/[id]/predictions-version/route.ts', w);
  const params = Promise.resolve({ id: 'league' });
  const get = () => GET(undefined, { params });
  const active = await get();
  assert.equal(active.status, 200);
  assert.equal(active.headers.get('Cache-Control'), 'private, no-store');
  assert.deepEqual(await active.json(), { version: w.league.updatedAt.getTime() });
  w.actor = 'outsider';
  assert.equal((await get()).status, 404);
  w.actor = null;
  assert.equal((await get()).status, 401);
});

test('the prediction refresh timer only refreshes on a changed version', async () => {
  const w = world();
  let version = 1, ticks, cleanup, refreshes = 0, requests = 0;
  w.window = { addEventListener() {}, removeEventListener() {} };
  w.document = { visibilityState: 'visible' };
  w.setInterval = fn => { ticks = fn; };
  w.fetch = async () => { requests++; return Response.json({ version }); };
  w.modules = {
    react: { useEffect: fn => { cleanup = fn(); } },
    'next/navigation': { useRouter: () => ({ refresh: () => { refreshes++; } }) },
  };
  const { default: MatchdayRefresh } = load('src/components/MatchdayRefresh.tsx', w);
  MatchdayRefresh({ at: [], revision: { url: '/api/leagues/league/predictions-version', version, poll: true } });
  const runTick = async () => { ticks(); await new Promise(resolve => setImmediate(resolve)); };
  try {
    await runTick();
    assert.equal(refreshes, 0);
    w.document.visibilityState = 'hidden';
    await runTick();
    assert.equal(requests, 1);
    w.document.visibilityState = 'visible';
    version++;
    await runTick();
    await runTick();
    assert.equal(refreshes, 1);
    assert.equal(requests, 2);
  } finally { cleanup(); }
});
test('S16: payout test entrypoint contains no database connection or destructive operations', () => {
  const source = fs.readFileSync(path.join(root, 'scripts/test-payouts.ts'), 'utf8');
  assert.equal(source.includes('PrismaClient'), false); assert.equal(source.includes('deleteMany'), false);
  assert.ok(source.includes('tests/security.test.cjs'));
});
test('S17: development MCP is explicitly disabled and action bodies are bounded', () => {
  const config = load('next.config.ts', world()).default;
  assert.equal(config.experimental.mcpServer, false);
  assert.equal(config.experimental.serverActions.bodySizeLimit, '64kb');
});
test('braces mitigation preserves normal globs and rejects nested strings and supplied ASTs', () => {
  for (const name of ['braces', '../vendor/braces']) {
    const braces = require(name);
    assert.deepEqual(braces.expand('src/{app,lib}/*.ts'), ['src/app/*.ts', 'src/lib/*.ts']);
    assert.equal(braces.compile('a/{b,c}'), 'a/(b|c)');
    for (const pattern of ['{'.repeat(4000) + 'a,b' + '}'.repeat(4000), '('.repeat(4000) + 'a' + ')'.repeat(4000)]) {
      assert.throws(() => braces.compile(pattern), /nesting limit/);
      assert.throws(() => braces.expand(pattern), /nesting limit/);
      assert.throws(() => braces.parse(pattern), /nesting limit/);
    }
    let ast = { type: 'text', value: 'a' };
    for (let i = 0; i < 100; i++) ast = { type: 'brace', nodes: [ast] };
    for (const method of ['compile', 'expand', 'stringify']) assert.throws(() => braces[method](ast), /complexity limit/);
    const cyclic = { nodes: [] }; cyclic.nodes.push(cyclic);
    assert.throws(() => braces.compile(cyclic), /complexity limit/);
    const wide = { nodes: Array.from({ length: 300 }, () => ({ nodes: Array(300).fill(null) })) };
    assert.throws(() => braces.compile(wide), /complexity limit/);
  }
});

test('S15: malformed percent-encoded Bearer tokens fail closed without an uncaught URIError', async () => {
  const { getToken } = require('next-auth/jwt');
  const result = await getToken({ req: { headers: { authorization: 'Bearer %' }, cookies: {} }, secret: 'isolated-security-test-secret' });
  assert.equal(result, null);
});

test('audit fix: proxy completes missing bets after deadline without overwrites or another fee', async () => {
  const w = world(); w.actor = 'admin'; w.md.deadline = new Date(0);
  w.matches.push({ id: 'm3', matchDayId: 'day', teamA: 'E', teamB: 'F' });
  const save = load('src/lib/betting.ts', w).saveBets;
  await save('admin', 'league', 'day', form({ userId: 'player', bet_m2: '3-0' }), true);
  await save('admin', 'league', 'day', form({ userId: 'player', bet_m3: '0-3' }), true);
  assert.equal(w.bets.length, 2); assert.equal(w.ledgers.length, 1); assert.equal(w.ledgers[0].amount, -1);
  await assert.rejects(() => save('admin', 'league', 'day', form({ userId: 'player', bet_m2: '0-3' }), true), /già inserito/);
  assert.equal(w.bets.find(b => b.matchId === 'm2').predictedA, 3);
});

test('audit fix: nickname uses durable limits and rejects File fields without TypeError', async () => {
  const w = world(); const action = load('src/actions/user.ts', w).updateNickname;
  for (let i = 0; i < 5; i++) await action(form({ nickname: 'Nickname' }));
  await assert.rejects(() => action(form({ nickname: 'Nickname' })), /Troppi/);
  const other = world(); const f = new FormData(); f.set('nickname', new Blob(['x']), 'name.txt');
  await assert.rejects(() => load('src/actions/user.ts', other).updateNickname(f), /Campo non valido/);
});

test('audit fix: outsider requests fail before acquiring the league write lock', async () => {
  const w = world();
  await assert.rejects(() => load('src/lib/security.ts', w).withLeagueTransaction('league', 'outsider', 'admin', async () => {}), /Unauthorized/);
  assert.deepEqual(w.events, []);
  await assert.rejects(() => load('src/lib/security.ts', w).withLeagueTransaction('league', 'outsider', 'member', async () => {}), /403/);
  assert.deepEqual(w.events, []);
});

test('audit fix: pending submit stays disabled even with explicit disabled=false', () => {
  const w = world(); w.modules = { 'react-dom': { useFormStatus: () => ({ pending: true }) } };
  assert.equal(load('src/components/SubmitButton.tsx', w).default({ defaultText: 'Save', disabled: false }).props.disabled, true);
});

test('a pending preview button stays separate from the form submission', () => {
  const w = world(); w.modules = { 'react-dom': { useFormStatus: () => ({ pending: false }) } };
  const button = load('src/components/SubmitButton.tsx', w).default({
    type: 'button', isPending: true, defaultText: 'Anteprima', loadingText: 'Calcolo',
  });
  assert.equal(button.props.type, 'button');
  assert.equal(button.props.disabled, true);
  assert.equal(button.props.children.props.children[1], 'Calcolo');
});

test('audit fix: login preserves invite paths but rejects external and encoded redirects', () => {
  const { safeCallbackPath } = load('src/lib/redirects.ts', world());
  for (const code of ['VOLLEY-' + 'A'.repeat(32), 'aB3dE5fG7hJ9kL2mN4p-_Q']) {
    const invite = '/league/join?code=' + code;
    assert.equal(safeCallbackPath(invite), invite);
    assert.equal(safeCallbackPath('https://volley.example' + invite, 'https://volley.example'), invite);
    assert.equal(safeCallbackPath('https://evil.example' + invite, 'https://volley.example'), '/');
    assert.equal(safeCallbackPath(invite + '&other=1'), '/');
  }
  for (const value of ['https://evil.example', '//evil.example', '/\\evil.example', '/%2f%2fevil.example', 'javascript:alert(1)', '/league/join?code=bad']) assert.equal(safeCallbackPath(value), '/');
});

test('audit fix: legacy JWTs remain valid until explicitly revoked; new logins use the new version', async () => {
  const w = world(); let version = 0;
  w.modules = {
    '@next-auth/prisma-adapter': { PrismaAdapter: () => ({}) },
    'next-auth/providers/google': { __esModule: true, default: options => options },
  };
  w.db.user.findUnique = async () => ({ id: 'player', sessionVersion: version });
  const { jwt } = load('src/lib/auth.ts', w).authOptions.callbacks;
  const legacy = await jwt({ token: { id: 'player' } });
  assert.equal(legacy.id, 'player');
  version = 1;
  const revoked = await jwt({ token: { id: 'player' } });
  assert.equal(revoked.id, undefined);
  const fresh = await jwt({ token: {}, user: { id: 'player' } });
  assert.equal(fresh.id, 'player'); assert.equal(fresh.sessionVersion, 1);
  assert.equal((await jwt({ token: fresh })).id, 'player');
});

test('audit fix: rescore preserves manual adjustments and records result and credit snapshots', async () => {
  const w = world(); seedScoring(w);
  w.ledgers.push({ id: 'adjustment', userId: 'player', leagueId: 'league', matchDayId: 'day', amount: 7, kind: 'ADJUSTMENT', reason: 'Manual adjustment' });
  w.ledgers.push({ id: 'negative-adjustment', userId: 'player', leagueId: 'league', matchDayId: 'day', amount: -2, kind: 'ADJUSTMENT', reason: 'Manual negative adjustment' });
  const score = load('src/actions/score.ts', w).scoreMatchDay;
  await call(score, 'league', 'day', resultsForm());
  const f = resultsForm(); f.set('result_m2', '0-3');
  await call(score, 'league', 'day', f);
  assert.equal(w.ledgers.find(l => l.id === 'adjustment').amount, 7);
  assert.equal(w.ledgers.find(l => l.id === 'negative-adjustment').amount, -2);
  assert.equal(w.ledgers.filter(l => l.kind === 'PAYOUT' || l.kind === 'REFUND').reduce((sum, l) => sum + l.amount, 0), 1);
  const log = w.logs.findLast(l => l.action === 'Risultati Modificati');
  assert.equal(log.actorName, 'admin');
  assert.equal(log.payload.before.results.find(m => m.id === 'm2').resultA, 3);
  assert.equal(log.payload.after.results.find(m => m.id === 'm2').resultA, 0);
  assert.ok(log.payload.after.credits.some(l => l.kind === 'ADJUSTMENT' && l.amount === 7));
});

test('audit fix: Italian timestamps use Rome regardless of the server timezone', () => {
  const { italianDateTime } = load('src/lib/dates.ts', world());
  assert.match(italianDateTime('2026-11-16T20:00:00Z'), /21:00/);
});

test('audit fix: profile accuracy excludes pending predictions', async () => {
  const w = world();
  const predictions = [{ pointsEarned: 3 }, { pointsEarned: null }];
  w.modules = { 'next/headers': { cookies: async () => ({ get: () => undefined }) } };
  w.db.user.findUnique = async () => ({ id: 'player', name: 'Player', leagues: [], memberships: [], ledgers: [], bets: predictions });
  w.db.ledger.aggregate = async () => ({ _sum: { amount: 0 } });
  let reads = 0;
  w.db.bet.groupBy = async ({ where, by }) => {
    reads++;
    assert.equal(by[0], 'pointsEarned');
    assert.equal(where.userId, 'player');
    assert.equal(where.pointsEarned.not, null);
    return predictions.filter(b => b.pointsEarned !== where.pointsEarned.not)
      .map(b => ({ pointsEarned: b.pointsEarned, _count: { _all: 1 } }));
  };
  const tree = await load('src/app/profile/page.tsx', w).default();
  function rendered(node) {
    if (node == null || typeof node === 'boolean') return '';
    if (typeof node !== 'object') return String(node);
    if (Array.isArray(node)) return node.map(rendered).join('');
    return rendered(node.props?.children);
  }
  assert.ok(rendered(tree).includes('1/1 (100%)'));
  assert.equal(reads, 1);
});

test('dashboard renders matchdays and personal balance while the top three is pending', { timeout: 5000 }, async () => {
  const w = world();
  const { Prisma } = require('@prisma/client');
  const rankingGate = Promise.withResolvers();
  let matchdayReads = 0;
  w.db.user.findUnique = async () => { throw new Error('Dashboard should reuse the membership lookup'); };
  let balanceReads = 0;
  let rankingReads = 0;
  w.db.$queryRaw = async (strings, ...values) => {
    const query = Prisma.sql(strings, ...values);
    if (/SELECT COALESCE\(SUM\(amount\), 0\)/.test(query.text)) {
      assert.ok(query.values.includes('player'));
      assert.ok(query.values.includes('league'));
      balanceReads++;
      return [{ amount: -7 }];
    }
    assert.match(query.text, /LIMIT 3\b/);
    assert.ok(query.values.includes('league'));
    assert.equal(matchdayReads, 1);
    rankingReads++;
    await rankingGate.promise;
    return [{ id: 'player', name: 'Player', totalPoints: 7 }];
  };
  w.db.notification.count = async () => 25;
  w.db.matchDay.findMany = async ({ where, select }) => {
    matchdayReads++;
    assert.equal(where.leagueId, 'league');
    assert.equal(where.status, 'OPEN');
    assert.ok(where.deadline.gt instanceof Date);
    assert.equal(select.id, true);
    assert.equal(select.matches, undefined);
    return [w.md];
  };
  const dashboard = load('src/app/league/[id]/page.tsx', w).default;
  const props = { params: Promise.resolve({ id: 'league' }) };
  function find(node, name) {
    if (Array.isArray(node)) return node.map(child => find(child, name)).find(Boolean);
    if (node?.type === name || node?.type?.name === name) return node;
    return node?.props && find(node.props.children, name);
  }
  const tree = await dashboard(props);
  const notifications = find(tree, 'DashboardNotifications');
  const bell = await notifications.type(notifications.props);
  assert.equal(bell.props.unreadCount, 25);
  const matchdays = find(tree, 'DashboardMatchdays');
  const balance = find(tree, 'DashboardBalance');
  const topThree = find(tree, 'DashboardTopThree');
  const entries = find(topThree.type(topThree.props), 'TopThreeEntries');
  const [podiumTree] = await Promise.all([
    entries.type(entries.props),
    Promise.all([matchdays.type(matchdays.props), balance.type(balance.props)]).then(([matchdaysTree, balanceTree]) => {
      assert.equal(find(matchdaysTree, 'Link').props.href, '/league/league/matchday/day');
      assert.equal(balanceTree.props.children[1], -7);
      assert.equal(rankingReads, 1);
    }).finally(() => rankingGate.resolve()),
  ]);
  assert.equal(podiumTree.props.children[0].props.children[1].props.children[0], 7);
  assert.equal(rankingReads, 1);
  w.actor = 'outsider';
  await assert.rejects(() => dashboard(props), error => error === redirectError);
  assert.equal(balanceReads, 1);
  assert.equal(rankingReads, 1);
  assert.equal(matchdayReads, 1);
});
