import {it,expect} from 'vitest';import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';
import {openSpeechCampaign,speechAuthorization,speechJourneyHasUnknown} from '../evals/speech-workflow/campaign';
import {IndependentTrialBudget,authorization} from '../evals/creative-r36/campaign-continuation';
it('keeps the new30/240 authorization separate from closed campaign ledgers',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'dojo-speech-budget-'));try{
  await fs.writeFile(path.join(root,'ledger.json'),JSON.stringify({authorization,admissions:[],requests:[],frozen:{},dryRun:true}));const before=await fs.readFile(path.join(root,'ledger.json'),'utf8');
  await expect(openSpeechCampaign(root,[],false)).rejects.toThrow(/newly authorized/);expect(await fs.readFile(path.join(root,'ledger.json'),'utf8')).toBe(before);
  await fs.unlink(path.join(root,'ledger.json'));const campaign=await openSpeechCampaign(root,[],false);expect(campaign.budget.maximumUsd).toBe(30);expect(campaign.budget.maximumRequests).toBe(240);await campaign.close();
  expect(JSON.parse(await fs.readFile(path.join(root,'ledger.json'),'utf8')).authorization).toEqual(speechAuthorization);
 }finally{await fs.rm(root,{recursive:true,force:true})}
});
it('retains unknown reservations and refuses their retry; both total caps stop dispatch',()=>{
 const context={host:'local',scenario:'speech',repetition:1},records=[{...context,ordinal:1}],budget=new IndependentTrialBudget(records,()=>context,speechAuthorization);budget.requests.push({ordinal:1,status:'unknown',reservedUsd:2,actualUsd:null});expect(budget.accountedUsd).toBe(2);expect(()=>budget.admit(1,1)).toThrow(/unknown result/);
 const limited=new IndependentTrialBudget([],()=>({host:'web'}),speechAuthorization);limited.requests.push({ordinal:1,status:'completed',reservedUsd:30,actualUsd:30});expect(()=>limited.admit(1,1)).toThrow(/budget exhausted/);limited.requests.length=0;for(let i=1;i<=240;i++)limited.requests.push({ordinal:i,status:'completed',reservedUsd:0,actualUsd:0});expect(()=>limited.admit(1,1)).toThrow(/budget exhausted/);
});
it('retains admissions across explicitly frozen candidate cohorts and rejects changed old records',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'dojo-speech-cohorts-'));try{
  const first=path.join(root,'first.json'),next=path.join(root,'next.json');await fs.writeFile(first,'one');await fs.writeFile(next,'two');
  const a=await openSpeechCampaign(root,[first],false);a.budget.requests.push({ordinal:1,status:'unknown',reservedUsd:1,actualUsd:null});a.ledger.requests.push({ordinal:1,host:'local',scenario:'speech',repetition:1,phase:'unknown'});await a.close();
  const b=await openSpeechCampaign(root,[next],false);expect(b.budget.accountedUsd).toBe(1);expect(b.budget.requests).toHaveLength(1);expect(Object.keys(b.ledger.frozen)).toEqual([first,next]);expect(b.ledger.freezeHistory[0].beforeRequest).toBe(2);await b.close();
  await fs.writeFile(first,'changed');await expect(openSpeechCampaign(root,[next],false)).rejects.toThrow(/Prior frozen/);
 }finally{await fs.rm(root,{recursive:true,force:true})}
});

it('blocks an entire host/variant journey after an unknown author or reviewer reply',()=>{
 for(const scenario of ['natural-speech','natural-speech:independent-review']){
  const records=[{phase:'unknown',scenario,host:'local',repetition:1,turn:1}];
  expect(speechJourneyHasUnknown(records,'local',1)).toBe(true);
  expect(speechJourneyHasUnknown(records,'local',2)).toBe(false);
  expect(speechJourneyHasUnknown(records,'web',1)).toBe(false);
 }
});

it('pins the new qualification to Kie and rejects Vercel Gateway destinations',async()=>{
 const {assertKieEvaluationEndpoint}=await import('../evals/agent/reliability');
 expect(assertKieEvaluationEndpoint(speechAuthorization.endpoint)).toContain('api.kie.ai');
 for(const endpoint of ['https://ai-gateway.vercel.sh/v1/responses','https://api.openai.com/v1/responses','https://api.kie.ai.attacker.invalid/codex/v1/responses'])expect(()=>assertKieEvaluationEndpoint(endpoint)).toThrow();
});
