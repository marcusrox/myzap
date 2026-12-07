import { sql, type Kysely } from 'kysely';
export async function up(db:Kysely<unknown>){
  await sql`CREATE TABLE media_assets_new (
    id TEXT PRIMARY KEY,account_id TEXT NOT NULL,message_id TEXT NOT NULL,mime_type TEXT NOT NULL,
    size INTEGER,cache_key TEXT,cached_at TEXT,expires_at TEXT,status TEXT NOT NULL DEFAULT 'missing',variant_of TEXT,
    UNIQUE(account_id,id),
    FOREIGN KEY(account_id,message_id) REFERENCES messages(account_id,id) ON DELETE RESTRICT,
    FOREIGN KEY(account_id,variant_of) REFERENCES media_assets_new(account_id,id)
  )`.execute(db);
  await sql`INSERT INTO media_assets_new(id,account_id,message_id,mime_type,size,cache_key,cached_at,expires_at,status)
    SELECT id,account_id,message_id,mime_type,size,cache_key,cached_at,expires_at,status FROM media_assets`.execute(db);
  await sql`DROP TABLE media_assets`.execute(db);
  await sql`ALTER TABLE media_assets_new RENAME TO media_assets`.execute(db);
  await sql`CREATE UNIQUE INDEX media_original_unique ON media_assets(account_id,message_id) WHERE variant_of IS NULL`.execute(db);
  await sql`CREATE UNIQUE INDEX media_variant_unique ON media_assets(account_id,variant_of) WHERE variant_of IS NOT NULL`.execute(db);
}
export async function down(db:Kysely<unknown>){
  await sql`CREATE TABLE media_assets_previous (
    id TEXT PRIMARY KEY,account_id TEXT NOT NULL,message_id TEXT NOT NULL,mime_type TEXT NOT NULL,
    size INTEGER,cache_key TEXT,cached_at TEXT,expires_at TEXT,status TEXT NOT NULL DEFAULT 'missing',
    UNIQUE(account_id,message_id),
    FOREIGN KEY(account_id,message_id) REFERENCES messages(account_id,id) ON DELETE RESTRICT
  )`.execute(db);
  await sql`INSERT INTO media_assets_previous(id,account_id,message_id,mime_type,size,cache_key,cached_at,expires_at,status)
    SELECT id,account_id,message_id,mime_type,size,cache_key,cached_at,expires_at,status FROM media_assets WHERE variant_of IS NULL`.execute(db);
  await sql`DELETE FROM media_assets WHERE variant_of IS NOT NULL`.execute(db);
  await sql`DROP TABLE media_assets`.execute(db);
  await sql`ALTER TABLE media_assets_previous RENAME TO media_assets`.execute(db);
}
