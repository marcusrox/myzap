import type { Kysely } from 'kysely';
export async function up(db: Kysely<unknown>) {
  await db.schema.createTable('conversations')
    .addColumn('id','text',c=>c.primaryKey()).addColumn('account_id','text',c=>c.notNull().references('whatsapp_accounts.id').onDelete('restrict'))
    .addColumn('external_id','text',c=>c.notNull()).addColumn('kind','text',c=>c.notNull())
    .addColumn('name','text').addColumn('activity_at','text',c=>c.notNull()).addColumn('created_at','text',c=>c.notNull())
    .addUniqueConstraint('conversation_external',['account_id','external_id'])
    .addUniqueConstraint('conversation_scope',['account_id','id']).execute();
  await db.schema.createIndex('conversation_page').on('conversations').columns(['account_id','activity_at','id']).execute();
  await db.schema.createTable('messages')
    .addColumn('id','text',c=>c.primaryKey()).addColumn('account_id','text',c=>c.notNull()).addColumn('conversation_id','text',c=>c.notNull())
    .addColumn('external_id','text',c=>c.notNull()).addColumn('direction','text').addColumn('participant','text')
    .addColumn('type','text',c=>c.notNull()).addColumn('content_state','text',c=>c.notNull()).addColumn('body','text')
    .addColumn('sent_at','text').addColumn('ingested_at','text',c=>c.notNull()).addColumn('edited_at','text').addColumn('revoked_at','text')
    .addColumn('ack','integer').addColumn('ack_error','integer',c=>c.notNull().defaultTo(0)).addColumn('reply_to','text')
    .addForeignKeyConstraint('message_conversation',['account_id','conversation_id'],'conversations',['account_id','id'],c=>c.onDelete('restrict'))
    .addUniqueConstraint('message_external',['account_id','conversation_id','external_id'])
    .addUniqueConstraint('message_scope',['account_id','id']).execute();
  await db.schema.createIndex('message_page').on('messages').columns(['account_id','conversation_id','sent_at','id']).execute();
  await db.schema.alterTable('incoming_events').addColumn('message_id','text',c=>c.references('messages.id').onDelete('restrict')).execute();
  await db.schema.createTable('message_aliases')
    .addColumn('account_id','text',c=>c.notNull()).addColumn('conversation_id','text',c=>c.notNull())
    .addColumn('alias','text',c=>c.notNull()).addColumn('message_id','text',c=>c.notNull())
    .addPrimaryKeyConstraint('alias_identity',['account_id','conversation_id','alias'])
    .addForeignKeyConstraint('alias_message',['account_id','message_id'],'messages',['account_id','id'],c=>c.onDelete('restrict')).execute();
  await db.schema.createTable('media_assets')
    .addColumn('id','text',c=>c.primaryKey()).addColumn('account_id','text',c=>c.notNull()).addColumn('message_id','text',c=>c.notNull())
    .addColumn('mime_type','text',c=>c.notNull()).addColumn('size','integer').addColumn('cache_key','text')
    .addColumn('cached_at','text').addColumn('expires_at','text').addColumn('status','text',c=>c.notNull().defaultTo('missing'))
    .addForeignKeyConstraint('media_message',['account_id','message_id'],'messages',['account_id','id'],c=>c.onDelete('restrict'))
    .addUniqueConstraint('media_identity',['account_id','message_id']).execute();
  await db.schema.createTable('sync_states')
    .addColumn('account_id','text',c=>c.primaryKey().references('whatsapp_accounts.id').onDelete('restrict'))
    .addColumn('status','text',c=>c.notNull()).addColumn('coverage','text',c=>c.notNull())
    .addColumn('progress','text').addColumn('last_success_at','text').addColumn('last_error','text').execute();
}
export async function down(db: Kysely<unknown>) {
  await db.schema.alterTable('incoming_events').dropColumn('message_id').execute();
  for(const t of ['sync_states','media_assets','message_aliases','messages','conversations']) await db.schema.dropTable(t).execute();
}
