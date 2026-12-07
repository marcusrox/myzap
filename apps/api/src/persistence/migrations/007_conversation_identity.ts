import {sql,type Kysely} from 'kysely';
export async function up(db:Kysely<unknown>){
  await sql`ALTER TABLE conversations ADD COLUMN merged_into TEXT REFERENCES conversations(id)`.execute(db);
  await sql`ALTER TABLE conversations ADD COLUMN name_rank INTEGER NOT NULL DEFAULT 0`.execute(db);
  await sql`ALTER TABLE conversations ADD COLUMN name_checked_at TEXT`.execute(db);
  await sql`UPDATE conversations SET name=NULL WHERE name IS NOT NULL AND trim(name)=''`.execute(db);
  await sql`UPDATE conversations SET name_rank=100 WHERE name IS NOT NULL AND trim(name)<>''`.execute(db);
  await sql`UPDATE conversations SET kind='unsupported' WHERE external_id LIKE '%@newsletter' OR external_id LIKE '%@broadcast'`.execute(db);
  await sql`CREATE TABLE conversation_aliases (
    account_id TEXT NOT NULL,external_id TEXT NOT NULL,conversation_id TEXT NOT NULL,
    PRIMARY KEY(account_id,external_id),
    FOREIGN KEY(account_id,conversation_id) REFERENCES conversations(account_id,id)
  )`.execute(db);
  await sql`INSERT INTO conversation_aliases SELECT account_id,external_id,id FROM conversations`.execute(db);
  await sql`CREATE INDEX conversation_merged ON conversations(account_id,merged_into)`.execute(db);
}
export async function down(db:Kysely<unknown>){
  await sql`DROP TABLE conversation_aliases`.execute(db);
  await sql`DROP INDEX conversation_merged`.execute(db);
  await sql`ALTER TABLE conversations DROP COLUMN name_checked_at`.execute(db);
  await sql`ALTER TABLE conversations DROP COLUMN name_rank`.execute(db);
  await sql`ALTER TABLE conversations DROP COLUMN merged_into`.execute(db);
}
