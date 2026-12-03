/** Offline transport replay of the retained 205-request failure. No model dispatch,
 * authoring recovery, store writes, or modifications to original artifacts. */
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {boundCreativeRequest} from '../../packages/agent/src/request-budget';
import {createVideoToolset} from '../../packages/agent/src/tools';
import {speechHash} from './fixtures';
import {treeHashes} from '../chart-workflow/saved';

const option=(name:string,fallback:string)=>{const i=process.argv.indexOf(name);return i<0?fallback:process.argv[i+1]};
const campaign=path.resolve(option('--campaign','test-results/speech-workflow-r39-2026-12-03/live'));
const trial='fit-v4-news-aside-commercial-web';
const directory=path.join(campaign,trial);
const output=path.resolve(option('--output',`test-results/speech-workflow-r39-2026-12-03/bounded-authoring-replay-${Date.now()}`));
const compactionOnly=process.argv.includes('--compaction-only');
assert(output!==campaign&&!output.startsWith(campaign+path.sep),'Write offline evidence outside the paid campaign');
await fs.mkdir(output,{recursive:true});
const originalTree=await treeHashes(directory);
const ledgerBytes=await fs.readFile(path.join(campaign,'ledger.json'));
const diagnosticsBytes=await fs.readFile(path.join(directory,'turn-1/failure-diagnostics.json'));
const diagnostics=JSON.parse(diagnosticsBytes.toString());
const original=diagnostics.checkpoints['stage:assemble'].messages;
const paid=JSON.parse(await fs.readFile(path.join(campaign,'requests/0205.request.json'),'utf8'));
const tools=paid.tools;
const size=(messages:any[])=>Buffer.byteLength(JSON.stringify({messages,tools}));
const messageHash=(message:any)=>speechHash(JSON.stringify(message));
const stateHash=speechHash(JSON.stringify({request:diagnostics.request,binding:diagnostics.binding,plan:diagnostics.plan,artifacts:diagnostics.artifacts,checkpoints:diagnostics.checkpoints}));
assert.equal(original.at(-2).tool_calls[0].function.name,'inspect_graphics_schema');
assert.deepEqual(JSON.parse(original.at(-2).tool_calls[0].function.arguments),{});
assert.equal(original.at(-1).tool_call_id,original.at(-2).tool_calls[0].id);
assert.match(diagnostics.error,/196608-byte text and tool limit \(205396 bytes\)/);
let providerCalls=0,otherNativeExecutions=0;
const report:any={version:1,scope:'Offline replay of one retained failed assembly checkpoint; not actual-model qualification or recovery',trial,diagnosticsSha256:speechHash(diagnosticsBytes),originalTree,ledgerSha256:speechHash(ledgerBytes),originalStateHash:stateHash,originalReportedError:diagnostics.error,persistedCheckpointBytes:size(original),originalReportedBytes:205396,persistedRepresentationDifferenceBytes:205396-size(original),toolDefinitionsSha256:speechHash(JSON.stringify(tools)),budget:{textBytes:192*1024,totalBytes:1024*1024},compactionOnly,steps:[],sourceCommit:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),sourceDirty:!!execFileSync('git',['status','--porcelain'],{encoding:'utf8'}).trim(),sourceHashes:{}};
for(const file of ['packages/agent/src/request-budget.ts','packages/core/src/lib/video-project/repair-context.ts','packages/agent/src/tools.ts','packages/core/src/lib/video-project/authoring-feedback.ts','packages/agent-kit/src/tools.ts','packages/agent-kit/src/graphics-schema-reader.ts','packages/core/src/lib/video-project/graphics-guide.ts','evals/speech-workflow/verify-bounded-authoring.mts'])report.sourceHashes[file]=speechHash(await fs.readFile(file));

