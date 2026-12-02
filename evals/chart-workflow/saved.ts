/** Read-only validation and append-only regrading of original chart outputs. */
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {chartFixture} from './fixtures';
import {gradeChartTurn,gradeChartTurnV2} from './grade';
import {validateProjectPreviewReceipt} from '../../packages/core/src/lib/video-project/browser-output-requests';
import {browserHostValueHash} from '../../packages/core/src/lib/video-project/browser-host-requests';
import {hashVideoProjectDocument} from '../../packages/core/src/lib/video-project/document';
import {executeVideoProjectCommands} from '../../packages/core/src/lib/video-project/commands';
import {manualColor} from './fixtures';
import {compileVideoProjectDocument} from '../../packages/core/src/lib/video-project/compilation';
export const fileHash=(bytes:Uint8Array|string)=>createHash('sha256').update(bytes).digest('hex');
export async function treeHashes(directory:string):Promise<Record<string,string>> {
 const hashes:Record<string,string>={};
 async function walk(relative:string){for(const entry of await fs.readdir(path.join(directory,relative),{withFileTypes:true})){const name=path.join(relative,entry.name);assert(!entry.isSymbolicLink(),'Saved evidence cannot contain symlinks');if(entry.isDirectory())await walk(name);else if(entry.isFile())hashes[name]=fileHash(await fs.readFile(path.join(directory,name)));else throw Error('Unsupported evidence file')}}
 await walk('');return Object.fromEntries(Object.entries(hashes).sort(([a],[b])=>a.localeCompare(b)));
}
export async function cloneSavedTrial(source:string,destination:string){
 try{await fs.lstat(destination);throw Error('Continuation destination must not exist')}catch(error:any){if(error.code!=='ENOENT')throw error}
 const hashes=await treeHashes(source);await fs.cp(source,destination,{recursive:true,errorOnExist:true,force:false});
 assert.deepEqual(await treeHashes(source),hashes,'Original evidence changed while cloning');assert.deepEqual(await treeHashes(destination),hashes,'Copied evidence differs');return hashes;
}
export async function readSavedChartTurn(root:string,id:string,turn:number){
 assert(/^[a-z0-9-]{1,160}$/.test(id)&&[1,2].includes(turn),'Invalid saved case');
 const originalHashes:Record<string,string>={};
 async function read(relative:string){const bytes=await fs.readFile(path.join(root,relative));originalHashes[relative]=fileHash(bytes);return JSON.parse(bytes.toString('utf8'))}
 async function bind(relative:string){const bytes=await fs.readFile(path.join(root,relative));originalHashes[relative]=fileHash(bytes);return bytes}
 const ledger=JSON.parse(await fs.readFile(path.join(root,'ledger.json'),'utf8')),trial=ledger.trials.find((t:any)=>t.id===id);assert(trial&&trial.status!=='running','Choose a terminal saved trial');
 const entry=trial.turns.find((t:any)=>t.turn===turn);assert(entry&&entry.status!=='running','Choose a terminal saved turn');
 const fixture=await read(`${id}/fixture.json`);assert.deepEqual(fixture,chartFixture(trial.variant),'Original prompt/fixture changed');
 const prefix=`${id}/turn-${turn}`,result=await read(`${prefix}/result.json`),before=await read(`${prefix}/before.json`),document=await read(`${prefix}/document.json`),scene=await read(`${prefix}/scene.json`),oldGrade=await read(`${prefix}/grade.json`),trace=await read(`${prefix}/trace.json`),previews=await read(`${prefix}/preview-evidence.json`);
 assert.equal(result.result.outcome,'edit');assert.equal(result.result.reviewed,true);assert.deepEqual(entry.grade,oldGrade,'Original ledger grade changed');assert.deepEqual(result.document,document);assert.deepEqual(result.scene,scene);assert.deepEqual(JSON.parse(JSON.stringify(compileVideoProjectDocument(document,Object.fromEntries(Object.values(document.assets as Record<string,any>).filter(asset=>asset.source!=="static").map(asset=>[asset.id,`asset:${asset.id}`]))).scene)),scene,'Saved scene does not compile from the original document');
 let manual:any;
 if(turn===1)assert.deepEqual(before,fixture.document);else{const edited=await read(`${id}/manual-edit.json`);assert.deepEqual(before,edited.document);manual=edited.manual;const prior=await read(`${id}/turn-1/document.json`);assert.deepEqual(edited.commands,[{type:'set',target:{kind:'node',...manual},path:['text'],value:'Week one'},{type:'set',target:{kind:'node',...manual},path:['style','color'],value:manualColor}]);assert.deepEqual(executeVideoProjectCommands(prior,edited.commands).document,before,'Manual commands do not reproduce follow-up input');}
 const records=ledger.requests.filter((r:any)=>r.ordinal>entry.requestsBefore&&r.ordinal<=entry.requestsBefore+entry.requests);
 assert.equal(records.length,entry.requests,'Saved request accounting incomplete');assert(records.every((r:any)=>r.phase==='completed'),'Original outcome unknown');
 const authors=records.filter((r:any)=>r.scenario==='natural-chart');assert.equal(authors.length,trace.length,'Trace differs from paid authoring count');
 for(const [index,record]of authors.entries()){
  assert.equal(record.host,trial.host);assert.equal(record.repetition,trial.variant);assert.equal(record.turn,turn);
  const request=await read(record.requestFile),reply=await read(record.responseFile);assert.deepEqual(request.context,{host:trial.host,scenario:'natural-chart',repetition:trial.variant,turn});assert.deepEqual(trace[index].calls,reply.calls);assert.equal(trace[index].text,reply.text);
  const imageCount=request.messages.flatMap((m:any)=>Array.isArray(m.content)?m.content:[]).filter((p:any)=>p.type==='image_url').length;assert.equal(trace[index].imageParts,imageCount);
  if(index===0)assert(request.messages.some((m:any)=>typeof m.content==='string'&&m.content.includes(fixture.prompts[turn-1])),'Original model instruction missing');
 }
 assert(previews.length>0,'No original owned preview');
 for(const saved of previews){
  const record=await read(`${id}/previews/${saved.request.scopeHash}/receipt.json`);assert.deepEqual({request:record.request,ref:record.ref,receipt:record.receipt},saved);
  const receipt=validateProjectPreviewReceipt(record.request,record.grant,record.receipt);assert.equal(browserHostValueHash(receipt),record.ref.receiptHash);assert.equal(receipt.snapshot.documentHash,await hashVideoProjectDocument(before));assert.equal(record.ref.requestRef.id,record.request.id);assert.equal(record.ref.requestRef.hash,'sha256:'+browserHostValueHash(record.request));
  for(const[index,frame]of receipt.frames.entries()){const bytes=await bind(`${id}/previews/${saved.request.scopeHash}/frame-${index}.jpg`);assert.equal(fileHash(bytes),frame.sha256);assert.equal(bytes.length,frame.byteLength);assert.equal(bytes.toString('base64'),frame.dataUrl.split(',')[1]);}
 }
 const finalHash=await hashVideoProjectDocument(document),matches=previews.at(-1).request.renderHash===finalHash;
 function finalGate(grade:ReturnType<typeof gradeChartTurn>){grade.checks.push({id:'preview-hash-matches-final',passed:matches,detail:'Final document equals the last owned inspected candidate'});grade.passed&&=matches;return grade}
 const input={brief:fixture.brief,turn,before,after:document,manual,previews,trace};assert.deepEqual(JSON.parse(JSON.stringify(finalGate(gradeChartTurn(input)))),oldGrade,'Original v1 grade is no longer reproducible');
 const grade=finalGate(gradeChartTurnV2(input));assert.deepEqual(JSON.parse(JSON.stringify(grade.checks.filter(c=>!['title-and-units','complete-chart-settled-reading-hold'].includes(c.id)))),oldGrade.checks.filter((c:any)=>c.id!=='title-and-units'),'v2 changed an original non-unit criterion');
 const report=await read(`${prefix}/render/report.json`),mp4=await bind(`${prefix}/render/output.mp4`);assert.deepEqual(entry.export,report,'Original ledger export changed');assert.equal(report.fileSha256,fileHash(mp4));assert.equal(report.documentFileSha256,originalHashes[`${prefix}/document.json`]);assert.equal(report.sceneFileSha256,originalHashes[`${prefix}/scene.json`]);assert.equal(report.passed,true);assert.equal(report.normalSpeedPlayback,true);assert.equal(report.rendered.frames,240);assert.equal(report.rendered.sceneWidth,960);assert.equal(report.rendered.sceneHeight,540);
 // Re-decode the original encoded file; never render/regenerate a new candidate.
 execFileSync('ffmpeg',['-v','error','-i',path.join(root,prefix,'render/output.mp4'),'-f','null','-'],{stdio:['ignore','pipe','pipe'],timeout:120000});
 const frames=[`${prefix}/render/contact.png`,`${prefix}/render/ending.png`,...(turn===2?[`${id}/turn-1/render/ending.png`]:[])];const imageHashes=await Promise.all(frames.map(async f=>fileHash(await bind(f))));
 let independentReview:any;
 if(entry.independentReview){independentReview=await read(`${prefix}/independent-review.json`);assert.deepEqual(independentReview,entry.independentReview);assert.deepEqual(independentReview.imageHashes,imageHashes);assert.equal(independentReview.mp4Sha256,report.fileSha256);
  const reviewers=records.filter((r:any)=>r.scenario==='natural-chart:independent-review');assert.equal(reviewers.length,1);const request=await read(reviewers[0].requestFile),reply=await read(reviewers[0].responseFile);assert.equal(request.context.turn,turn);assert.equal(request.context.host,trial.host);assert.equal(request.context.repetition,trial.variant);const body=JSON.parse(reply.text.trim().replace(/^```(?:json)?\s*/,'').replace(/\s*```$/,''));assert.deepEqual({passed:independentReview.passed,issues:independentReview.issues,limitations:independentReview.limitations},body);
 }
 return{trial,entry,fixture,result,before,document,oldGrade,grade,report,independentReview,originalHashes,finalHash,trace,previews};
}
/** Retain an existing immutable assessment across evaluator-utility fixes.
 * Compare its JSON representation, and verify historical utility provenance
 * against the recorded committed source instead of relabelling its origin. */
