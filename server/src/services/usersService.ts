import { prisma } from '../db'
import { ApiError } from '../errors'
import { hashPassword, verifyPassword } from '../auth/password'

// Not a real credential — a fixed bcrypt hash of an arbitrary string,
// generated once offline, compared against when no such user exists so
// that path costs the same bcrypt round-trip as a real wrong-password
// check. Without this, "no such email" answers measurably faster than
// "wrong password for a real email," which lets a timing attack
// enumerate which emails have accounts.
const DUMMY_PASSWORD_HASH = '$2b$12$C6UzMDM.H6dfI/f/IKcEeOgcPgmBlHPz5OgsRi1dG/fhYlQNqn4F2'

export interface PublicUser {
  id: string
  email: string
  displayName: string
}

function toPublicUser(user: { id: string; email: string; displayName: string }): PublicUser {
  return { id: user.id, email: user.email, displayName: user.displayName }
}

export async function createUser(email: string, password: string, displayName: string): Promise<PublicUser> {
  const existing = await prisma.user.findUnique({ where: { email } })
  if (existing) throw ApiError.conflict('An account with this email already exists.')

  const passwordHash = await hashPassword(password)
  const user = await prisma.user.create({ data: { email, passwordHash, displayName } })
  return toPublicUser(user)
}

export async function verifyCredentials(email: string, password: string): Promise<PublicUser> {
  const user = await prisma.user.findUnique({ where: { email } })

  // Always run the bcrypt compare, even when no such user exists — bcrypt
  // is the slow step here, so skipping it for "no such email" would make
  // that case answer measurably faster than "wrong password for a real
  // email," leaking which emails have accounts through response timing.
  // Same error, status, and body either way too, for the same reason.
  const valid = await verifyPassword(password, user?.passwordHash ?? DUMMY_PASSWORD_HASH)
  if (!user || !valid) throw ApiError.unauthorized('Invalid email or password.')

  return toPublicUser(user)
}

export async function getUserById(id: string): Promise<PublicUser> {
  const user = await prisma.user.findUnique({ where: { id } })
  if (!user) throw ApiError.notFound(`No user with id ${id}.`)
  return toPublicUser(user)
}