function explainRemoval(messages:any[],kept:any[]){
 let cursor=0;const removed:number[]=[];
 for(let index=0;index<messages.length;index++){
  if(cursor<kept.length&&messageHash(messages[index])===messageHash(kept[cursor])){assert.deepEqual(messages[index],kept[cursor]);cursor++;}
  else removed.push(index);
 }
 assert.equal(cursor,kept.length,'Transport rewrote or inserted a message');
 const groups=[];
 for(let i=0;i<removed.length;i+=2){
  const index=removed[i],call=messages[index],result=messages[removed[i+1]];
  assert.equal(removed[i+1],index+1,'Only complete call/result groups may leave transport');
  assert.equal(call.role,'assistant');assert.equal(call.tool_calls?.length,1);
  assert.equal(call.tool_calls[0].function.name,'prepare_speech_layout','Only the observed superseded failed layout group may leave this checkpoint');
  assert.equal(result.role,'tool');assert.equal(result.tool_call_id,call.tool_calls[0].id);
  const value=JSON.parse(result.content);assert.equal(typeof value.error,'string');assert.equal(typeof value.hint,'string');
  assert(!('commands'in value)&&!('receipt'in value)&&!('draft'in value),'Successful/current state must remain');
  groups.push({indices:[index,index+1],tool:'prepare_speech_layout',callId:call.tool_calls[0].id,callSha256:messageHash(call),resultSha256:messageHash(result),error:value.error,hint:value.hint,bytes:Buffer.byteLength(JSON.stringify(call))+Buffer.byteLength(JSON.stringify(result))+2,reason:'Superseded effect-free layout validation error; current successful preparation for the same owned draft revision and source-inspection scope remains exact'});
 }
 return groups;
}
async function prepare(label:string,messages:any[],policy:'bounded-v2'|'bounded-v3',mustPass:boolean){
 const before=speechHash(JSON.stringify(messages));let observed:any[]|undefined;let error:string|undefined;
 const stub:any={identity:{provider:'offline-sentinel',model:'no-network'},prepare:async(input:any[],schema:any[])=>{assert.deepEqual(schema,tools);observed=structuredClone(input)},complete:async()=>{providerCalls++;throw Error('Provider calls are forbidden in this proof')}};
 try{await boundCreativeRequest(stub,policy).prepare!(messages,tools,AbortSignal.timeout(30000));}catch(cause:any){error=cause.message;}
 assert.equal(speechHash(JSON.stringify(messages)),before,'Transport mutated the supplied checkpoint');
 assert.equal(providerCalls,0);
 if(mustPass){assert.equal(error,undefined);assert(observed);assert(size(observed)<=192*1024);}
 else{assert.match(error??'',/196608-byte text and tool limit/);assert.equal(observed,undefined);}
 const removals=observed?explainRemoval(messages,observed):[];
 const step={label,policy,passed:!error,beforeBytes:size(messages),afterBytes:observed?size(observed):null,error,removedGroups:removals,retainedMessageHashes:observed?.map(messageHash),providerCalls:0};
 report.steps.push(step);
 if(observed){
  // The successful current layout result and all other surviving groups are byte-identical.
  assert(observed.some(m=>messageHash(m)===messageHash(messages.at(-1))));
  const latestLayout=[...messages].reverse().find((m:any)=>m.role==='assistant'&&m.tool_calls?.[0]?.function.name==='prepare_speech_layout');
  assert(latestLayout&&observed.some(m=>messageHash(m)===messageHash(latestLayout)));
 }
 return observed;
}
try{
 await prepare('Original failed checkpoint under retained v2',structuredClone(original),'bounded-v2',false);
 await prepare('Original failed checkpoint under v3 compaction',structuredClone(original),'bounded-v3',true);
 if(!compactionOnly){
  const request=structuredClone(diagnostics.request);request.authoring={...request.authoring,graphicsSchemaReading:'bounded-v1',repairContext:'bounded-v3'};
  const requestHash=speechHash(JSON.stringify(request));
  const unavailable=async()=>{otherNativeExecutions++;throw Error('No project, preview or provider operation is allowed')};
  const toolset=createVideoToolset(request,[],[],{profile:'local-editor-v14',agentKitVersion:'0.2.12',sourceEvidence:unavailable,previewEvidence:unavailable,stages:{phase:'assemble',generalEditing:true,deriveCaptionPlan:true,preparedCommands:false,planEditStages:unavailable,saveCaptionBatch:unavailable,readEditArtifact:unavailable,recordReview:unavailable,resolvePreparedEdit:unavailable}});
  const tool=toolset.tools.find(t=>t.name==='inspect_graphics_schema');assert(tool);
  const result:any=await tool.execute({},AbortSignal.timeout(30000));
  assert.equal(result.kind,'observation');assert.equal(result.value.kind,'graphics-schema-page');
  assert.equal(typeof result.value.coverage.complete,'boolean');assert.match(result.value.schemaHash,/^[a-f0-9]{64}$/);
  assert.equal(speechHash(JSON.stringify(request)),requestHash,'Schema inspection changed the request/draft basis');
  assert.equal(otherNativeExecutions,0);
  const bounded=structuredClone(original);bounded[bounded.length-1]={...bounded.at(-1),content:JSON.stringify(result.value)};
  assert.deepEqual(bounded.slice(0,-1),original.slice(0,-1),'Only the final static schema observation may be substituted');
  report.boundedSchema={kind:result.value.kind,schemaHash:result.value.schemaHash,queryHash:result.value.queryHash,coverage:result.value.coverage,originalObservationBytes:Buffer.byteLength(original.at(-1).content),boundedObservationBytes:Buffer.byteLength(bounded.at(-1).content),originalObservationSha256:speechHash(original.at(-1).content),boundedObservationSha256:speechHash(bounded.at(-1).content),usesActualRegisteredTool:true,includesCompleteAuthoringWrapper:request.authoring.authoringGuide==='complete-v1'};
  await fs.writeFile(path.join(output,'bounded-schema.json'),JSON.stringify(result.value,null,2)+'\n',{flag:'wx'});
  await prepare('Bounded schema observation plus v3 compaction',bounded,'bounded-v3',true);
 }
 report.passed=true;
}catch(error:any){report.passed=false;report.error=error.message;throw error;}
finally{
 assert.deepEqual(await treeHashes(directory),originalTree,'Original failed trial changed during offline replay');
 assert.equal(speechHash(await fs.readFile(path.join(campaign,'ledger.json'))),report.ledgerSha256,'Paid ledger changed during offline replay');
 assert.equal(speechHash(await fs.readFile(path.join(directory,'turn-1/failure-diagnostics.json'))),report.diagnosticsSha256);
 report.originalArtifactsUnchanged=true;report.providerCalls=providerCalls;report.otherNativeExecutions=otherNativeExecutions;
 await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});
 console.log(JSON.stringify({output,passed:report.passed,compactionOnly,providerCalls,otherNativeExecutions,steps:report.steps.map((s:any)=>({label:s.label,passed:s.passed,beforeBytes:s.beforeBytes,afterBytes:s.afterBytes,removedGroups:s.removedGroups.length}))}));
}
