import {canonicalSerialize} from '../../packages/core/src/lib/video-project/document';
import assert from 'node:assert/strict';
import {speechJourneyHasUnknown} from './campaign';
/** Exclusion requires a separately completed saved-output qualification. It never
 * changes the original failed v1 status or turns that record into new authoring. */
export function qualifiedSpeechExclusion(ledger:any,id:string){assert(/^[a-z0-9-]{1,160}$/.test(id));const trial=ledger.trials.find((t:any)=>t.id===id),assessment=ledger.regrades?.find((r:any)=>r.trialId===id&&r.version==='natural-speech-v2'&&r.qualified===true);assert(trial&&trial.status!=='running'&&trial.turns?.length===2&&assessment,'Exclude only a completed, independently qualified saved-output regrade');assert(!speechJourneyHasUnknown(ledger.requests,trial.host,trial.ordinal),'An unknown journey cannot be selected as qualified');return{trialId:id,caseId:trial.caseId,host:trial.host,file:assessment.file,sha256:assessment.sha256}}

export function sameSpeechProduct(before:any,after:any,host:'open-source'|'commercial-web'){
 assert(['open-source','commercial-web'].includes(host),'Choose an explicit qualification host');
 const shared=(value:any)=>canonicalSerialize({runtimeHashes:value.runtimeHashes,speechAuthoring:value.speechAuthoring,speechPreview:value.speechPreview,speechContext:value.speechContext??null,graphicsSchemaReading:value.graphicsSchemaReading??null,repairContext:value.repairContext??null,engineRelease:value.engineRelease});
 if(shared(before)!==shared(after))return false;
 assert(before.verifiedHostProductSource==='same'&&['same','changed'].includes(after.verifiedHostProductSource),'Compare only source-verified host identities');
 if(after.verifiedHostProductSource==='changed')return false;
 const a=before.localSpeechReplayPolicy,b=after.localSpeechReplayPolicy;assert(a&&b,'Missing verified local speech policy identity');
 if(a.modelInputSha256!==b.modelInputSha256)return false;
 return host==='commercial-web'||a.identitySha256===b.identitySha256;
}
export function assertFreshSpeechCandidate(before:any,after:any,explicit:boolean,host:'open-source'|'commercial-web'){assert(explicit,'A prior paid journey exists; explicitly select --fresh-candidate for a changed product, or use saved-output regrading');assert(!sameSpeechProduct(before,after,host),'Evaluator-only changes do not authorize regeneration of prior paid authoring');}
export function assertSpeechQualificationProduct(before:any,after:any,host:'open-source'|'commercial-web'){assert(sameSpeechProduct(before,after,host),'A qualified old-product result cannot be excluded/pool-selected into a new product candidate');}
