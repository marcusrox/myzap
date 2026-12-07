// Frozen schema: never import current application models here.
import { sql, type Kysely } from 'kysely';
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema.createTable('users')
    .addColumn('id', 'text', c => c.primaryKey())
    .addColumn('email_normalized', 'text', c => c.notNull().unique())
    .addColumn('password_hash', 'text', c => c.notNull())
    .addColumn('created_at', 'text', c => c.notNull())
    .addColumn('updated_at', 'text', c => c.notNull()).execute();
  await db.schema.createTable('invitations')
    .addColumn('id', 'text', c => c.primaryKey())
    .addColumn('email_normalized', 'text', c => c.notNull())
    .addColumn('token_hash', 'text', c => c.notNull().unique())
    .addColumn('expires_at', 'text', c => c.notNull())
    .addColumn('consumed_at', 'text')
    .addColumn('created_at', 'text', c => c.notNull()).execute();
  await db.schema.createIndex('invitations_email_idx').on('invitations').column('email_normalized').execute();
  await db.schema.createTable('auth_sessions')
    .addColumn('id', 'text', c => c.primaryKey())
    .addColumn('user_id', 'text', c => c.notNull().references('users.id').onDelete('cascade'))
    .addColumn('token_hash', 'text', c => c.notNull().unique())
    .addColumn('expires_at', 'text', c => c.notNull())
    .addColumn('created_at', 'text', c => c.notNull()).execute();
  await db.schema.createIndex('sessions_user_idx').on('auth_sessions').column('user_id').execute();
  await db.schema.createTable('whatsapp_accounts')
    .addColumn('id', 'text', c => c.primaryKey())
    .addColumn('owner_user_id', 'text', c => c.notNull().unique().references('users.id').onDelete('restrict'))
    .addColumn('provider_id', 'text', c => c.notNull())
    .addColumn('external_session_id', 'text', c => c.notNull())
    .addColumn('created_at', 'text', c => c.notNull())
    .addUniqueConstraint('accounts_provider_session_unique', ['provider_id', 'external_session_id']).execute();
  await db.schema.createTable('user_preferences')
    .addColumn('user_id', 'text', c => c.primaryKey().references('users.id').onDelete('cascade'))
    .addColumn('send_read_receipts', 'integer', c => c.notNull().defaultTo(0))
    .addColumn('send_played_receipts', 'integer', c => c.notNull().defaultTo(0))
    .addColumn('updated_at', 'text', c => c.notNull())
    .addCheckConstraint('read_boolean', sql`send_read_receipts in (0, 1)`)
    .addCheckConstraint('played_boolean', sql`send_played_receipts in (0, 1)`).execute();
}
export async function down(db: Kysely<unknown>): Promise<void> {
  for (const table of ['user_preferences', 'whatsapp_accounts', 'auth_sessions', 'invitations', 'users']) {
    await db.schema.dropTable(table).execute();
  }
}
