import "server-only"
import { cache } from "react"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { prisma } from "@/lib/prisma"

export const getRenderSession = cache(() => getServerSession(authOptions))

export const getLeagueForMember = cache((id: string, userId: string) =>
  prisma.league.findUnique({ where: { id, users: { some: { id: userId } } } })
)
