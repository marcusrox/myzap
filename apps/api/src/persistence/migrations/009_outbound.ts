import {sql,type Kysely} from 'kysely';

export async function up(db:Kysely<unknown>){
  await sql`CREATE TABLE outbound_commands (
    sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, account_id TEXT NOT NULL REFERENCES whatsapp_accounts(id),
    conversation_id TEXT NOT NULL, request_key TEXT NOT NULL, session_hash TEXT NOT NULL,
    text TEXT NOT NULL, request_fingerprint TEXT NOT NULL, reply_to TEXT, status TEXT NOT NULL CHECK(status IN ('queued','sending','sent','failed','unknown','cancelled')),
    remote_id TEXT, message_id TEXT, last_error TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
    UNIQUE(account_id,request_key),
    FOREIGN KEY(account_id,conversation_id) REFERENCES conversations(account_id,id),
    FOREIGN KEY(account_id,reply_to) REFERENCES messages(account_id,id),
    FOREIGN KEY(account_id,message_id) REFERENCES messages(account_id,id)
  )`.execute(db);
  await sql`CREATE INDEX outbound_conversation ON outbound_commands(account_id,conversation_id,created_at,id)`.execute(db);
  await sql`ALTER TABLE conversations ADD COLUMN manually_opened INTEGER NOT NULL DEFAULT 0`.execute(db);
  await sql`CREATE TRIGGER outbound_revoked_message AFTER UPDATE ON messages
    WHEN NEW.revoked_at IS NOT NULL BEGIN
      UPDATE outbound_commands SET text='' WHERE account_id=NEW.account_id AND message_id=NEW.id;
    END`.execute(db);
  await sql`CREATE TRIGGER outbound_revoked_confirmation AFTER UPDATE ON outbound_commands
    WHEN NEW.text!='' AND NEW.message_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM messages WHERE account_id=NEW.account_id AND id=NEW.message_id AND revoked_at IS NOT NULL
    ) BEGIN UPDATE outbound_commands SET text='' WHERE id=NEW.id; END`.execute(db);
  for(const operation of ['INSERT','UPDATE','DELETE']){
    const row=operation==='DELETE'?'OLD':'NEW';
    await sql.raw(`CREATE TRIGGER pwa_outbound_${operation.toLowerCase()} AFTER ${operation} ON outbound_commands BEGIN UPDATE account_ui_state SET revision=revision+1 WHERE account_id=${row}.account_id; END`).execute(db);
  }
}
export async function down(db:Kysely<unknown>){
  await sql`DROP TRIGGER outbound_revoked_message`.execute(db);
  await sql`DROP TRIGGER outbound_revoked_confirmation`.execute(db);
  for(const operation of ['insert','update','delete'])await sql.raw(`DROP TRIGGER pwa_outbound_${operation}`).execute(db);
  await db.schema.dropTable('outbound_commands').execute();
  await db.schema.alterTable('conversations').dropColumn('manually_opened').execute();
}
