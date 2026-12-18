import JoinLeagueForm from "@/components/JoinLeagueForm"
import { normalizeInviteCode } from "@/lib/invite-codes.cjs"

export default async function JoinLeaguePage({ searchParams }: { searchParams: Promise<{ code?: string | string[] }> }) {
  const { code } = await searchParams
  return <JoinLeagueForm initialCode={normalizeInviteCode(code) ?? ""} />
}
