import {canonicalSerialize} from '../../packages/core/src/lib/video-project/document';
import assert from 'node:assert/strict';
import {speechJourneyHasUnknown} from './campaign';
/** Exclusion requires a separately completed saved-output qualification. It never
 * changes the original failed v1 status or turns that record into new authoring. */
export function qualifiedSpeechExclusion(ledger:any,id:string){assert(/^[a-z0-9-]{1,160}$/.test(id));const trial=ledger.trials.find((t:any)=>t.id===id),assessment=ledger.regrades?.find((r:any)=>r.trialId===id&&r.version==='natural-speech-v2'&&r.qualified===true);assert(trial&&trial.status!=='running'&&trial.turns?.length===2&&assessment,'Exclude only a completed, independently qualified saved-output regrade');assert(!speechJourneyHasUnknown(ledger.requests,trial.host,trial.ordinal),'An unknown journey cannot be selected as qualified');return{trialId:id,caseId:trial.caseId,host:trial.host,file:assessment.file,sha256:assessment.sha256}}

export function sameSpeechProduct(before:any,after:any){return canonicalSerialize({runtimeHashes:before.runtimeHashes,speechAuthoring:before.speechAuthoring,speechPreview:before.speechPreview,speechContext:before.speechContext??null,engineRelease:before.engineRelease})===canonicalSerialize({runtimeHashes:after.runtimeHashes,speechAuthoring:after.speechAuthoring,speechPreview:after.speechPreview,speechContext:after.speechContext??null,engineRelease:after.engineRelease})}
/** A known paid journey is not silently regenerated for an evaluator change.
 * An explicitly selected, materially different runtime/policy gets a fresh test;
 * old successful outputs cannot be pooled into that new product matrix. */
export function assertFreshSpeechCandidate(before:any,after:any,explicit:boolean){assert(explicit,'A prior paid journey exists; explicitly select --fresh-candidate for a changed product, or use saved-output regrading');assert(!sameSpeechProduct(before,after),'Evaluator-only changes do not authorize regeneration of prior paid authoring');}
export function assertSpeechQualificationProduct(before:any,after:any){assert(sameSpeechProduct(before,after),'A qualified old-product result cannot be excluded/pool-selected into a new product candidate');}
