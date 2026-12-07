import type { Kysely } from 'kysely';
export async function up(db: Kysely<unknown>) {
  await db.schema.createTable('incoming_events')
    .addColumn('id','text', c=>c.primaryKey()).addColumn('account_id','text',c=>c.notNull().references('whatsapp_accounts.id').onDelete('restrict'))
    .addColumn('event_key','text',c=>c.notNull()).addColumn('body_hash','text',c=>c.notNull())
    .addColumn('event_type','text',c=>c.notNull()).addColumn('payload','text')
    .addColumn('status','text',c=>c.notNull()).addColumn('received_at','text',c=>c.notNull())
    .addUniqueConstraint('event_identity',['account_id','event_key']).execute();
  await db.schema.createTable('jobs')
    .addColumn('id','text',c=>c.primaryKey()).addColumn('account_id','text',c=>c.notNull().references('whatsapp_accounts.id').onDelete('restrict'))
    .addColumn('type','text',c=>c.notNull()).addColumn('dedupe_key','text',c=>c.notNull()).addColumn('active_slot','text')
    .addColumn('payload','text',c=>c.notNull()).addColumn('status','text',c=>c.notNull())
    .addColumn('attempts','integer',c=>c.notNull().defaultTo(0)).addColumn('available_at','text',c=>c.notNull())
    .addColumn('lease_token','text').addColumn('lease_expires_at','text').addColumn('last_error','text')
    .addColumn('created_at','text',c=>c.notNull()).addColumn('updated_at','text',c=>c.notNull())
    .addUniqueConstraint('job_identity',['account_id','type','dedupe_key'])
    .addUniqueConstraint('job_active',['account_id','type','active_slot']).execute();
  await db.schema.createIndex('jobs_ready').on('jobs').columns(['status','available_at']).execute();
  await db.schema.createIndex('events_retention').on('incoming_events').columns(['status','received_at']).execute();
}
export async function down(db: Kysely<unknown>) { await db.schema.dropTable('jobs').execute(); await db.schema.dropTable('incoming_events').execute(); }
