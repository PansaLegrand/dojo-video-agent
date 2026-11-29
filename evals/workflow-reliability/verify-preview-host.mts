import fs from 'node:fs/promises';import path from 'node:path';import assert from 'node:assert/strict';import {createRequire} from 'node:module';
import {fixturePreviewHost} from './preview-host.mjs';
import {createVideoProjectDocument,hashVideoProjectDocument} from '../../packages/core/src/lib/video-project/document';
import {completionHash,completionCanonical} from '../../packages/agent-kit/src/index';
const output=path.resolve(process.argv[2]??'test-results/owned-preview-host-'+Date.now());await fs.mkdir(output,{recursive:true});
const document=createVideoProjectDocument({width:640,height:360,fps:30,durationInFrames:60});
document.items=[{id:'target',name:'target',trackId:'visual',node:{id:'target',type:'shape',shape:{kind:'rect'},from:0,duration:60,style:{position:'absolute',left:20,top:20,width:200,height:200,fill:'#ff0000'}}}];
const request={contract:'video-project-commands' as const,version:1 as const,baseRevision:0,baseHash:await hashVideoProjectDocument(document),document,context:{selectedItemIds:[],playheadFrame:0},authoring:{version:1 as const,visualReview:'sequence-v1' as const}};
const host=fixturePreviewHost([],output,{webRoot:path.resolve('../dojo-video-web')}),signal=new AbortController().signal;
let count=0;const records=new Map<string,{document:typeof document;renderHash:string}>();
const candidate=async(color:string)=>{const next=structuredClone(document);next.items[0].node.style!.fill=color;const renderHash=await hashVideoProjectDocument(next),value={renderHash};const ref={version:1 as const,id:'review-'+(++count),runId:'run',bindingHash:request.baseHash,kind:'verification' as const,sha256:await completionHash(value),sizeBytes:Buffer.byteLength(completionCanonical(value))};records.set(ref.id,{document:next,renderHash});return ref};
host.bindCandidateReader('project','run',request,async(raw:any)=>{const value=records.get(raw.id);assert(value);return value});
try{
 const tools=host.tools('project','run',request),preview=tools.find(t=>t.name==='request_project_preview')!;
 const red=await candidate('#ff0000'),blue=await candidate('#0000ff');
 await assert.rejects(preview.execute({candidateRef:{...red,runId:'other'},frames:[0]},signal),/this run/);
 const first:any=await preview.execute({candidateRef:red,frames:[0,30],analysis:{}},signal);
 const second:any=await preview.execute({candidateRef:blue,frames:[0,30],analysis:{}},signal);assert.equal(host.records().length,2);
 assert(!JSON.stringify(first).includes('base64'));assert.notEqual(first.value.visualInput.receiptHash,second.value.visualInput.receiptHash);
 await preview.execute({candidateRef:blue,frames:[0,30],analysis:{}},signal);assert.equal(host.records().length,2);
 const proof=await host.previewEvidence('project','run',second.value.visualInput.requestRef.id);assert.equal(proof.renderHash,records.get(blue.id)!.renderHash);assert.deepEqual(proof.frames,[0,30]);
 const compared:any=await tools.find(t=>t.name==='compare_preview_frames')!.execute({reference:{kind:'project-preview',requestId:first.value.visualInput.requestRef.id},candidate:{kind:'project-preview',requestId:second.value.visualInput.requestRef.id}},signal);assert.notEqual(compared.value.status,'blocked');assert.equal(compared.value.reference.renderHash,records.get(red.id)!.renderHash);assert.equal(compared.value.candidate.renderHash,records.get(blue.id)!.renderHash);
 await assert.rejects(host.previewEvidence('other','run',proof.requestId),/not owned/);
 const req=createRequire(path.resolve('../dojo-video-web/package.json')),sharp=req('sharp');
 const colors=[];for(const record of host.records()){const bytes=Buffer.from(record.receipt.frames[0].dataUrl.split(',')[1],'base64'),raw=await sharp(bytes).raw().toBuffer({resolveWithObject:true});const offset=(100*raw.info.width+100)*raw.info.channels;colors.push([...raw.data.subarray(offset,offset+3)])}
 assert(colors[0][0]>240&&colors[0][2]<20);assert(colors[1][2]>240&&colors[1][0]<20);
 const messages:any=[{role:'assistant',content:'',tool_calls:[{id:'preview',function:{name:'request_project_preview',arguments:'{}'}}]},{role:'tool',tool_call_id:'preview',content:JSON.stringify(second.value)}];
 let hydrated=0;const model=host.model('project','run',{identity:'offline',complete:async m=>{hydrated=m.flatMap(x=>Array.isArray(x.content)?x.content:[]).filter((x:any)=>x.type==='image_url').length;return{text:'seen',calls:[]}}});
 await model.prepare!(messages,[],signal);await model.complete(messages,[],signal);assert.equal(hydrated,2);
 const tampered=structuredClone(messages);const wrong=structuredClone(second.value);wrong.visualInput.receiptHash='a'.repeat(64);tampered[1].content=JSON.stringify(wrong);await assert.rejects(model.prepare!(tampered,[],signal),/changed/);
 const report={passed:true,providerRequests:0,realBrowserCaptures:4,colors,checks:['real red and blue pixels','metadata-only observations','exact candidate evidence','replay reuses receipt','foreign run rejected','tampered visual ref rejected','owned JPEGs reach model','measured comparison binds both exact candidates']};await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report));
}finally{await host.close()}
