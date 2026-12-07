import { type Kysely, sql } from 'kysely';
export async function up(db: Kysely<unknown>) {
  await db.schema.alterTable('whatsapp_accounts').addColumn('management_mode', 'text', c => c.notNull().defaultTo('external').check(sql`management_mode in ('external','myzap')`)).execute();
  for (const column of ['lifecycle_status', 'creation_operation_id', 'current_operation_id', 'webhook_derivation_version', 'remote_status', 'last_observed_at', 'last_error']) {
    await db.schema.alterTable('whatsapp_accounts').addColumn(column, 'text').execute();
  }
  await db.schema.alterTable('whatsapp_accounts').addColumn('observation_version', 'integer', c => c.notNull().defaultTo(0)).execute();
  await db.schema.createTable('provisioning_operations')
    .addColumn('id', 'text', c => c.primaryKey()).addColumn('account_id', 'text', c => c.notNull().references('whatsapp_accounts.id').onDelete('restrict'))
    .addColumn('kind', 'text', c => c.notNull()).addColumn('status', 'text', c => c.notNull())
    .addColumn('active_slot', 'text').addColumn('last_error', 'text')
    .addColumn('created_at', 'text', c => c.notNull()).addColumn('updated_at', 'text', c => c.notNull())
    .addUniqueConstraint('operation_active_unique', ['account_id', 'active_slot']).execute();
}
export async function down(db: Kysely<unknown>) {
  await db.schema.dropTable('provisioning_operations').execute();
  for (const c of ['management_mode','lifecycle_status','creation_operation_id','current_operation_id','webhook_derivation_version','remote_status','last_observed_at','last_error','observation_version']) await db.schema.alterTable('whatsapp_accounts').dropColumn(c).execute();
}