export async function retainChartRegrade(file:string,report:Record<string,any>,sourceRoot=process.cwd()){
 try{await fs.writeFile(file,JSON.stringify(report,null,2)+'\n',{flag:'wx',mode:0o600})}
 catch(error:any){
  if(error.code!=='EEXIST')throw error;
  const old=JSON.parse(await fs.readFile(file,'utf8'));
  assert(/^[a-f0-9]{40}$/.test(old.graderSourceCommit),'Existing regrade lacks a committed source identity');
  const utility=execFileSync('git',['-C',sourceRoot,'show',`${old.graderSourceCommit}:evals/chart-workflow/saved.ts`]);
  assert.equal(old.utilitySha256,fileHash(utility),'Existing regrade utility does not match its recorded committed source');
  const {utilitySha256:_oldUtility,graderSourceCommit:_oldCommit,...oldAssessment}=old;
  const {utilitySha256:_newUtility,graderSourceCommit:_newCommit,...newAssessment}=report;
  assert.deepEqual(oldAssessment,JSON.parse(JSON.stringify(newAssessment)),'Existing immutable regrade differs from the current assessment');
 }
}
export async function writeSavedChartRegrade(root:string,id:string,turn:number){
 assert.equal(execFileSync('git',['status','--porcelain'],{encoding:'utf8'}).trim(),'','Commit the final evaluator before writing immutable regrades');
 const saved=await readSavedChartTurn(root,id,turn),graderFile='evals/chart-workflow/grade.ts',utilityFile='evals/chart-workflow/saved.ts';
 const report={version:'natural-chart-v2',trialId:id,turn,originalStatus:saved.entry.status,originalVersion:saved.oldGrade.version,originalHashes:saved.originalHashes,finalDocumentHash:saved.finalHash,graderSourceCommit:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),graderSha256:fileHash(await fs.readFile(graderFile)),utilitySha256:fileHash(await fs.readFile(utilityFile)),settledAuditSha256:fileHash(await fs.readFile('evals/chart-workflow/settled-reading.ts')),rationale:'Accept whole-word singular thousand and plural thousands, as both ordinary prompts permit. The original title-and-units check changes; a stronger complete-chart-settled-reading-hold check audits every frame of the final two seconds, including line clips/paint/text. Original v1 reports and all other original checks, candidates, encoded outputs and visual reviewer criteria remain unchanged.',grade:saved.grade,export:{passed:true,originalMp4Sha256:saved.report.fileSha256,redecoded:true},independentVisualReview:saved.independentReview??'pending',qualified:saved.grade.passed&&saved.independentReview?.passed===true&&saved.independentReview.issues.length===0,providerRequests:0,limitations:'Recorded authoring trace binds image SHAs to validated owned JPEGs; provider request archives redact image bytes. Sampled independent review does not prove every animation frame.'};
 const file=path.join(root,id,'regrades',`natural-chart-v2-turn-${turn}.json`);await fs.mkdir(path.dirname(file),{recursive:true,mode:0o700});
 await retainChartRegrade(file,report);
 return{...saved,regradeFile:file,regradeHash:fileHash(await fs.readFile(file))};
}
