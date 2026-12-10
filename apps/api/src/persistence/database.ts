import SQLite from 'better-sqlite3';
import { Kysely, SqliteDialect, SqliteAdapter, type Generated } from 'kysely';
import { Migrator } from 'kysely/migration';
import { mkdirSync, existsSync, openSync, closeSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import * as initial from './migrations/001_initial.js';
import * as lifecycle from './migrations/002_session_lifecycle.js';
import * as inbox from './migrations/003_inbox_jobs.js';
import * as messages from './migrations/004_message_store.js';
import * as pwa from './migrations/005_pwa.js';
import * as variants from './migrations/006_media_variants.js';
import * as identity from './migrations/007_conversation_identity.js';
import * as participants from './migrations/008_participant_names.js';
import * as outbound from './migrations/009_outbound.js';
import * as avatars from './migrations/010_avatars.js';
import * as archive from './migrations/011_media_archive.js';
export interface Database {
  media_downloads:{asset_id:string;status:string;attempts:number;available_at:string;last_error:string|null;updated_at:string};
  avatar_cache:{account_id:string;conversation_id:string;bytes:Buffer|null;mime_type:string|null;expires_at:string;checked_at:string};
  outbound_commands:{sequence:Generated<number>;id:string;account_id:string;conversation_id:string;request_key:string;session_hash:string;text:string;request_fingerprint:string;reply_to:string|null;status:string;remote_id:string|null;message_id:string|null;last_error:string|null;created_at:string;updated_at:string};
  users: { id: string; email_normalized: string; password_hash: string; created_at: string; updated_at: string };
  invitations: { id: string; email_normalized: string; token_hash: string; expires_at: string; consumed_at: string | null; created_at: string };
  auth_sessions: { id: string; user_id: string; token_hash: string; expires_at: string; created_at: string };
  whatsapp_accounts: { id: string; owner_user_id: string; provider_id: string; external_session_id: string; created_at: string;
    management_mode:Generated<string>; lifecycle_status:Generated<string|null>; creation_operation_id:Generated<string|null>; current_operation_id:Generated<string|null>;
    webhook_derivation_version:Generated<string|null>; remote_status:Generated<string|null>; last_observed_at:Generated<string|null>; last_error:Generated<string|null>; observation_version:Generated<number> };
  provisioning_operations:{id:string;account_id:string;kind:string;status:string;active_slot:string|null;last_error:string|null;created_at:string;updated_at:string};
  incoming_events:{id:string;account_id:string;event_key:string;body_hash:string;event_type:string;payload:string|null;status:string;received_at:string;message_id:string|null};
  jobs:{id:string;account_id:string;type:string;dedupe_key:string;active_slot:string|null;payload:string;status:string;attempts:number;available_at:string;lease_token:string|null;lease_expires_at:string|null;last_error:string|null;created_at:string;updated_at:string};
  conversations:{id:string;account_id:string;external_id:string;kind:string;name:string|null;activity_at:string;created_at:string;merged_into:Generated<string|null>;name_rank:Generated<number>;name_checked_at:Generated<string|null>;manually_opened:Generated<number>};
  conversation_aliases:{account_id:string;external_id:string;conversation_id:string};
  participant_names:{account_id:string;external_id:string;name:string;name_rank:number;observed_at:string};
  messages:{id:string;account_id:string;conversation_id:string;external_id:string;direction:string|null;participant:string|null;type:string;content_state:string;body:string|null;sent_at:string|null;ingested_at:string;edited_at:string|null;revoked_at:string|null;ack:number|null;ack_error:number;reply_to:string|null};
  message_aliases:{account_id:string;conversation_id:string;alias:string;message_id:string};
  media_assets:{id:string;account_id:string;message_id:string;mime_type:string;size:number|null;cache_key:string|null;cached_at:string|null;expires_at:string|null;status:string;variant_of:Generated<string|null>};
  sync_states:{account_id:string;status:string;coverage:string;progress:string|null;last_success_at:string|null;last_error:string|null};
  account_ui_state: { account_id:string; revision:Generated<number>; tracking_started_at:string };
  local_read_states: {account_id:string;message_id:string;seen_at:string};
  receipt_commands: {id:string;account_id:string;conversation_id:string;request_key:string;payload:string;status:string;last_error:string|null;created_at:string;updated_at:string};
  receipt_attempts: {account_id:string;message_id:string;type:string;command_id:string;status:string};
  user_preferences: { user_id: string; send_read_receipts: Generated<number>; send_played_receipts: Generated<number>; revision:Generated<number>; updated_at: string; download_direct_media:Generated<number>;download_group_media:Generated<number> };
  kysely_migration: { name: string; timestamp: string };
}
export function acquireLock(path: string): () => void {
  mkdirSync(dirname(path), { recursive: true });
  const lock = path + '.lockfile';
  let fd: number;
  try { fd = openSync(lock, 'wx'); }
  catch { throw new Error('Banco em uso ou lock pendente. Pare a API e confira o processo antes de remover o lock.'); }
  writeFileSync(fd, String(process.pid));
  return () => { closeSync(fd); unlinkSync(lock); };
}
export function openDatabase(path: string) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const native = new SQLite(path);
  native.pragma('journal_mode = WAL'); native.pragma('foreign_keys = ON');
  native.pragma('busy_timeout = 5000'); native.pragma('synchronous = FULL');
  // Our migrations use transaction-safe SQLite DDL only (no VACUUM or FK PRAGMAs).
  // Kysely's conservative default disables migration transactions for SQLite.
  class TransactionalAdapter extends SqliteAdapter { override get supportsTransactionalDdl(){return true;} }
  class LocalDialect extends SqliteDialect { override createAdapter(){return new TransactionalAdapter();} }
  const db = new Kysely<Database>({ dialect: new LocalDialect({ database: native }) });
  return { db, native, async close() {
    await db.destroy();
    // Kysely initializes lazily; close the native handle even if no query ran.
    if (native.open) native.close();
  } };
}
export type Connection = ReturnType<typeof openDatabase>;
export const migrations = { '001_initial': initial, '002_session_lifecycle':lifecycle, '003_inbox_jobs':inbox, '004_message_store':messages, '005_pwa':pwa, '006_media_variants':variants, '007_conversation_identity':identity, '008_participant_names':participants, '009_outbound':outbound, '010_avatars':avatars, '011_media_archive':archive };
export async function migrate(connection: Connection): Promise<void> {
  const migrator = new Migrator({ db: connection.db, provider: { getMigrations: async () => migrations } });
  const result = await migrator.migrateToLatest();
  if (result.error) throw new Error('Falha nas migrations. Verifique o esquema e o backup antes de tentar novamente.');
}
export async function isReady(connection: Connection): Promise<boolean> {
  try {
    const executed = await connection.db.selectFrom('kysely_migration').select('name').orderBy('name').execute();
    return JSON.stringify(executed.map(m => m.name)) === JSON.stringify(Object.keys(migrations).sort());
  } catch { return false; }
}
export async function backupDatabase(source: string, target: string): Promise<void> {
  if (!existsSync(source) || resolve(source) === resolve(target)) throw new Error('Origem de backup inválida.');
  mkdirSync(dirname(target), { recursive: true });
  const fd = openSync(target, 'wx'); closeSync(fd);
  let sourceDb: SQLite.Database | undefined;
  try {
    sourceDb = new SQLite(source, { readonly: true, fileMustExist: true });
    await sourceDb.backup(target);
  }
  catch { unlinkSync(target); throw new Error('Falha ao criar backup.'); }
  finally { sourceDb?.close(); }
}
export async function restoreDatabase(source: string, target: string): Promise<void> {
  if (existsSync(target) || existsSync(target + '.lockfile')) throw new Error('Restauração exige destino novo e API parada.');
  const release = acquireLock(target);
  try {
    const check = new SQLite(source, { readonly: true, fileMustExist: true });
    try {
      if (check.pragma('integrity_check', { simple: true }) !== 'ok' || (check.pragma('foreign_key_check') as unknown[]).length) throw new Error('Backup inválido.');
    } finally { check.close(); }
    await backupDatabase(source, target);
    const restored = new SQLite(target, { readonly: true });
    try {
      if (restored.pragma('integrity_check', { simple: true }) !== 'ok' || (restored.pragma('foreign_key_check') as unknown[]).length) throw new Error('Restauração inválida.');
    } finally { restored.close(); }
  } finally { release(); }
}
