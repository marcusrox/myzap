import type { Kysely } from 'kysely';
import { sql } from 'kysely';

export async function up(db:Kysely<unknown>){
  await sql`CREATE TABLE avatar_cache (
    account_id TEXT NOT NULL REFERENCES whatsapp_accounts(id),
    conversation_id TEXT NOT NULL REFERENCES conversations(id),
    bytes BLOB, mime_type TEXT, expires_at TEXT NOT NULL, checked_at TEXT NOT NULL,
    PRIMARY KEY(account_id, conversation_id),
    CHECK ((bytes IS NULL AND mime_type IS NULL) OR
      (bytes IS NOT NULL AND mime_type IS NOT NULL AND length(bytes) BETWEEN 1 AND 524288 AND mime_type IN ('image/jpeg','image/png','image/webp')))
  )`.execute(db);
}
export async function down(db:Kysely<unknown>){await db.schema.dropTable('avatar_cache').execute();}
