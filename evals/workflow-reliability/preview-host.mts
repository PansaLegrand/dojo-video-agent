import fs from 'node:fs/promises';
import path from 'node:path';
import {estimateExport} from '@dojo-video-engine/export';
import {compileVideoProjectDocument} from '../../packages/core/src/lib/video-project/compilation';
import {VISUAL_SEQUENCE_LIMITS} from '../../packages/core/src/lib/video-project/visual-measurements';
import {pathToFileURL} from 'node:url';
import {createEditorHostTools,completionCanonical,completionHash,parseEditArtifactRef,EDITOR_HOST_TOOL_POLICY,type EditorVisualInputRef} from '../../packages/agent-kit/src/index';
import {withLocalVisualInputs} from '../../apps/server/src/local-visual-model';
import {fixtureSourceHost} from './source-host.mjs';
import {createProjectPreviewRequest,validateProjectPreviewReceipt,OUTPUT_PREVIEW_LIMITS} from '../../packages/core/src/lib/video-project/browser-output-requests';
import {browserHostValueHash} from '../../packages/core/src/lib/video-project/browser-host-requests';
import {previewRepairEvidence} from '../../packages/core/src/lib/video-project/preview-repair-evidence';
import {compareVisualReceipts,visualComparisonInputSchema} from '../../packages/core/src/lib/video-project/visual-receipt-comparison';
import {hashVideoProjectDocument,parseVideoProjectDocument} from '../../packages/core/src/lib/video-project/document';
import {compileNativeCompletionResponse} from '../../packages/core/src/lib/video-project/completion-preflight';
import {executeVideoProjectCommands} from '../../packages/core/src/lib/video-project/commands';
import type {NativeAgentRequest,NativeAgentResult} from '../../packages/core/src/lib/video-project/agent-runtime';
import type {LanguageModel} from '../../packages/agent/src/types';
import type {AgentService} from '../../apps/server/src/agent-service';
import type {ProjectStore} from '../../apps/server/src/store';

type CandidateReader=(ref:unknown)=>Promise<{document:unknown;renderHash:string}>;
type RenderPort={capture(document:unknown,request:unknown,grant:unknown,signal:AbortSignal):Promise<unknown>;close():Promise<void>};
/** Explicit workflow-v2 fixture grant for task-owned inputs and exact reviewed
 * candidates. Does not claim production UI consent/auth/billing coverage. */
