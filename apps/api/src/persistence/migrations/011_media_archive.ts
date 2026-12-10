import {sql,type Kysely} from 'kysely';

export async function up(db:Kysely<unknown>){
  await sql`ALTER TABLE user_preferences ADD COLUMN download_direct_media INTEGER NOT NULL DEFAULT 1 CHECK(download_direct_media IN (0,1))`.execute(db);
  await sql`ALTER TABLE user_preferences ADD COLUMN download_group_media INTEGER NOT NULL DEFAULT 0 CHECK(download_group_media IN (0,1))`.execute(db);
  await sql`CREATE TABLE media_downloads (
    asset_id TEXT PRIMARY KEY REFERENCES media_assets(id),
    status TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
    available_at TEXT NOT NULL, last_error TEXT, updated_at TEXT NOT NULL
  )`.execute(db);
  await sql`CREATE INDEX media_downloads_pending ON media_downloads(status,available_at)`.execute(db);
  await sql`UPDATE media_assets SET expires_at=NULL,status='cached' WHERE variant_of IS NULL AND cache_key IS NOT NULL`.execute(db);
  for(const op of ['INSERT','UPDATE','DELETE']){
    const row=op==='DELETE'?'OLD':'NEW';
    await sql.raw(`CREATE TRIGGER pwa_media_${op.toLowerCase()} AFTER ${op} ON media_assets BEGIN UPDATE account_ui_state SET revision=revision+1 WHERE account_id=${row}.account_id; END`).execute(db);
  }
}
export async function down(db:Kysely<unknown>){
  for(const op of ['insert','update','delete'])await sql.raw(`DROP TRIGGER pwa_media_${op}`).execute(db);
  await db.schema.dropTable('media_downloads').execute();
  await sql`ALTER TABLE user_preferences DROP COLUMN download_group_media`.execute(db);
  await sql`ALTER TABLE user_preferences DROP COLUMN download_direct_media`.execute(db);
}
