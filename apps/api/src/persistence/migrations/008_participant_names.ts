import {sql,type Kysely} from 'kysely';
export async function up(db:Kysely<unknown>){
  await sql`CREATE TABLE participant_names (
    account_id TEXT NOT NULL REFERENCES whatsapp_accounts(id),
    external_id TEXT NOT NULL, name TEXT NOT NULL, name_rank INTEGER NOT NULL,
    observed_at TEXT NOT NULL, PRIMARY KEY(account_id,external_id)
  )`.execute(db);
  for(const operation of ['INSERT','UPDATE','DELETE']){
    const row=operation==='DELETE'?'OLD':'NEW';
    await sql.raw(`CREATE TRIGGER participant_names_${operation.toLowerCase()} AFTER ${operation} ON participant_names BEGIN
      UPDATE account_ui_state SET revision=revision+1 WHERE account_id=${row}.account_id;
    END`).execute(db);
  }
}
export async function down(db:Kysely<unknown>){await db.schema.dropTable('participant_names').execute();}
