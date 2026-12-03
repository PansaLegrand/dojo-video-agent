import assert from 'node:assert/strict';
import {speechJourneyHasUnknown} from './campaign';
/** Exclusion requires a separately completed saved-output qualification. It never
 * changes the original failed v1 status or turns that record into new authoring. */
export function qualifiedSpeechExclusion(ledger:any,id:string){assert(/^[a-z0-9-]{1,160}$/.test(id));const trial=ledger.trials.find((t:any)=>t.id===id),assessment=ledger.regrades?.find((r:any)=>r.trialId===id&&r.version==='natural-speech-v2'&&r.qualified===true);assert(trial&&trial.status!=='running'&&trial.turns?.length===2&&assessment,'Exclude only a completed, independently qualified saved-output regrade');assert(!speechJourneyHasUnknown(ledger.requests,trial.host,trial.ordinal),'An unknown journey cannot be selected as qualified');return{trialId:id,caseId:trial.caseId,host:trial.host,file:assessment.file,sha256:assessment.sha256}}
