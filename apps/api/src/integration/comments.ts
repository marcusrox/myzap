import type {MessageComment} from '@myzap/contracts';
import type {IntegrationStore} from './store.js';
import type {Conversation,Message} from './model.js';
import {participantLabel,publicationTarget} from './reactions.js';

/** Keep all comments (including multiple from one author), in chronological order. */
export async function commentSummaries(store:IntegrationStore,account:string,chat:Conversation,items:Message[]){
  const wanted=new Set(items.filter(m=>!['reaction','comment'].includes(m.type)).map(m=>m.id));
  const groups=new Map<string,MessageComment[]>(),targets=new Map<string,Message|undefined>();
  for(const comment of await store.commentMessages(account,chat.id)){
    if(!comment.replyTo)continue;
    if(!targets.has(comment.replyTo))targets.set(comment.replyTo,await publicationTarget(store,account,chat,comment.replyTo));
    const original=targets.get(comment.replyTo);if(!original||!wanted.has(original.id))continue;
    const comments=groups.get(original.id)??[];
    comments.push({id:comment.id,name:await participantLabel(store,account,chat,comment),body:comment.revokedAt?null:comment.body,sentAt:comment.sentAt,editedAt:comment.editedAt,contentState:comment.contentState});
    groups.set(original.id,comments);
  }
  return groups;
}
