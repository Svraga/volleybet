import "server-only"
import { cache } from "react"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { prisma } from "@/lib/prisma"
import { requireId } from "@/lib/security"

export const getRenderSession = cache(() => getServerSession(authOptions))

export const getLeagueForMember = cache((id: string, userId: string) =>
  prisma.league.findUnique({ where: { id, users: { some: { id: userId } } } })
)

export async function requireLeagueForRender(id: string, userId: string) {
  const league = await getLeagueForMember(requireId(id), userId)
  if (!league) throw new Error("Forbidden: Non appartieni a questa lega (403)")
  return league
}
