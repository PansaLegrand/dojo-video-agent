import {it,expect} from 'vitest';import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';
import {openChartCampaign,chartAuthorization,chartJourneyHasUnknown} from '../evals/chart-workflow/campaign';
import {IndependentTrialBudget,authorization} from '../evals/creative-r36/campaign-continuation';
it('keeps the new20/160 authorization separate from closed campaign ledgers',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'dojo-chart-budget-'));try{
  await fs.writeFile(path.join(root,'ledger.json'),JSON.stringify({authorization,admissions:[],requests:[],frozen:{},dryRun:true}));const before=await fs.readFile(path.join(root,'ledger.json'),'utf8');
  await expect(openChartCampaign(root,[],false)).rejects.toThrow(/newly authorized/);expect(await fs.readFile(path.join(root,'ledger.json'),'utf8')).toBe(before);
  await fs.unlink(path.join(root,'ledger.json'));const campaign=await openChartCampaign(root,[],false);expect(campaign.budget.maximumUsd).toBe(20);expect(campaign.budget.maximumRequests).toBe(160);await campaign.close();
  expect(JSON.parse(await fs.readFile(path.join(root,'ledger.json'),'utf8')).authorization).toEqual(chartAuthorization);
 }finally{await fs.rm(root,{recursive:true,force:true})}
});
it('retains unknown reservations and refuses their retry; both total caps stop dispatch',()=>{
 const context={host:'local',scenario:'chart',repetition:1},records=[{...context,ordinal:1}],budget=new IndependentTrialBudget(records,()=>context,chartAuthorization);budget.requests.push({ordinal:1,status:'unknown',reservedUsd:2,actualUsd:null});expect(budget.accountedUsd).toBe(2);expect(()=>budget.admit(1,1)).toThrow(/unknown result/);
 const limited=new IndependentTrialBudget([],()=>({host:'web'}),chartAuthorization);limited.requests.push({ordinal:1,status:'completed',reservedUsd:20,actualUsd:20});expect(()=>limited.admit(1,1)).toThrow(/budget exhausted/);limited.requests.length=0;for(let i=1;i<=160;i++)limited.requests.push({ordinal:i,status:'completed',reservedUsd:0,actualUsd:0});expect(()=>limited.admit(1,1)).toThrow(/budget exhausted/);
});
it('retains admissions across explicitly frozen candidate cohorts and rejects changed old records',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'dojo-chart-cohorts-'));try{
  const first=path.join(root,'first.json'),next=path.join(root,'next.json');await fs.writeFile(first,'one');await fs.writeFile(next,'two');
  const a=await openChartCampaign(root,[first],false);a.budget.requests.push({ordinal:1,status:'unknown',reservedUsd:1,actualUsd:null});a.ledger.requests.push({ordinal:1,host:'local',scenario:'chart',repetition:1,phase:'unknown'});await a.close();
  const b=await openChartCampaign(root,[next],false);expect(b.budget.accountedUsd).toBe(1);expect(b.budget.requests).toHaveLength(1);expect(Object.keys(b.ledger.frozen)).toEqual([first,next]);expect(b.ledger.freezeHistory[0].beforeRequest).toBe(2);await b.close();
  await fs.writeFile(first,'changed');await expect(openChartCampaign(root,[next],false)).rejects.toThrow(/Prior frozen/);
 }finally{await fs.rm(root,{recursive:true,force:true})}
});

it('blocks an entire host/variant journey after an unknown author or reviewer reply',()=>{
 for(const scenario of ['natural-chart','natural-chart:independent-review']){
  const records=[{phase:'unknown',scenario,host:'local',repetition:1,turn:1}];
  expect(chartJourneyHasUnknown(records,'local',1)).toBe(true);
  expect(chartJourneyHasUnknown(records,'local',2)).toBe(false);
  expect(chartJourneyHasUnknown(records,'web',1)).toBe(false);
 }
});
