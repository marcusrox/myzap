import type { Kysely } from 'kysely';
import type { Database } from './database.js';
import type { Persistence, Repositories } from '../domain.js';
import { PersistenceConflictError } from '../domain.js';

export function repositories(db: Kysely<Database>): Repositories {
  return {
    users: {
      async findByEmail(email) {
        const row = await db.selectFrom('users').selectAll().where('email_normalized', '=', email).executeTakeFirst();
        return row && { id: row.id, email: row.email_normalized, passwordHash: row.password_hash, createdAt: row.created_at, updatedAt: row.updated_at };
      },
      async findById(id) {
        const row = await db.selectFrom('users').selectAll().where('id', '=', id).executeTakeFirst();
        return row && { id: row.id, email: row.email_normalized, passwordHash: row.password_hash, createdAt: row.created_at, updatedAt: row.updated_at };
      },
      async create(u) { await db.insertInto('users').values({ id: u.id, email_normalized: u.email, password_hash: u.passwordHash, created_at: u.createdAt, updated_at: u.updatedAt }).execute(); },
      async updatePassword(id, hash, now) { await db.updateTable('users').set({ password_hash: hash, updated_at: now }).where('id', '=', id).execute(); },
    },
    invites: {
      async create(i) { await db.insertInto('invitations').values({ id: i.id, email_normalized: i.email, token_hash: i.tokenHash, expires_at: i.expiresAt, consumed_at: i.consumedAt, created_at: i.createdAt }).execute(); },
      async invalidatePending(email) { await db.deleteFrom('invitations').where('email_normalized', '=', email).where('consumed_at', 'is', null).execute(); },
      async consume(hash, now) {
        const row = await db.updateTable('invitations').set({ consumed_at: now }).where('token_hash', '=', hash)
          .where('consumed_at', 'is', null).where('expires_at', '>', now).returningAll().executeTakeFirst();
        return row && { id: row.id, email: row.email_normalized, tokenHash: row.token_hash, expiresAt: row.expires_at, consumedAt: row.consumed_at, createdAt: row.created_at };
      },
    },
    sessions: {
      async create(s) { await db.insertInto('auth_sessions').values({ id: s.id, user_id: s.userId, token_hash: s.tokenHash, expires_at: s.expiresAt, created_at: s.createdAt }).execute(); },
      async findValid(hash, now) {
        const row = await db.selectFrom('auth_sessions').selectAll().where('token_hash', '=', hash).where('expires_at', '>', now).executeTakeFirst();
        return row && { id: row.id, userId: row.user_id, tokenHash: row.token_hash, expiresAt: row.expires_at, createdAt: row.created_at };
      },
      async revoke(hash) { await db.deleteFrom('auth_sessions').where('token_hash', '=', hash).execute(); },
      async revokeAll(userId) { await db.deleteFrom('auth_sessions').where('user_id', '=', userId).execute(); },
    },
    accounts: {
      async create(a) { await db.insertInto('whatsapp_accounts').values({ id: a.id, owner_user_id: a.ownerUserId, provider_id: a.providerId, external_session_id: a.externalSessionId, created_at: a.createdAt }).execute(); },
      async listByOwner(owner) {
        return (await db.selectFrom('whatsapp_accounts').selectAll().where('owner_user_id', '=', owner).execute()).map(a => ({ id: a.id, ownerUserId: a.owner_user_id, providerId: a.provider_id, externalSessionId: a.external_session_id, createdAt: a.created_at }));
      },
      async findByOwner(owner, id) {
        const a = await db.selectFrom('whatsapp_accounts').selectAll().where('owner_user_id', '=', owner).where('id', '=', id).executeTakeFirst();
        return a && { id: a.id, ownerUserId: a.owner_user_id, providerId: a.provider_id, externalSessionId: a.external_session_id, createdAt: a.created_at };
      },
    },
    preferences: {
      async create(userId, now) { await db.insertInto('user_preferences').values({ user_id: userId, updated_at: now }).execute(); },
      async find(userId) {
        const p = await db.selectFrom('user_preferences').selectAll().where('user_id', '=', userId).executeTakeFirst();
        return p && { userId: p.user_id, sendReadReceipts: p.send_read_receipts === 1, sendPlayedReceipts: p.send_played_receipts === 1, updatedAt: p.updated_at };
      },
    },
  };
}
export function persistence(db: Kysely<Database>): Persistence {
  return { repositories: repositories(db), unitOfWork: { async run(fn) {
    try { return await db.transaction().execute(trx => fn(repositories(trx))); }
    catch (error) {
      if (String((error as { code?: string }).code).startsWith('SQLITE_CONSTRAINT')) throw new PersistenceConflictError();
      throw error;
    }
  } } };
}
