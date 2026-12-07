import type { Config } from '../config.js';
import { IntegrationError } from './model.js';
import type { ConnectionService } from './service.js';

export interface SchedulerSummary {
  event:'sync.scheduler.round';
  checked:number;
  queued:number;
  errors:{accountId?:string;code:string}[];
}

/** Local timer only; durable work and retry policy belong to the existing queue. */
export class SyncScheduler {
  private timer:ReturnType<typeof setInterval>|undefined;
  private running:Promise<boolean>|null=null;
  private stopped=true;

  constructor(private service:ConnectionService,private config:Config['scheduler'],
    private log:(summary:SchedulerSummary)=>void=()=>{}){}

  private enabled=()=>!this.stopped&&this.config.enabled&&this.service.config.enabled;

  start(){
    if(this.timer||!this.config.enabled||!this.service.config.enabled)return;
    this.stopped=false;
    this.timer=setInterval(()=>{void this.runOnce();},this.config.intervalSeconds*1000);
    this.timer.unref();
  }

  runOnce():Promise<boolean>{
    if(!this.enabled()||this.running)return Promise.resolve(false);
    const round=this.round().finally(()=>{this.running=null;});
    this.running=round;return round;
  }

  private async round():Promise<boolean>{
    const summary:SchedulerSummary={event:'sync.scheduler.round',checked:0,queued:0,errors:[]};
    try{
      const accounts=await this.service.store.schedulerAccounts(this.service.config.providerId);
      for(const account of accounts){
        if(!this.enabled())break;
        summary.checked++;
        try{if(await this.service.reconcileForSync(account.id,this.enabled))summary.queued++;}
        catch(error){summary.errors.push({accountId:account.id,code:error instanceof IntegrationError?error.code:'INTERNAL_ERROR'});}
      }
    }catch{summary.errors.push({code:'DATABASE_UNAVAILABLE'});}
    if(!this.stopped)this.log(summary);
    return true;
  }

  async stop(){
    this.stopped=true;clearInterval(this.timer);this.timer=undefined;
    if(!this.running)return;
    let deadline:ReturnType<typeof setTimeout>|undefined;
    try{await Promise.race([this.running,new Promise<void>(resolve=>{deadline=setTimeout(resolve,10000);})]);}
    finally{clearTimeout(deadline);}
  }
}
