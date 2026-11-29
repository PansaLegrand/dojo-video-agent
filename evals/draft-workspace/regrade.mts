import {draftFixture} from './fixtures';
/** Saved-output regrading. Never regenerates a candidate, edits a saved trial,
 * or overwrites an old grade. --live sends exactly one independent visual review
 * after all original evidence has been revalidated under the new grader. */
import {fileURLToPath} from 'node:url';import fs from 'node:fs/promises';import path from 'node:path';import assert from 'node:assert/strict';import {createHash} from 'node:crypto';import {createRequire} from 'node:module';import {execFileSync,spawnSync} from 'node:child_process';import {z} from 'zod/v3';
import {gradeDraftFixture,draftLayout} from './grade';import {openDraftCampaign} from './campaign';
import {validateProjectPreviewReceipt} from '../../packages/core/src/lib/video-project/browser-output-requests';
import {browserHostValueHash} from '../../packages/core/src/lib/video-project/browser-host-requests';
import {hashVideoProjectDocument} from '../../packages/core/src/lib/video-project/document';
import {completionCanonical} from '../../packages/agent-kit/src/index';
const option=(name:string,fallback='')=>{const i=process.argv.indexOf(name);return i<0?fallback:process.argv[i+1]};
const root=path.resolve(option('--output')),id=option('--trial');assert(process.argv.includes('--output')&&/^[a-z0-9-]{1,160}$/.test(id),'Use --output CAMPAIGN --trial CASE_ID [--live]');
const live=process.argv.includes('--live'),directory=path.join(root,id),hash=(v:Uint8Array|string)=>createHash('sha256').update(v).digest('hex'),originalHashes:Record<string,string>={};
async function read(file:string){const bytes=await fs.readFile(file);originalHashes[path.relative(root,file)]=hash(bytes);return JSON.parse(bytes.toString('utf8'))}
const ledger=await read(path.join(root,'ledger.json')),trial=ledger.trials.find((t:any)=>t.id===id);assert(trial&&trial.status!=='running','Choose a terminal saved trial');if(live)assert(!ledger.admissions.some((a:any)=>a.status==='pending'),'Settle pending calls before paid saved-output review');
const ledgerSnapshotSha256=originalHashes['ledger.json'];delete originalHashes['ledger.json'];
const fixture=await read(path.join(directory,'fixture.json')),result=await read(path.join(directory,'result.json')),trace=await read(path.join(directory,'trace.json')),oldGrade=await read(path.join(directory,'grade.json')),oldPixels=await read(path.join(directory,'pixel-grade.json'));
assert.deepEqual(fixture,draftFixture(trial.task,trial.host),'Saved task differs from the unchanged controlled fixture contract');
assert.equal(result.result.outcome,'edit');assert.equal(result.result.reviewed,true);
assert.equal(trace.length,trial.requests,'Saved trace differs from original paid request count');
for(let i=0;i<trace.length;i++){
 const ordinal=trial.requestsBefore+i+1,record=ledger.requests.find((r:any)=>r.ordinal===ordinal);assert(record&&record.phase==='completed','Original model outcome is not known');
 const request=await read(path.join(root,record.requestFile)),reply=await read(path.join(root,record.responseFile));
 if(i===0){const supplied=request.messages.filter((m:any)=>m.role==='user'&&typeof m.content==='string').map((m:any)=>{try{return JSON.parse(m.content)}catch{return{}}}).find((m:any)=>typeof m.instruction==='string');assert(supplied,'Original paid task instruction is missing');assert.equal(supplied.instruction,fixture.instruction,'Saved task differs from original model instruction');assert.equal(supplied.snapshotHash,await hashVideoProjectDocument(fixture.document));}
 assert.equal(request.context.host,trial.host);assert.equal(request.context.scenario,'owned-draft-'+trial.task);
 assert.deepEqual(trace[i].calls,reply.calls,'Saved trace calls differ from paid response');assert.equal(trace[i].text,reply.text);
 const imageParts=request.messages.flatMap((m:any)=>Array.isArray(m.content)?m.content:[]).filter((p:any)=>p.type==='image_url').length;
 assert.equal(trace[i].imageParts,imageParts,'Saved trace image coverage differs from recorded model input');
}
const expected=oldGrade.checks.find((c:any)=>c.id==='two-distinct-owned-previews')?.detail;assert(Array.isArray(expected)&&expected.length>=2,'Original preview identities are unavailable');
const previewDirectory=path.join(directory,'previews'),byReceipt=new Map<string,any>();
for(const name of await fs.readdir(previewDirectory)){
 const file=path.join(previewDirectory,name,'receipt.json');let record:any;try{record=await read(file)}catch(error:any){if(error.code==='ENOENT'||error.code==='ENOTDIR')continue;throw error}
 const receipt=validateProjectPreviewReceipt(record.request,record.grant,record.receipt);
 assert.equal(browserHostValueHash(receipt),record.ref.receiptHash,'Owned receipt hash changed');assert.equal(record.request.scopeHash,name,'Preview directory no longer matches its scope');
 assert.equal(receipt.snapshot.documentHash,await hashVideoProjectDocument(fixture.document),'Preview original snapshot changed');
 assert.equal(record.ref.requestRef.id,record.request.id);assert.equal(record.ref.requestRef.hash,'sha256:'+browserHostValueHash(record.request));
 for(const [index,frame]of receipt.frames.entries()){
  const bytes=await fs.readFile(path.join(previewDirectory,name,`frame-${index}.jpg`));originalHashes[path.relative(root,path.join(previewDirectory,name,`frame-${index}.jpg`))]=hash(bytes);
  assert.equal(hash(bytes),frame.sha256,'Saved JPEG changed');assert.equal(bytes.length,frame.byteLength);assert.equal(bytes.toString('base64'),frame.dataUrl.split(',')[1]);
 }
 assert(!byReceipt.has(record.ref.receiptHash),'Duplicate receipt identity');byReceipt.set(record.ref.receiptHash,record);
}
assert.equal(byReceipt.size,expected.length,'Saved preview coverage differs from original grade');
const previews=expected.map((e:any)=>{const p=byReceipt.get(e.receiptHash);assert(p,'Original preview receipt is missing');assert.equal(p.request.renderHash,e.renderHash);assert.deepEqual(p.receipt.frames.map((f:any)=>f.frame),e.frames);return p});
const calls=trace.flatMap((t:any)=>t.calls??[]),reviewCalls=calls.filter((c:any)=>c.name==='review_edit').map((c:any)=>JSON.parse(c.arguments)),final=JSON.parse(calls.filter((c:any)=>c.name==='propose_edit').at(-1).arguments);
assert(reviewCalls.some((a:any)=>a.previewRepair?.requestId===previews[0].request.id&&a.previewRepair?.receiptHash===previews[0].ref.receiptHash),'Paid repair does not bind the first owned preview');
assert.equal(final.previewReport.requestId,previews.at(-1).request.id);assert.equal(final.previewReport.receiptHash,previews.at(-1).ref.receiptHash);
assert.equal(await hashVideoProjectDocument(result.document),previews.at(-1).request.renderHash,'Final document differs from inspected candidate');
const grade=gradeDraftFixture(fixture,result.document,trace,previews);
// Recompute the unchanged visual criteria from original JPEG bytes.
const sharp=createRequire(path.resolve('../dojo-video-web/package.json'))('sharp'),decode=async(p:any)=>sharp(Buffer.from(p.receipt.frames[0].dataUrl.split(',')[1],'base64')).raw().toBuffer({resolveWithObject:true});
const after=await decode(previews.at(-1)),before=await decode(previews[0]),box=draftLayout(result.document).get('target')!.bounds,original=draftLayout(fixture.document),ratio=after.info.width/result.document.format.width,initialRatio=before.info.width/fixture.document.format.width;
let visible=0;for(let y=Math.max(0,Math.round(box.y*ratio));y<Math.min(after.info.height,Math.round(box.y*ratio)+Math.floor(box.height*ratio));y++)for(let x=Math.max(0,Math.round(box.x*ratio));x<Math.min(after.info.width,Math.round(box.x*ratio)+Math.floor(box.width*ratio));x++){const i=(y*after.info.width+x)*after.info.channels,[r,g,b]=after.data.subarray(i,i+3);if(fixture.task==='blocks'?r>150&&r>g*2&&r>b*2:r>180&&g>180&&b>180)visible++}
const target=original.get('target')!.bounds;let initialWhite=0;for(let y=Math.max(0,Math.round(target.y*initialRatio));y<Math.min(before.info.height,Math.floor((target.y+target.height)*initialRatio));y++)for(let x=Math.max(0,Math.round(target.x*initialRatio));x<Math.min(before.info.width,Math.floor((target.x+target.width)*initialRatio));x++){const i=(y*before.info.width+x)*before.info.channels;if(before.data[i]>180&&before.data[i+1]>180&&before.data[i+2]>180)initialWhite++}
const anchor=original.get('anchor')?.bounds,offset=(Math.round(110*initialRatio)*before.info.width+(anchor?Math.round((anchor.x+20)*initialRatio):0))*before.info.channels;
const baselineFault=fixture.task==='title'?initialWhite<20:before.data[offset+1]>before.data[offset]*1.5;
const pixelPassed=baselineFault&&visible>(fixture.task==='blocks'?Math.floor(box.width*ratio)*Math.floor(box.height*ratio)*.8:100);
assert.equal(pixelPassed,oldPixels.pixelPassed,'Unchanged pixel criterion differs from original report');assert.equal(visible,oldPixels.visiblePixels,'Decoded saved-pixel count changed');
const rationale='The original ordering check selected the first patch, incorrectly rejecting legitimate pre-preview draft editing. The revised check requires a later pixel-informed repair, inspection and review, second preview, then finalization. Original baseline-fault, preservation, geometry, receipt and pixel criteria remain enforced. No candidate was regenerated. Final visual review receives visualIntent only; unobservable tool/audio steps are limitations, independently checked elsewhere.';
const report={version:grade.version,trialId:id,ledgerSnapshotSha256,utilitySha256:hash(await fs.readFile(fileURLToPath(import.meta.url))),utilityCommitted:spawnSync('git',['ls-files','--error-unmatch','--',fileURLToPath(import.meta.url)],{stdio:'ignore'}).status===0&&spawnSync('git',['diff','--quiet','HEAD','--',fileURLToPath(import.meta.url)],{stdio:'ignore'}).status===0,graderSourceCommit:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),graderFileSha256:hash(await fs.readFile('evals/draft-workspace/grade.ts')),rationale,originalStatus:trial.status,originalGradeVersion:oldGrade.version,originalHashes,finalDocumentHash:await hashVideoProjectDocument(result.document),previewRefs:previews.map(p=>({requestId:p.request.id,receiptHash:p.ref.receiptHash,renderHash:p.request.renderHash})),grade,pixelGrade:{pixelPassed,baselineFault,visiblePixels:visible,initialWhite},passedStructuralAndPixels:grade.passed&&pixelPassed,independentVisualReview:'required',providerRequests:0};
const regrades=path.join(directory,'regrades');await fs.mkdir(regrades,{recursive:true,mode:0o700});const reportFile=path.join(regrades,grade.version+'.json');
try{await fs.writeFile(reportFile,JSON.stringify(report,null,2)+'\n',{flag:'wx',mode:0o600})}catch(error:any){if(error.code!=='EEXIST')throw error;const saved=JSON.parse(await fs.readFile(reportFile,'utf8'));assert.equal(saved.graderFileSha256,report.graderFileSha256);assert.deepEqual(saved.finalDocumentHash,report.finalDocumentHash);assert.deepEqual(saved.previewRefs,report.previewRefs);assert.equal(saved.passedStructuralAndPixels,report.passedStructuralAndPixels)}
console.log(JSON.stringify({report:reportFile,passedStructuralAndPixels:report.passedStructuralAndPixels,providerRequests:0,originalStatusRetained:trial.status}));
if(live){
 assert(report.passedStructuralAndPixels,'Fix deterministic failures before paid visual review');const visualFile=path.join(regrades,grade.version+'-visual.json');
 try{await fs.access(visualFile);throw Error('A visual regrade already exists; do not repeat paid work')}catch(error:any){if(error.code!=='ENOENT')throw error}
 const sourceFile=path.join(regrades,grade.version+'-review-source.json'),sourceRecord={utilitySha256:report.utilitySha256,utilityCommitted:report.utilityCommitted,regradeSha256:hash(await fs.readFile(reportFile)),graderSourceCommit:report.graderSourceCommit,graderFileSha256:report.graderFileSha256,originalHashes:report.originalHashes,scope:'One independent review of existing immutable output; no authoring or regeneration'};
 try{await fs.writeFile(sourceFile,JSON.stringify(sourceRecord,null,2)+'\n',{flag:'wx',mode:0o600})}catch(error:any){if(error.code!=='EEXIST')throw error}
 const campaign=await openDraftCampaign(root,[sourceFile],true);
 try{
  campaign.setContext({host:trial.host,scenario:'owned-draft-'+trial.task+':independent-review',repetition:1,turn:1});const first=campaign.budget.requests.length;
  const reply=await campaign.model.complete([{role:'system',content:'Independently judge the supplied before/after frames against the visual request. Tool ordering and document identity are checked separately; do not invent failures for unobservable protocol details. Return only JSON {passed:boolean,issues:string[],limitations:string[]}. List defects in issues, never positive findings. Two sampled frames cannot prove continuous motion or audio.'},{role:'user',content:[{type:'text',text:fixture.visualIntent},...([previews[0],previews.at(-1)]).map(p=>({type:'image_url',image_url:{url:p.receipt.frames[0].dataUrl}}))]}],[],AbortSignal.timeout(180000),{maxOutputTokens:2048});
  let visual:any;try{visual=z.object({passed:z.boolean(),issues:z.array(z.string().max(2000)).max(20),limitations:z.array(z.string().max(2000)).max(20)}).parse(JSON.parse(reply.text.trim().replace(/^```(?:json)?\s*/,'').replace(/\s*```$/,'')))}catch{visual={passed:false,issues:['Malformed independent report'],raw:reply.text}}
  const assessed={version:grade.version,trialId:id,reviewSourceFile:path.relative(root,sourceFile),reviewSourceSha256:hash(await fs.readFile(sourceFile)),regradeFile:path.relative(root,reportFile),regradeSha256:hash(await fs.readFile(reportFile)),...visual,qualified:visual.passed===true&&visual.issues.length===0,providerRequests:campaign.budget.requests.length-first,assessment:'Independent sampled visual review of the original paid output; not human preference or continuous audiovisual acceptance'};
  await fs.writeFile(visualFile,JSON.stringify(assessed,null,2)+'\n',{flag:'wx',mode:0o600});campaign.ledger.regrades??=[];campaign.ledger.regrades.push({trialId:id,version:grade.version,file:path.relative(root,visualFile),sha256:hash(await fs.readFile(visualFile)),qualified:assessed.qualified});await campaign.persist();console.log(JSON.stringify({visualReview:visualFile,qualified:assessed.qualified,providerRequests:assessed.providerRequests}));
 }finally{await campaign.close()}
}
