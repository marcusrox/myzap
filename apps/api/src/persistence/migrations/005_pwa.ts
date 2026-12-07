import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>) {
  await sql`CREATE TABLE account_ui_state (
    account_id TEXT PRIMARY KEY REFERENCES whatsapp_accounts(id),
    revision INTEGER NOT NULL DEFAULT 0,
    tracking_started_at TEXT NOT NULL
  )`.execute(db);
  await sql`INSERT INTO account_ui_state(account_id,tracking_started_at)
    SELECT id,strftime('%Y-%m-%dT%H:%M:%fZ','now') FROM whatsapp_accounts`.execute(db);
  await sql`CREATE TABLE local_read_states (
    account_id TEXT NOT NULL, message_id TEXT NOT NULL, seen_at TEXT NOT NULL,
    PRIMARY KEY(account_id,message_id),
    FOREIGN KEY(account_id,message_id) REFERENCES messages(account_id,id)
  )`.execute(db);
  await sql`ALTER TABLE user_preferences ADD COLUMN revision INTEGER NOT NULL DEFAULT 0`.execute(db);
  await sql`CREATE TABLE receipt_commands (
    id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES whatsapp_accounts(id),
    conversation_id TEXT NOT NULL, request_key TEXT NOT NULL, payload TEXT NOT NULL,
    status TEXT NOT NULL, last_error TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
    UNIQUE(account_id,request_key),
    FOREIGN KEY(account_id,conversation_id) REFERENCES conversations(account_id,id)
  )`.execute(db);
  await sql`CREATE TABLE receipt_attempts (
    account_id TEXT NOT NULL, message_id TEXT NOT NULL, type TEXT NOT NULL,
    command_id TEXT NOT NULL REFERENCES receipt_commands(id), status TEXT NOT NULL,
    PRIMARY KEY(account_id,message_id,type),
    FOREIGN KEY(account_id,message_id) REFERENCES messages(account_id,id)
  )`.execute(db);
  await sql`CREATE TRIGGER pwa_account_insert AFTER INSERT ON whatsapp_accounts BEGIN
    INSERT INTO account_ui_state(account_id,tracking_started_at) VALUES(NEW.id,NEW.created_at);
  END`.execute(db);
  for (const table of ['messages','conversations','sync_states','local_read_states','receipt_commands']) {
    for (const operation of ['INSERT','UPDATE','DELETE']) {
      const row = operation === 'DELETE' ? 'OLD' : 'NEW';
      await sql.raw(`CREATE TRIGGER pwa_${table}_${operation.toLowerCase()} AFTER ${operation} ON ${table} BEGIN
        UPDATE account_ui_state SET revision=revision+1 WHERE account_id=${row}.account_id;
      END`).execute(db);
    }
  }
  await sql`CREATE TRIGGER pwa_account_update AFTER UPDATE ON whatsapp_accounts BEGIN
    UPDATE account_ui_state SET revision=revision+1 WHERE account_id=NEW.id;
  END`.execute(db);
  await sql`CREATE TRIGGER pwa_preferences_update AFTER UPDATE ON user_preferences BEGIN
    UPDATE account_ui_state SET revision=revision+1 WHERE account_id IN
      (SELECT id FROM whatsapp_accounts WHERE owner_user_id=NEW.user_id);
  END`.execute(db);
}

export async function down(db: Kysely<unknown>) {
  for (const table of ['messages','conversations','sync_states','local_read_states','receipt_commands']) {
    for (const operation of ['insert','update','delete']) await sql.raw(`DROP TRIGGER pwa_${table}_${operation}`).execute(db);
  }
  for (const trigger of ['pwa_account_insert','pwa_account_update','pwa_preferences_update']) await sql.raw(`DROP TRIGGER ${trigger}`).execute(db);
  for (const table of ['receipt_attempts','receipt_commands','local_read_states','account_ui_state']) await sql.raw(`DROP TABLE ${table}`).execute(db);
  await sql`ALTER TABLE user_preferences DROP COLUMN revision`.execute(db);
}
