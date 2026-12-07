import type { ServerResponse } from 'node:http';
import type { PwaStore } from './store.js';
import { IntegrationError } from '../integration/model.js';

interface Client {owner:string;account:string;response:ServerResponse;authorize:()=>Promise<boolean>;revision:number|null;ticks:number}
export class AccountEvents {
  private clients=new Set<Client>();
  private timer:ReturnType<typeof setInterval>|undefined;
  private running=false;
  constructor(private store:PwaStore){}
  canSubscribe(owner:string){if([...this.clients].filter(c=>c.owner===owner).length>=2)throw new IntegrationError('RATE_LIMITED');}
  subscribe(owner:string,account:string,response:ServerResponse,authorize:()=>Promise<boolean>){
    const c:Client={owner,account,response,authorize,revision:null,ticks:0};this.clients.add(c);
    response.on('close',()=>{this.clients.delete(c);if(!this.clients.size){clearInterval(this.timer);this.timer=undefined;}});
    if(!this.timer){this.timer=setInterval(()=>{void this.tick();},1000);this.timer.unref();}
    void this.tick();
  }
  async tick(){
    if(this.running)return;this.running=true;
    try {
      const revisions=new Map<string,number>();
      for(const c of this.clients){
        try {
          if(!await c.authorize()){c.response.write('event: expired\ndata: {}\n\n');c.response.end();continue;}
          if(!revisions.has(c.account))revisions.set(c.account,await this.store.revision(c.account));
          const revision=revisions.get(c.account)!;
          if(c.revision!==revision){c.revision=revision;if(!c.response.write(`id: ${revision}\nevent: invalidate\ndata: ${JSON.stringify({revision})}\n\n`))c.response.end();}
          else if(++c.ticks%15===0&&!c.response.write(': heartbeat\n\n'))c.response.end();
        }catch{c.response.end();}
      }
    }finally{this.running=false;}
  }
  close(){clearInterval(this.timer);this.timer=undefined;for(const c of this.clients)c.response.end();this.clients.clear();}
}
