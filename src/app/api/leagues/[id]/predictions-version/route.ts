import { getRenderSession } from "@/lib/league-render"
import { prisma } from "@/lib/prisma"

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const headers = { "Cache-Control": "private, no-store" }
  const userId = (await getRenderSession())?.user?.id
  if (!userId) return new Response(null, { status: 401, headers })

  const { id } = await params
  const league = await prisma.league.findUnique({
    where: { id, users: { some: { id: userId } } },
    select: { updatedAt: true },
  })
  if (!league) return new Response(null, { status: 404, headers })

  return Response.json({ version: league.updatedAt.getTime() }, { headers })
}
