export interface User { id: string; email: string; passwordHash: string; createdAt: string; updatedAt: string }
export interface Invitation { id: string; email: string; tokenHash: string; expiresAt: string; consumedAt: string | null; createdAt: string }
export interface AuthSession { id: string; userId: string; tokenHash: string; expiresAt: string; createdAt: string }
export interface Account { id: string; ownerUserId: string; providerId: string; externalSessionId: string; createdAt: string }
export interface Preferences { userId: string; sendReadReceipts: boolean; sendPlayedReceipts: boolean; updatedAt: string }
export interface UserRepository {
  findByEmail(email: string): Promise<User | undefined>; findById(id: string): Promise<User | undefined>;
  create(user: User): Promise<void>; updatePassword(id: string, hash: string, now: string): Promise<void>;
}
export interface InviteRepository {
  create(invite: Invitation): Promise<void>; invalidatePending(email: string): Promise<void>;
  consume(hash: string, now: string): Promise<Invitation | undefined>;
}
export interface AuthSessionRepository {
  create(session: AuthSession): Promise<void>; findValid(hash: string, now: string): Promise<AuthSession | undefined>;
  revoke(hash: string): Promise<void>; revokeAll(userId: string): Promise<void>;
}
export interface AccountRepository {
  create(account: Account): Promise<void>; listByOwner(ownerUserId: string): Promise<Account[]>;
  findByOwner(ownerUserId: string, id: string): Promise<Account | undefined>;
}
export interface PreferenceRepository { create(userId: string, now: string): Promise<void>; find(userId: string): Promise<Preferences | undefined> }
export interface Repositories { users: UserRepository; invites: InviteRepository; sessions: AuthSessionRepository; accounts: AccountRepository; preferences: PreferenceRepository }
export interface UnitOfWork { run<T>(fn: (repositories: Repositories) => Promise<T>): Promise<T> }
export interface Persistence { repositories: Repositories; unitOfWork: UnitOfWork }
export class PersistenceConflictError extends Error {
  constructor() { super('Persistência em conflito.'); }
}
export class DomainError extends Error {
  constructor(public readonly code: 'INVALID_INVITE' | 'INVALID_CREDENTIALS' | 'USER_NOT_FOUND') { super(code); }
}
