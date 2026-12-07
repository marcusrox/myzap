import { randomBytes, randomUUID, createHash } from 'node:crypto';
import argon2 from 'argon2';
import { emailSchema, passwordSchema } from '@myzap/contracts';
import { DomainError, PersistenceConflictError, type Persistence } from './domain.js';

export const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');
const token = () => randomBytes(32).toString('base64url');
const addHours = (date: Date, hours: number) => new Date(date.getTime() + hours * 3600000).toISOString();
const hashPassword = (password: string) => argon2.hash(password, { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 });

export class AuthService {
  private dummyHash = hashPassword(randomBytes(32).toString('hex'));
  constructor(private store: Persistence, private clock: () => Date, private sessionHours = 168, private inviteHours = 24) {}
  async invite(rawEmail: string): Promise<string> {
    const email = emailSchema.parse(rawEmail); const secret = token(); const now = this.clock();
    await this.store.unitOfWork.run(async r => {
      if (await r.users.findByEmail(email)) throw new DomainError('INVALID_INVITE');
      await r.invites.invalidatePending(email);
      await r.invites.create({ id: randomUUID(), email, tokenHash: tokenHash(secret), createdAt: now.toISOString(), expiresAt: addHours(now, this.inviteHours), consumedAt: null });
    });
    return secret;
  }
  async register(secret: string, password: string): Promise<void> {
    passwordSchema.parse(password);
    const passwordHash = await hashPassword(password);
    const now = this.clock().toISOString();
    try {
      await this.store.unitOfWork.run(async r => {
        const invite = await r.invites.consume(tokenHash(secret), now);
        if (!invite || await r.users.findByEmail(invite.email)) throw new DomainError('INVALID_INVITE');
        const id = randomUUID();
        await r.users.create({ id, email: invite.email, passwordHash, createdAt: now, updatedAt: now });
        await r.preferences.create(id, now);
      });
    } catch (error) {
      if (error instanceof DomainError) throw error;
      // Constraint races must not reveal internal SQL or identifiers.
      if (error instanceof PersistenceConflictError) throw new DomainError('INVALID_INVITE');
      throw error;
    }
  }
  async login(rawEmail: string, password: string) {
    const email = emailSchema.parse(rawEmail); passwordSchema.parse(password);
    const r = this.store.repositories;
    const user = await r.users.findByEmail(email);
    const valid = await argon2.verify(user?.passwordHash ?? await this.dummyHash, password);
    if (!user || !valid) throw new DomainError('INVALID_CREDENTIALS');
    const secret = token(); const now = this.clock(); const expiresAt = addHours(now, this.sessionHours);
    // Recheck password inside transaction so a concurrent reset cannot leave a new valid session.
    await this.store.unitOfWork.run(async trx => {
      const current = await trx.users.findById(user.id);
      if (current?.passwordHash !== user.passwordHash) throw new DomainError('INVALID_CREDENTIALS');
      await trx.sessions.create({ id: randomUUID(), userId: user.id, tokenHash: tokenHash(secret), createdAt: now.toISOString(), expiresAt });
    });
    return { secret, expiresAt, user: { id: user.id, email: user.email } };
  }
  async identify(secret: string | undefined) {
    if (!secret || !/^[A-Za-z0-9_-]{43}$/.test(secret)) return undefined;
    const s = await this.store.repositories.sessions.findValid(tokenHash(secret), this.clock().toISOString());
    if (!s) return undefined;
    const user = await this.store.repositories.users.findById(s.userId);
    return user && { id: user.id, email: user.email };
  }
  async logout(secret: string | undefined) { if (secret) await this.store.repositories.sessions.revoke(tokenHash(secret)); }
  async resetPassword(rawEmail: string, password: string): Promise<void> {
    const email = emailSchema.parse(rawEmail); passwordSchema.parse(password);
    const hash = await hashPassword(password); const now = this.clock().toISOString();
    await this.store.unitOfWork.run(async r => {
      const user = await r.users.findByEmail(email);
      if (!user) throw new DomainError('USER_NOT_FOUND');
      await r.users.updatePassword(user.id, hash, now); await r.sessions.revokeAll(user.id);
    });
  }
}
