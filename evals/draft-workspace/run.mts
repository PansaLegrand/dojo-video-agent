import {z} from 'zod/v3';
import fs from 'node:fs/promises';import path from 'node:path';import assert from 'node:assert/strict';import {pathToFileURL} from 'node:url';import {createHash} from 'node:crypto';import {createRequire} from 'node:module';
import {captureCreativeSource,creativeSourceUnchanged,createOpenSourceCreativeSession} from '../agent/creative-runner';
import {fixturePreviewHost} from '../workflow-reliability/preview-host.mjs';
import {draftFixture} from './fixtures';import {gradeDraftFixture,draftLayout} from './grade';import {syntheticDraftModel} from './synthetic';import {openDraftCampaign} from './campaign';
const option=(name:string,defaultValue:string)=>{const i=process.argv.indexOf(name);return i<0?defaultValue:process.argv[i+1]};
const cohort=option('--cohort','initial');if(!/^[a-z0-9-]{1,60}$/.test(cohort))throw Error('Invalid cohort');
const live=process.argv.includes('--live'),agent=process.cwd(),web=path.resolve('../dojo-video-web'),worker=path.join(web,'dojo-ai-worker');
const root=path.resolve(option('--output',`test-results/owned-draft-preview-2026-11-30/${live?'live':'offline-'+Date.now()}`));await fs.mkdir(root,{recursive:true,mode:0o700});
const sources=await Promise.all([captureCreativeSource(agent,'open-source'),captureCreativeSource(web,'commercial-web'),captureCreativeSource(worker,'commercial-worker')]);
if(live)assert(sources.every(s=>!s.dirty),'Commit tested source before paid dispatch');
const hash=(v:Uint8Array|string)=>createHash('sha256').update(v).digest('hex');
const runtimeFiles=[path.join(web,'packages/video-project-runtime/dist/index.js'),path.join(web,'packages/video-project-runtime/dist/manifest.json'),path.join(web,'test-results/creative-skills/adapter.mjs')];
const runtimeHashes=Object.fromEntries(await Promise.all(runtimeFiles.map(async f=>[f,hash(await fs.readFile(f))])));
const frozen={sources,runtimeHashes,scope:'Two controlled visual-repair tasks in two hosts, distinct host variants. Not a full creative reliability matrix.'},sourceFile=path.join(root,'sources-'+hash(JSON.stringify(frozen)).slice(0,16)+'.json');
try{assert.equal(await fs.readFile(sourceFile,'utf8'),JSON.stringify(frozen,null,2)+'\n','Frozen source changed')}catch(error:any){if(error.code!=='ENOENT')throw error;await fs.writeFile(sourceFile,JSON.stringify(frozen,null,2)+'\n',{flag:'wx',mode:0o600})}
const unchanged=async()=>!live||(await Promise.all(sources.map(creativeSourceUnchanged))).every(Boolean)&&(await Promise.all(Object.entries(runtimeHashes).map(async([f,h])=>hash(await fs.readFile(f))===h))).every(Boolean);
const campaign=await openDraftCampaign(root,[sourceFile],live);
try {
campaign.ledger.cohorts??=[];const previousCohort=campaign.ledger.cohorts.find((c:any)=>c.id===cohort);if(previousCohort)assert.equal(previousCohort.sourceFile,path.basename(sourceFile),'Choose a new cohort after a candidate change; retain the same campaign ledger');else campaign.ledger.cohorts.push({id:cohort,sourceFile:path.basename(sourceFile),expected:4,scope:frozen.scope});await campaign.persist();
const signal=new AbortController();process.once('SIGINT',()=>signal.abort(Error('Cancelled')));process.once('SIGTERM',()=>signal.abort(Error('Cancelled')));
const adapter=await import(pathToFileURL(path.join(web,'test-results/creative-skills/adapter.mjs')).href),workerPolicy=await import(pathToFileURL(path.join(worker,'src/shared/video-agent/shared-tool-policy.ts')).href);
const save=async(file:string,value:unknown)=>fs.writeFile(file,JSON.stringify(value,null,2)+'\n',{flag:'wx',mode:0o600});
 cases:for(const task of ['blocks','title'] as const)for(const host of ['open-source','commercial-web'] as const){
  if(option('--case',task)!==task||option('--host',host)!==host)continue;
  const id=cohort+'-'+task+'-'+host;if(campaign.ledger.trials.some((t:any)=>t.id===id))continue;
  assert(await unchanged(),'Frozen source changed');campaign.setContext({host,scenario:'owned-draft-'+task,repetition:1,turn:1});
  const trial:any={id,cohort,task,host,mode:live?'actual-model':'scripted-offline',status:'running',startedAt:new Date().toISOString(),requestsBefore:campaign.budget.requests.length};campaign.ledger.trials.push(trial);await campaign.persist();
  const directory=path.join(root,id);await fs.mkdir(directory,{recursive:true,mode:0o700});const fixture=draftFixture(task,host);await save(path.join(directory,'fixture.json'),fixture);
  const previews=fixturePreviewHost([],path.join(directory,'previews'),{webRoot:web}),trace:any[]=[];let local:any;
  const actual=live?campaign.model:syntheticDraftModel(fixture);
  const model={identity:actual.identity,complete:async(...args:any[])=>{assert(await unchanged(),'Frozen source changed');const reply=await actual.complete(...args);trace.push({calls:reply.calls,text:reply.text,imageParts:args[0].flatMap((m:any)=>Array.isArray(m.content)?m.content:[]).filter((p:any)=>p.type==='image_url').length});return reply}};
  console.log(JSON.stringify({id,status:'authoring',mode:trial.mode,requests:campaign.budget.requests.length,usedReservedUsd:campaign.budget.accountedUsd}));
  try{
   if(host==='open-source')local=await createOpenSourceCreativeSession({scenario:{id,document:fixture.document},directory:path.join(directory,'store'),model,skillsDirectory:path.join(agent,'skills'),useCurrentLocalCatalog:true,candidateAuthoring:true,browserFactory:store=>previews.local(store),settleTimeoutMs:915000,signal:signal.signal});
   const result=local?await local.run(fixture.instruction,1):await adapter.runCreativeWebTurn({document:fixture.document,instruction:fixture.instruction,model,signal:signal.signal,qualificationPolicy:'workflow-v2',sourceInspection:previews,toolPolicy:(name:string)=>workerPolicy.stagedToolPolicy(name,true,true),onFailure:(v:any)=>save(path.join(directory,'failure-diagnostics.json'),v)});
   await save(path.join(directory,'result.json'),result);assert.equal(result.result.outcome,'edit');assert(result.result.reviewed);
   const captured=previews.records(),grade=gradeDraftFixture(fixture,result.document,trace,captured);await save(path.join(directory,'grade.json'),grade);
   assert(captured.length>=2,'Two actual previews are required');assert.equal(captured.at(-1)!.request.renderHash,await import('../../packages/core/src/lib/video-project/document').then(m=>m.hashVideoProjectDocument(result.document)),'Final project differs from second inspected candidate');
   const sharp=createRequire(path.join(web,'package.json'))('sharp');const last=captured.at(-1)!,pixels=await sharp(Buffer.from(last.receipt.frames[0].dataUrl.split(',')[1],'base64')).raw().toBuffer({resolveWithObject:true});
   const s=draftLayout(result.document).get('target')!.bounds,ratio=pixels.info.width/result.document.format.width;
   const box={left:Math.round(s.x*ratio),top:Math.round(s.y*ratio),width:Math.floor(s.width*ratio),height:Math.floor(s.height*ratio)};let visible=0;
   for(let y=Math.max(0,box.top);y<Math.min(pixels.info.height,box.top+box.height);y++)for(let x=Math.max(0,box.left);x<Math.min(pixels.info.width,box.left+box.width);x++){const i=(y*pixels.info.width+x)*pixels.info.channels,[r,g,b]=pixels.data.subarray(i,i+3);if(task==='blocks'?r>150&&r>g*2&&r>b*2:r>180&&g>180&&b>180)visible++;}
   const initial=await sharp(Buffer.from(captured[0].receipt.frames[0].dataUrl.split(',')[1],'base64')).raw().toBuffer({resolveWithObject:true});
   const originalLayout=draftLayout(fixture.document),originalTarget=originalLayout.get('target')!.bounds,initialRatio=initial.info.width/fixture.document.format.width;let initialWhite=0;for(let y=Math.max(0,Math.round(originalTarget.y*initialRatio));y<Math.min(initial.info.height,Math.floor((originalTarget.y+originalTarget.height)*initialRatio));y++)for(let x=Math.max(0,Math.round(originalTarget.x*initialRatio));x<Math.min(initial.info.width,Math.floor((originalTarget.x+originalTarget.width)*initialRatio));x++){const i=(y*initial.info.width+x)*initial.info.channels;if(initial.data[i]>180&&initial.data[i+1]>180&&initial.data[i+2]>180)initialWhite++;}
   const ax=originalLayout.get('anchor')?.bounds;const sampleX=ax?Math.round((ax.x+20)*initialRatio):0,sampleY=Math.round(110*initialRatio);const offset=(sampleY*initial.info.width+sampleX)*initial.info.channels;const baselineFault=fixture.task==='title'?initialWhite<20:initial.data[offset+1]>initial.data[offset]*1.5;
   const pixelPassed=baselineFault&&visible>(task==='blocks'?box.width*box.height*.8:100);trial.grade={...grade,pixelPassed,visiblePixels:visible};await save(path.join(directory,'pixel-grade.json'),{pixelPassed,baselineFault,initialWhite,visiblePixels:visible,box,coverage:'Actual decoded JPEG from final owned preview'});
   trial.status=grade.passed&&pixelPassed?'passed-controlled-mechanism':'failed-independent-check';
   // Separate actual-model visual judgment of immutable previews; the author never
   // receives this final grader's answer. No claim of continuous/audio acceptance.
   if(live&&trial.status==='passed-controlled-mechanism'){
    campaign.setContext({host,scenario:'owned-draft-'+task+':independent-review',repetition:1,turn:1});assert(await unchanged(),'Frozen source changed');
    const images=[captured[0].receipt.frames[0],last.receipt.frames[0]];
    const reply=await campaign.model.complete([{role:'system',content:'Independently judge the supplied before/after frames against the visual request. Tool ordering and document identity are checked separately; do not invent failures for unobservable protocol details. Return only JSON {passed:boolean,issues:string[],limitations:string[]}. List defects in issues, never positive findings. Two sampled frames cannot prove continuous motion or audio.'},{role:'user',content:[{type:'text',text:fixture.visualIntent},...images.map(f=>({type:'image_url',image_url:{url:f.dataUrl}}))]}],[],signal.signal,{maxOutputTokens:2048});
    let review:any;try{review=z.object({passed:z.boolean(),issues:z.array(z.string().max(2000)).max(20),limitations:z.array(z.string().max(2000)).max(20)}).parse(JSON.parse(reply.text.trim().replace(/^```(?:json)?\s*/,'').replace(/\s*```$/,'')));}catch{review={passed:false,issues:['Malformed independent report'],raw:reply.text}}
    await save(path.join(directory,'independent-review.json'),review);trial.independentReview=review;if(!review.passed||review.issues.length)trial.status='failed-independent-review';
   }
  }catch(error:any){trial.status='failed';trial.error=String(error.message).slice(0,2000)}
  finally{await save(path.join(directory,'trace.json'),trace);await local?.close();await previews.close();trial.requests=campaign.budget.requests.length-trial.requestsBefore;trial.finishedAt=new Date().toISOString();await campaign.persist()}
  console.log(JSON.stringify({id,status:trial.status,error:trial.error,requests:campaign.budget.requests.length,usedReservedUsd:campaign.budget.accountedUsd}));
  if(process.argv.includes('--stop-on-failure')&&trial.status!=='passed-controlled-mechanism')break cases;
 }
 await fs.writeFile(path.join(root,'summary-'+cohort+'.json'),JSON.stringify({mode:live?'actual-model controlled mechanism':'scripted offline mechanism',scope:frozen.scope,providerRequests:campaign.budget.requests.length,usedReservedUsd:campaign.budget.accountedUsd,trials:campaign.ledger.trials.filter((t:any)=>t.cohort===cohort),actualModelQualified:live&&campaign.ledger.trials.filter((t:any)=>t.cohort===cohort).length===4&&campaign.ledger.trials.filter((t:any)=>t.cohort===cohort).every((t:any)=>t.status==='passed-controlled-mechanism')},null,2)+'\n');
}finally{await campaign.close()}
