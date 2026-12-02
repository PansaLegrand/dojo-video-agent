import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {IndependentTrialBudget} from '../creative-r36/campaign-continuation';
import {GptResponsesModel} from '../../packages/adapters/src/gpt-responses';
import {createCreativeCampaignModel,atomicReport} from '../agent/creative-runner';
import {assertKieEvaluationEndpoint} from '../agent/reliability';
export const chartAuthorization=Object.freeze({id:'natural-chart-workflow-r38-2026-11-30',maximumUsd:20,maximumRequests:160,rates:{inputUsdPerMillion:3.5,outputUsdPerMillion:14},model:'gpt-6-astra',endpoint:'https://api.kie.ai/codex/v1/responses',scope:'NEW natural chart-plus-follow-up qualification. No ASR or media generation; previous campaigns remain closed and unchanged.'});
export function chartJourneyHasUnknown(requests:any[],host:string,variant:number){return requests.some(r=>r.phase==='unknown'&&r.host===host&&r.repetition===variant&&['natural-chart','natural-chart:independent-review'].includes(r.scenario));}
const hash=(v:Uint8Array)=>createHash('sha256').update(v).digest('hex');
export async function openChartCampaign(directory:string,frozenFiles:string[],live:boolean){
 await fs.mkdir(directory,{recursive:true,mode:0o700});const lock=path.join(directory,'campaign.lock'),handle=await fs.open(lock,'wx',0o600);await handle.writeFile(JSON.stringify({pid:process.pid,at:new Date().toISOString()}));
 try{
  const file=path.join(directory,'ledger.json'),frozen=Object.fromEntries(await Promise.all(frozenFiles.map(async file=>[file,hash(await fs.readFile(file))])));
  let ledger:any;try{ledger=JSON.parse(await fs.readFile(file,'utf8'));assert.deepEqual(ledger.authorization,chartAuthorization,'This is not the newly authorized chart campaign');assert.equal(ledger.dryRun,!live);for(const [file,digest]of Object.entries(ledger.frozen))assert.equal(hash(await fs.readFile(file)),digest,'Prior frozen source/input record changed');
   ledger.freezeHistory??=[];for(const [file,digest]of Object.entries(frozen)){if(ledger.frozen[file])assert.equal(ledger.frozen[file],digest);else{ledger.frozen[file]=digest;ledger.freezeHistory.push({file,sha256:digest,beforeRequest:ledger.admissions.length+1})}}}catch(error:any){if(error.code!=='ENOENT')throw error;ledger={version:1,authorization:chartAuthorization,dryRun:!live,frozen,createdAt:new Date().toISOString(),requests:[],admissions:[],trials:[]};}
  let context:any={host:'setup',scenario:'setup',repetition:1,turn:1};const budget=new IndependentTrialBudget(ledger.requests,()=>context,chartAuthorization);
  assert(Array.isArray(ledger.admissions)&&ledger.admissions.length<=160);
  for(const [i,r]of ledger.admissions.entries()){assert.equal(r.ordinal,i+1);assert(['completed','unknown','pending'].includes(r.status));assert(Number.isFinite(r.reservedUsd)&&r.reservedUsd>=0);assert(r.actualUsd===null||Number.isFinite(r.actualUsd)&&r.actualUsd>=0);budget.requests.push(r)}
  const persist=async()=>{ledger.admissions=budget.requests;ledger.accountedUsd=budget.accountedUsd;ledger.updatedAt=new Date().toISOString();await atomicReport(file,ledger)};await persist();
  const unchanged=async()=>{for(const[file,digest]of Object.entries(frozen))if(hash(await fs.readFile(file))!==digest)return false;return true};
  let model:any,makeModel:(()=>any)|undefined;
  if(live){assert(process.argv.includes('--live'),'Paid calls require explicit --live');const key=process.env.LLM_API_KEY;assert(key,'No authorized Kie key available');const endpoint=assertKieEvaluationEndpoint(chartAuthorization.endpoint),transport=new GptResponsesModel({baseUrl:endpoint.replace('/responses',''),model:chartAuthorization.model,apiKey:key});
   const guarded={identity:transport.identity,requestBytes:transport.requestBytes.bind(transport),complete:async(...args:Parameters<typeof transport.complete>)=>{assertKieEvaluationEndpoint(endpoint);return transport.complete(...args)}};
   makeModel=()=>createCreativeCampaignModel({transport:guarded,budget,requests:ledger.requests,directory,context:()=>context,sourceUnchanged:unchanged,persist,secrets:[key]}).model;model=makeModel();}
  return{get model(){return model},budget,ledger,persist,setContext(value:any){context=value;if(makeModel)model=makeModel()},async close(){await persist();await handle.close();await fs.unlink(lock)}};
 }catch(error){await handle.close();await fs.unlink(lock);throw error}
}