export function fixturePreviewHost(files:any[],directory:string,options:{webRoot:string;renderer?:RenderPort;sourceHost?:ReturnType<typeof fixtureSourceHost>&{sourceEvidence?:(projectId:string,runId:string,id:string,signal:AbortSignal)=>Promise<unknown>}}) {
 const sources=options.sourceHost??fixtureSourceHost(files,path.join(directory,'sources'));
 const owners=new Map<string,{request:NativeAgentRequest;read:CandidateReader}>();
 const previews=new Map<string,{projectId:string;runId:string;request:any;grant:any;receipt:any;ref:EditorVisualInputRef}>();
 let renderer:Promise<RenderPort>|undefined;
 const key=(projectId:string,runId:string)=>JSON.stringify([projectId,runId]);
 const used=new Map<string,Map<string,{frames:number;bytes:number;decoded:number}>>();
 const charge=(owner:string,id:string,frames:number,bytes:number,decoded=frames)=>{
  const records=used.get(owner)??new Map();if(records.has(id))return;
  if([...records.values()].reduce((n,v)=>n+v.decoded,decoded)>VISUAL_SEQUENCE_LIMITS.decodedFramesPerRun||[...records.values()].reduce((n,v)=>n+v.frames,frames)>EDITOR_HOST_TOOL_POLICY.framesPerRun||[...records.values()].reduce((n,v)=>n+v.bytes,bytes)>EDITOR_HOST_TOOL_POLICY.visualBytesPerRun)throw Error('Qualification visual allowance exhausted');
  records.set(id,{frames,bytes,decoded});used.set(owner,records);
 };
 const owned=(projectId:string,runId:string,id:string)=>{const value=previews.get(id);if(!value||value.projectId!==projectId||value.runId!==runId)throw Error('Candidate preview is not owned by this run');return value};
 const host={
  bindCandidateReader(projectId:string,runId:string,request:NativeAgentRequest,read:CandidateReader){
   const owner=key(projectId,runId),previous=owners.get(owner);
   if(previous&&completionCanonical(previous.request)!==completionCanonical(request))throw Error('Frozen preview owner changed');
   owners.set(owner,{request:structuredClone(request),read});
  },
  tools(projectId:string,runId:string,request:NativeAgentRequest){
   const owner=key(projectId,runId);
   const base=sources.tools(projectId,runId,request).map(tool=>({...tool,execute:async(args:unknown,signal:AbortSignal)=>{const value=await tool.execute(args,signal);if(value.kind==='observation'){const ref=(value.value as any).visualInput;if(ref)charge(owner,ref.requestRef.id,ref.frames.length,ref.frames.reduce((n:number,f:any)=>n+f.byteLength,0))}return value}}));
   const preview=createEditorHostTools<NativeAgentResult>({profile:'local-editor-v14',visualReview:true,ports:{
    request_project_preview:async(input,signal)=>{
     signal.throwIfAborted();const binding=owners.get(owner);if(!binding||binding.request.baseHash!==request.baseHash)throw Error('No owned candidate reader is bound');
     const ref=parseEditArtifactRef(input.candidateRef);if(ref.kind!=='verification'||ref.runId!==runId)throw Error('Preview requires this run’s reviewed candidate');
     const candidate=await binding.read(ref),document=parseVideoProjectDocument(candidate.document);
     if(await hashVideoProjectDocument(document)!==candidate.renderHash)throw Error('Candidate changed since native review');
     const value={version:1 as const,kind:'project-preview' as const,projectId,runId,snapshot:{revision:request.baseRevision,documentHash:request.visualDocumentHash??request.baseHash},renderHash:candidate.renderHash,candidateRef:{...ref,kind:"verification" as const},
      format:{...document.format,hasAudio:estimateExport(compileVideoProjectDocument(document,Object.fromEntries(Object.keys(document.assets).map(id=>[id,"https://owned.invalid/"+encodeURIComponent(id)]))).scene).hasAudio,requireAudibleAudio:false},frames:input.frames as number[],...(input.contactSheet?{contactSheet:true as const}:{}),...(input.analysis?{analysis:input.analysis as any}:{}),limits:OUTPUT_PREVIEW_LIMITS};
     // Output format is a strict transport type, not the document background.
     const {backgroundColor:_background,...format}=value.format;const previewRequest=createProjectPreviewRequest({...value,format},'preview:'+browserHostValueHash(value).slice(0,56));
     const prior=previews.get(previewRequest.id);if(prior)return{kind:'observation' as const,value:{visualInput:owned(projectId,runId,previewRequest.id).ref}};
     const history=used.get(owner)??new Map();
     if([...history.values()].reduce((n,v)=>n+v.frames,previewRequest.contactSheet?1:previewRequest.frames.length)>EDITOR_HOST_TOOL_POLICY.framesPerRun||[...history.values()].reduce((n,v)=>n+v.decoded,previewRequest.frames.length)>VISUAL_SEQUENCE_LIMITS.decodedFramesPerRun)throw Error('Qualification visual allowance exhausted before capture');
     const grant={version:1,id:'qualification:'+previewRequest.scopeHash.slice(0,40),scopeHash:previewRequest.scopeHash,mode:'cloud-visual-analysis',authorizedAt:new Date().toISOString()};
     renderer??=options.renderer?Promise.resolve(options.renderer):import(pathToFileURL(path.join(options.webRoot,'scripts/lib/workflow-preview-renderer.mjs')).href).then(m=>m.createWorkflowPreviewRenderer({webRoot:options.webRoot,files}));
     const receipt=validateProjectPreviewReceipt(previewRequest,grant,await(await renderer).capture(document,previewRequest,grant,signal));
     const current=await binding.read(ref);if(current.renderHash!==candidate.renderHash||await hashVideoProjectDocument(parseVideoProjectDocument(current.document))!==candidate.renderHash)throw Error('Candidate changed while rendering');
     charge(owner,previewRequest.id,receipt.frames.length,receipt.frames.reduce((n,f)=>n+f.byteLength,0),previewRequest.frames.length);
     const visual:EditorVisualInputRef={version:1,requestRef:{kind:'project-preview',id:previewRequest.id,hash:'sha256:'+browserHostValueHash(previewRequest)},receiptHash:browserHostValueHash(receipt),frames:receipt.frames.map(f=>({sha256:f.sha256,byteLength:f.byteLength,mimeType:'image/jpeg',width:f.width,height:f.height,frame:f.frame,sceneTimestampUs:f.sceneTimestampUs,renderHash:previewRequest.renderHash}))};
     const record={projectId,runId,request:previewRequest,grant,receipt,ref:visual};previews.set(previewRequest.id,record);
     const out=path.join(directory,previewRequest.scopeHash);await fs.mkdir(out,{recursive:true,mode:0o700});
     await fs.writeFile(path.join(out,'receipt.json'),JSON.stringify(record,null,2),{mode:0o600});
     for(const [i,f]of receipt.frames.entries())await fs.writeFile(path.join(out,`frame-${i}.jpg`),Buffer.from(f.dataUrl.split(',')[1],'base64'),{mode:0o600});
     return{kind:'observation' as const,value:{visualInput:visual}};
    },
    compare_preview_frames:async(input,signal)=>{signal.throwIfAborted();const selection=visualComparisonInputSchema.parse(input);if(selection.reference.kind!=='project-preview'||selection.candidate.kind!=='project-preview')throw Error('This qualification bridge compares owned candidate previews; source comparison is not claimed');return{kind:'observation',value:compareVisualReceipts(owned(projectId,runId,selection.reference.requestId),owned(projectId,runId,selection.candidate.requestId),selection)}}
   }}).map(tool=>({...tool,replaySafe:true,compactionSafe:false}));
   return [...base,...preview];
  },
  model(projectId:string,runId:string,model:LanguageModel){return withLocalVisualInputs(model,async(ref,signal)=>{
   if(ref.requestRef.kind!=='project-preview')return sources.resolveFrames(projectId,runId,ref,signal);
   signal.throwIfAborted();const record=owned(projectId,runId,ref.requestRef.id);if(completionCanonical(record.ref)!==completionCanonical(ref))throw Error('Candidate visual reference changed');
   validateProjectPreviewReceipt(record.request,record.grant,record.receipt);
   return record.receipt.frames.map((f:any)=>({dataUrl:f.dataUrl,sha256:f.sha256,byteLength:f.byteLength,label:{kind:'project-preview',snapshot:record.request.snapshot,renderHash:record.request.renderHash,frame:f.frame,sceneTimestampUs:f.sceneTimestampUs,coverage:record.receipt.coverage,audio:record.receipt.audio,consent:'task-owned fixture grant',...(f.contactSheet?{contactSheet:f.contactSheet}:{}),...(f.measurements?{measurements:f.measurements}:{})}}));
  })},
  async previewEvidence(projectId:string,runId:string,id:string){const record=owned(projectId,runId,id),binding=owners.get(key(projectId,runId));if(!binding)throw Error('Preview owner is unavailable');const current=await binding.read(record.request.candidateRef);if(current.renderHash!==record.request.renderHash)throw Error('Candidate preview basis changed');return previewRepairEvidence(record)},
  ...(options.sourceHost?.sourceEvidence?{async sourceEvidence(projectId:string,runId:string,id:string,signal:AbortSignal){return options.sourceHost!.sourceEvidence!(projectId,runId,id,signal)}}:{}),
  async cancel(){},
  async close(){await(await renderer)?.close()},
  records(){return [...previews.values()].map(v=>structuredClone(v))},
  local(store:ProjectStore): NonNullable<ConstructorParameters<typeof AgentService>[7]>["browser"] {return{...host,tools(projectId:string,runId:string,request:NativeAgentRequest){
   host.bindCandidateReader(projectId,runId,request,async(raw)=>{
    const ref=parseEditArtifactRef(raw),project=await store.read(projectId),run=project.runs.find(r=>r.id===runId),state=project.editStagePlans?.[runId],saved=state?.artifacts[ref.id];
    if(!run||project.documentHash!==(request.visualDocumentHash??request.baseHash)||project.revision!==request.baseRevision||!state||ref.runId!==runId||ref.bindingHash!==state.plan.bindingHash||!saved||completionCanonical(saved.ref)!==completionCanonical(ref)||await completionHash(saved.value)!==ref.sha256||Buffer.byteLength(completionCanonical(saved.value))!==ref.sizeBytes)throw Error('Local candidate ownership or snapshot mismatch');
    const review=saved.value as any;if(!review.receipt)throw Error('Candidate has no successful native review');
    const compiled=await compileNativeCompletionResponse(request,{...review.edit,completion:{requirements:review.requirements,receipt:review.receipt}},{preserveAuthoredPaintOrder:true,preciseSpeechDiagnostics:true,validateSourceRequirements:true});
    if(!compiled.proposal)throw Error('No native candidate');return{document:executeVideoProjectCommands(request.document as any,compiled.proposal.commands).document,renderHash:review.receipt.previewHash};
   });return host.tools(projectId,runId,request);
  }}}};
 return host;
}
