import type { Kysely } from 'kysely';
import type { Database } from '../persistence/database.js';
import { IntegrationError, type Conversation, type Gateway, type ManagedAccount } from './model.js';
import { avatarMime } from './gateway.js';

type Avatar={bytes:Buffer;mimeType:string};
const MAX_ENTRIES=128;

export class AvatarService {
  private pending=new Map<string,Promise<Avatar|null>>();
  private active=0;
  private waiters:(()=>void)[]=[];
  private stopped=false;
  constructor(private db:Kysely<Database>,private gateway:Gateway,private enabled:boolean,private clock:()=>Date){}

  async get(a:ManagedAccount,c:Conversation):Promise<Avatar|null>{
    const cached=await this.db.selectFrom('avatar_cache').selectAll().where('account_id','=',a.id).where('conversation_id','=',c.id).executeTakeFirst();
    if(cached&&cached.expires_at>this.clock().toISOString())return cached.bytes&&cached.mime_type?{bytes:cached.bytes,mimeType:cached.mime_type}:null;
    if(this.stopped||!this.enabled||a.status!=='connected'||!this.gateway.getConversationAvatar)return null;
    const key=a.id+':'+c.id,existing=this.pending.get(key);if(existing)return existing;
    if(this.pending.size>=32)return null;
    const promise=this.acquire(a,c).finally(()=>this.pending.delete(key));this.pending.set(key,promise);return promise;
  }
  private async acquire(a:ManagedAccount,c:Conversation):Promise<Avatar|null>{
    if(this.active>=2)await new Promise<void>(r=>this.waiters.push(r));else this.active++;
    try{
      if(this.stopped)return null;
      let avatar:Avatar|null=null,ttl=3600000;
      try{
        avatar=await this.gateway.getConversationAvatar!(a,c);
        if(avatar){
          if(avatar.bytes.length>512*1024)throw new IntegrationError('MEDIA_TOO_LARGE');
          avatar={bytes:avatar.bytes,mimeType:avatarMime(avatar.bytes)};ttl=24*3600000;
        }
      }catch(error){if(!(error instanceof IntegrationError))throw error;avatar=null;ttl=5*60000;}
      const now=this.clock();
      await this.db.transaction().execute(async tx=>{
        await tx.deleteFrom('avatar_cache').where('expires_at','<=',now.toISOString()).execute();
        await tx.insertInto('avatar_cache').values({account_id:a.id,conversation_id:c.id,bytes:avatar?.bytes??null,mime_type:avatar?.mimeType??null,
          checked_at:now.toISOString(),expires_at:new Date(now.getTime()+ttl).toISOString()})
          .onConflict(oc=>oc.columns(['account_id','conversation_id']).doUpdateSet(eb=>({bytes:eb.ref('excluded.bytes'),mime_type:eb.ref('excluded.mime_type'),checked_at:eb.ref('excluded.checked_at'),expires_at:eb.ref('excluded.expires_at')}))).execute();
        const evicted=await tx.selectFrom('avatar_cache').select(['account_id','conversation_id']).orderBy('checked_at','desc').orderBy('account_id').orderBy('conversation_id').limit(-1).offset(MAX_ENTRIES).execute();
        for(const entry of evicted)await tx.deleteFrom('avatar_cache').where('account_id','=',entry.account_id).where('conversation_id','=',entry.conversation_id).execute();
      });
      return avatar;
    }finally{const next=this.waiters.shift();if(next)next();else this.active--;}
  }
  async stop(){this.stopped=true;await Promise.allSettled(this.pending.values());}
}
