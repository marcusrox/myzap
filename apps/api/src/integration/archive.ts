import type {Kysely} from 'kysely';
import type {Database} from '../persistence/database.js';
import type {ConnectionService} from './service.js';
import type {MediaService} from './media.js';
import {IntegrationError} from './model.js';

/** Durable queue; one API process owns the database lock. At most two downloads. */
export class MediaArchive {
  private timer:ReturnType<typeof setInterval>|undefined;
  private running:Promise<void>|undefined;
  private stopped=false;
  constructor(private db:Kysely<Database>,private media:MediaService,private connection:ConnectionService,private clock:()=>Date){}
  private candidates(){
    return this.db.selectFrom('media_assets as asset').innerJoin('messages as m','m.id','asset.message_id')
      .innerJoin('conversations as c','c.id','m.conversation_id').innerJoin('whatsapp_accounts as a','a.id','asset.account_id')
      .innerJoin('user_preferences as p','p.user_id','a.owner_user_id')
      .where('asset.variant_of','is',null).where('asset.cache_key','is',null).where('asset.status','!=','revoked').where('m.revoked_at','is',null)
      .where(eb=>eb.or([eb.and([eb('c.kind','=','direct'),eb('p.download_direct_media','=',1)]),eb.and([eb('c.kind','=','group'),eb('p.download_group_media','=',1)])]));
  }
  async reconcile(){
    const now=this.clock().toISOString();
    await this.db.transaction().execute(async tx=>{
      // Preferences are rechecked before every claim; pending work is cancelled on opt-out.
      const eligible=this.candidates().select('asset.id');
      await tx.updateTable('media_downloads').set({status:'cancelled',updated_at:now}).where('status','=','pending').where('asset_id','not in',eligible).execute();
      const originals=tx.selectFrom('media_assets').select('id').where('variant_of','is',null).where('cache_key','is not',null);
      await tx.updateTable('media_downloads').set({status:'done',last_error:null,updated_at:now}).where('asset_id','in',originals).where('status','!=','done').execute();
      await tx.insertInto('media_downloads').columns(['asset_id','status','attempts','available_at','last_error','updated_at'])
        .expression(this.candidates().select(eb=>['asset.id as asset_id',eb.val('pending').as('status'),eb.val(0).as('attempts'),eb.val(now).as('available_at'),eb.val(null).as('last_error'),eb.val(now).as('updated_at')]))
        .onConflict(oc=>oc.column('asset_id').doNothing()).execute();
      await tx.updateTable('media_downloads').set({status:'pending',attempts:0,available_at:now,last_error:null,updated_at:now})
        .where('status','in',['cancelled','done']).where('asset_id','in',eligible).execute();
    });
  }
  async tick(){
    if(this.running||this.stopped||!this.connection.config.enabled)return;
    this.running=this.round().finally(()=>{this.running=undefined;});await this.running;
  }
  private async round(){
    await this.reconcile();
    const rows=await this.candidates().innerJoin('media_downloads as d','d.asset_id','asset.id')
      .select(['asset.id','asset.account_id','a.owner_user_id','d.attempts'])
      .where('a.management_mode','=','myzap').where('a.provider_id','=',this.connection.config.providerId).where('a.lifecycle_status','=','connected')
      .where('d.status','=','pending').where('d.available_at','<=',this.clock().toISOString()).orderBy('d.available_at').orderBy('asset.id').limit(2).execute();
    await Promise.all(rows.map(async row=>{
      if(this.stopped)return;
      await this.db.updateTable('media_downloads').set({status:'running',attempts:row.attempts+1,updated_at:this.clock().toISOString()}).where('asset_id','=',row.id).execute();
      try{
        await this.media.get(row.owner_user_id,row.account_id,row.id);
        await this.db.updateTable('media_downloads').set({status:'done',last_error:null,updated_at:this.clock().toISOString()}).where('asset_id','=',row.id).execute();
      }catch(error){
        const code=error instanceof IntegrationError?error.code:'MEDIA_UNAVAILABLE';
        const unavailable=['MEDIA_REVOKED','MEDIA_UNSUPPORTED','MEDIA_TOO_LARGE','RESOURCE_NOT_FOUND','PROVIDER_RESPONSE_INVALID'].includes(code);
        const delay=code==='MEDIA_STORAGE_FULL'?300:Math.min(21600,60*2**Math.min(row.attempts,9));
        await this.db.updateTable('media_downloads').set({status:unavailable?'unavailable':'pending',last_error:code,
          available_at:new Date(this.clock().getTime()+delay*1000).toISOString(),updated_at:this.clock().toISOString()}).where('asset_id','=',row.id).execute();
      }
    }));
  }
  async status(account:string){
    const jobs=await this.db.selectFrom('media_downloads as d').innerJoin('media_assets as asset','asset.id','d.asset_id')
      .select(['d.status','d.last_error']).where('asset.account_id','=',account).execute();
    const stored=await this.db.selectFrom('media_assets').select(eb=>[eb.fn.count<number>('id').as('count'),eb.fn.sum<number>('size').as('bytes')])
      .where('account_id','=',account).where('variant_of','is',null).where('cache_key','is not',null).executeTakeFirstOrThrow();
    return {stored:Number(stored.count),bytes:Number(stored.bytes??0),pending:jobs.filter(j=>j.status==='pending').length,running:jobs.filter(j=>j.status==='running').length,
      unavailable:jobs.filter(j=>j.status==='unavailable').length,storageFull:jobs.some(j=>j.status==='pending'&&j.last_error==='MEDIA_STORAGE_FULL'),
      retrying:jobs.filter(j=>j.status==='pending'&&j.last_error).length};
  }
  async retry(account:string){
    await this.db.updateTable('media_downloads').set({status:'pending',attempts:0,last_error:null,available_at:this.clock().toISOString(),updated_at:this.clock().toISOString()})
      .where('asset_id','in',this.db.selectFrom('media_assets').select('id').where('account_id','=',account)).where('status','in',['pending','unavailable']).execute();
    await this.reconcile();
  }
  async start(){
    await this.db.updateTable('media_downloads').set({status:'pending'}).where('status','=','running').execute();
    this.timer=setInterval(()=>{void this.tick().catch(()=>{});},2000);this.timer.unref();
    void this.tick().catch(()=>{});
  }
  async stop(){this.stopped=true;clearInterval(this.timer);await this.running;}
}
