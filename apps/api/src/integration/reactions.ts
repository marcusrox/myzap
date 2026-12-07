import type {MessageReaction} from '@myzap/contracts';
import type {IntegrationStore} from './store.js';
import type {Conversation,Message} from './model.js';
import {canonicalChatId} from './normalize.js';

export async function publicationTarget(store:IntegrationStore,account:string,chat:Conversation,reference:string){
  let target=await store.message(account,chat.id,reference);
  if(!target){const candidate=await store.messageById(account,reference),scope=candidate?await store.conversationById(account,candidate.conversationId):undefined;if(scope?.id===chat.id)target=candidate;}
  return target;
}
export async function participantLabel(store:IntegrationStore,account:string,chat:Conversation,m:Message){
  return (m.direction==='outgoing'?'Você':m.participant?await store.participantName(account,m.participant)??`Contato · ${m.participant.split('@')[0].slice(-6)}`:chat.kind==='direct'?chat.name??'Contato':'Pessoa não identificada').slice(0,200);
}

/** Derive active reactions from retained events, independently of page boundaries. */
export async function reactionSummaries(store:IntegrationStore,account:string,chat:Conversation,items:Message[]){
  const wanted=new Set(items.filter(m=>m.type!=='reaction').map(m=>m.id));
  const groups=new Map<string,Map<string,Message>>(),targets=new Map<string,Message|undefined>(),actors=new Map<string,string>();
  for(const reaction of await store.reactionMessages(account,chat.id)){
    if(!reaction.replyTo)continue;
    if(!targets.has(reaction.replyTo)){
      targets.set(reaction.replyTo,await publicationTarget(store,account,chat,reaction.replyTo));
    }
    const original=targets.get(reaction.replyTo);if(!original||!wanted.has(original.id))continue;
    let actor=reaction.direction==='outgoing'?'self':reaction.participant?canonicalChatId(reaction.participant):chat.kind==='direct'?'peer':reaction.id;
    if(reaction.direction!=='outgoing'&&reaction.participant){
      if(!actors.has(actor)){const contact=await store.conversation(account,actor);actors.set(actor,contact?.id??actor);}
      actor=actors.get(actor)!;
    }
    const current=groups.get(original.id)??new Map<string,Message>();current.set(actor,reaction);groups.set(original.id,current);
  }
  const summaries=new Map<string,MessageReaction[]>();
  for(const [id,byActor] of groups){
    const active:MessageReaction[]=[];
    for(const r of byActor.values()){
      if(r.revokedAt||r.body==='')continue;
      active.push({id:r.id,emoji:r.body===null?null:r.body.slice(0,128),name:await participantLabel(store,account,chat,r)});
    }
    summaries.set(id,active);
  }
  return summaries;
}
