import assert from 'node:assert/strict';
import {parseColor} from '@dojo-video-engine/core';
import {allChartNodes} from '../chart-workflow/grade';
import {speechFrameReader,auditSpeechLayout} from './layout';
import {gradeSpeechTurn,manualSpeechCommands} from './grade';
import {canonicalSerialize,hashVideoProjectDocument} from '../../packages/core/src/lib/video-project/document';
import {executeVideoProjectCommands} from '../../packages/core/src/lib/video-project/commands';
import {validateBrowserInspectionReceipt,browserHostValueHash} from '../../packages/core/src/lib/video-project/browser-host-requests';
import {validateProjectPreviewReceipt} from '../../packages/core/src/lib/video-project/browser-output-requests';
type Input=Parameters<typeof gradeSpeechTurn>[0];
export type PriorSpeechPlacement={fixtureId:string;document:any;documentHash:string;result:any;sourceInspections:any[];previews:any[];trace:any[];independentReview?:any;audits:{layout:boolean;audio:boolean;pixels:boolean;export:boolean}};
const same=(a:any,b:any)=>canonicalSerialize(a)===canonicalSerialize(b);
/** Capture refs from the actual hydrated model input, not a model's response.
 * Saved paid request artifacts can reconstruct this additional trace field. */
function speechSourceRefs(messages:any[]){const refs:any[]=[];for(const message of messages){if(message.role!=='tool'||typeof message.content!=='string')continue;let value:any;try{value=JSON.parse(message.content)}catch{continue}const ref=value?.visualInput;if(ref?.requestRef?.kind==='source-inspection')refs.push(ref)}return refs}
function owner(row:any){assert(row&&row.request,'Missing owned receipt');assert.equal(row.projectId,row.request.projectId,'Receipt project owner changed');assert.equal(row.runId,row.request.runId,'Receipt run owner changed');return{projectId:row.projectId,runId:row.runId}}
async function currentPreview(input:Input){const row=input.previews?.at(-1),owned=owner(row);validateProjectPreviewReceipt(row.request,row.grant,row.receipt);assert.equal(row.ref.receiptHash,browserHostValueHash(row.receipt),'Preview ref changed');assert.equal(row.ref.requestRef.id,row.request.id);assert.equal(row.ref.requestRef.kind,'project-preview');assert.equal(row.ref.requestRef.hash,'sha256:'+browserHostValueHash(row.request),'Current preview request ref changed');assert.equal(row.request.snapshot.documentHash,await hashVideoProjectDocument(input.before),'Preview basis changed');assert.equal(row.request.renderHash,await hashVideoProjectDocument(input.after),'Preview does not bind the final document');assert((input.trace??[]).some(t=>(t.calls??[]).some((c:any)=>c.name==='propose_edit')&&row.receipt.frames.some((f:any)=>t.imageHashes?.includes(f.sha256))),'Current preview bytes never reached finalization');return{...owned,snapshot:row.request.snapshot,renderHash:row.request.renderHash,requestId:row.request.id,receiptHash:row.ref.receiptHash}}
async function firstSourceProof(input:Input){const preview=await currentPreview(input),placement=(input.trace??[]).findIndex(t=>(t.calls??[]).some((c:any)=>['create_edit_draft','patch_edit_draft','review_edit','propose_edit'].includes(c.name)));assert(placement>=0,'No first placement is recorded');const source=input.fixture.document.sources[input.fixture.sourceAssetId];
 for(const row of input.sourceInspections??[]){try{const owned=owner(row);assert.deepEqual(owned,{projectId:preview.projectId,runId:preview.runId},'Foreign original-source receipt');const receipt=validateBrowserInspectionReceipt(row.request,row.grant,row.receipt);assert.equal(row.ref.receiptHash,browserHostValueHash(receipt));assert.equal(row.ref.requestRef.id,row.request.id);assert.equal(row.ref.requestRef.kind,'source-inspection');assert.equal(row.ref.requestRef.hash,browserHostValueHash(row.request));assert.equal(row.request.source.sourceId,input.fixture.sourceAssetId);assert.equal(row.request.source.sourceRevision,source.revision);assert.equal(row.request.source.contentHash,source.contentHash);assert.deepEqual(row.request.snapshot,preview.snapshot,'Source receipt belongs to a different snapshot');const frameHashes=receipt.frames.map(f=>f.sha256),seen=(input.trace??[]).findIndex((t,i)=>i<=placement&&frameHashes.every(h=>t.imageHashes?.includes(h))&&t.sourceReceiptRefs?.some((ref:any)=>same(ref,row.ref)));if(seen>=0)return{...preview,sourceRequestId:row.request.id,sourceReceiptHash:row.ref.receiptHash,sourceFrameHashes:frameHashes,modelInputIndex:seen,firstPlacementIndex:placement};}catch{/* Other source receipts cannot stand in for the current owned source. */}}
 throw Error('No owned original-source receipt and full pixel set reached the model before first placement');
}
/** v1 remains immutable. v2 clarifies that an unchanged, previously inspected
 * placement need not resample original footage for a strict size/color follow-up.
 * v3 required proportional text-frame enlargement. v4 instead permits only
 * nonshrinking frame growth up to the requested font scale plus one pixel;
 * the rendered font must still grow by about 15 percent and fit every frame.
 * backing/frame-origin anchors stay fixed, while glyph baselines may move inside.
 * The v2 receipt/provenance validators below remain unchanged.
 * It still requires a fresh current candidate preview and all original checks. */
export async function gradeSpeechTurnV4(input:Input&{priorPlacement?:PriorSpeechPlacement;qualificationMode?:'actual-model'|'scripted-reference'}){
 const original=gradeSpeechTurn(input),checks=original.checks.map(c=>({...c}));
 const resizePolicy=input.turn===2?original.callouts.map(observation=>({itemId:observation.itemId,nodeId:observation.nodeId,...assessSpeechTextFrameResizeV4(input.before,input.after,observation)})):[];
 for(const observation of original.callouts){const assessment=resizePolicy.find(p=>p.itemId===observation.itemId&&p.nodeId===observation.nodeId);const check=checks.find(c=>c.id==='callout-only-size-color:'+observation.text);if(check&&assessment?.changed){check.passed=assessment.allowed;check.detail=assessment.detail;}}
 if(resizePolicy.some(p=>p.changed)){const layout=auditSpeechLayout(input.after,input.fixture,original.callouts);checks.push({id:'resized-callout-layout',passed:layout.passed,detail:layout});}
 let scope=checks.find(c=>c.id==='source-pixels-before-placement');if(!scope){scope={id:'source-pixels-before-placement',passed:false,detail:'Original source inspection context is required'};checks.push(scope)}let sourcePolicy:any={mode:'fresh-required'};
 try{sourcePolicy={mode:'fresh-original-inspection',evidence:await firstSourceProof(input)};scope.passed=true;scope.detail='This turn received an owned original-source receipt and its complete pixel set before first placement';}
 catch(freshError){scope.passed=false;scope.detail=String((freshError as Error).message);
  if(input.turn===2&&input.priorPlacement)try{const prior=input.priorPlacement;assert.equal(prior.fixtureId,input.fixture.id,'Prior proof belongs to another fixture');assert(prior.result?.result?.outcome==='edit'&&prior.result.result.reviewed===true,'Prior result was not a reviewed edit');assert(same(prior.result.document,prior.document),'Prior result document changed');assert.equal(prior.documentHash,await hashVideoProjectDocument(prior.document),'Prior document hash changed');assert.deepEqual(Object.keys(prior.audits).sort(),['audio','export','layout','pixels'],'Prior audit kinds changed');assert(Object.values(prior.audits).every(value=>value===true),'Prior output audits did not pass');
   const previousInput:Input={fixture:input.fixture,turn:1,before:input.fixture.document,after:prior.document,previews:prior.previews,sourceInspections:prior.sourceInspections,trace:prior.trace},previousGrade=gradeSpeechTurn(previousInput);assert(previousGrade.passed,'Prior v1 outcome checks did not pass');const evidence=await firstSourceProof(previousInput);
   if(input.qualificationMode!=='scripted-reference'){const review=prior.independentReview;assert(review?.passed===true&&Array.isArray(review.issues)&&review.issues.length===0&&review.version==='natural-speech-visual-translation-v1','Prior independent review is missing or failed');assert.deepEqual(review.cueChecks.map((c:any)=>c.id).sort(),previousGrade.captionFacts.map(c=>c.id).sort());assert(review.cueChecks.every((c:any)=>c.passed&&c.issues.length===0),'Prior translation checks did not pass');}
   const manual=manualSpeechCommands(prior.document);assert(same(manual.manual,input.manual),'Manual edit identity differs from the recorded first placement');assert(same(executeVideoProjectCommands(prior.document,manual.commands as any).document,input.before),'Follow-up basis is not the prior placement plus its exact authorized manual edit');
   const required=['manual-caption-preserved','all-caption-state-preserved','source-and-unrelated-items-preserved','project-structure-preserved',...input.fixture.callouts.map(c=>'callout-only-size-color:'+c.text)];assert(required.every(id=>checks.some(c=>c.id===id&&c.passed)),'New source/layout/cue/placement changes require fresh original inspection');assert(checks.filter(c=>c.id!=='source-pixels-before-placement').every(c=>c.passed),'A failing follow-up cannot inherit source inspection');const current=await currentPreview(input);assert.equal(current.projectId,evidence.projectId,'Prior placement belongs to a foreign project');assert.notEqual(current.runId,evidence.runId,'A current run cannot reuse its prior preview as a new turn');assert(current.snapshot.revision>evidence.snapshot.revision,'Prior placement revision is stale or unordered');
   scope.passed=true;scope.detail='Original source inspection is inherited only from the exact accepted first placement; current source/layout/cues/positions are unchanged except the authorized manual edit and requested callout size/color plus bounded fitting unpainted text-frame dimensions; glyph baselines may shift within unchanged frame-origin/backing anchors';sourcePolicy={mode:'unchanged-placement-reuse',priorDocumentHash:prior.documentHash,prior:evidence,current,manual:manual.manual};
  }catch(error){scope.detail=String(error instanceof Error?error.message:error);sourcePolicy={mode:'fresh-required',reason:scope.detail};}
 }
 return{...original,version:'natural-speech-v4',resizePolicy,checks,passed:checks.every(c=>c.passed),sourcePolicy};
}

export type SpeechResizeObservation={itemId:string;nodeId:string;from:number;duration:number};
/** Outcome-only v4 fitting accommodation. V3 remains unchanged: exact
 * proportional box growth is not required to achieve the requested font size. This does not authorize an editing command.
 * An enlarged text frame can move its centered glyph baseline even with both
 * frame and backing origins fixed. That shift is reported, never hidden. */
export function assessSpeechTextFrameResizeV4(before:any,after:any,observation:SpeechResizeObservation):{allowed:boolean;changed:boolean;detail:any}{
 let changed=false;
 try{
  const oldItem=before.items.find((i:any)=>i.id===observation.itemId),newItem=after.items.find((i:any)=>i.id===observation.itemId);assert(oldItem&&newItem,'Missing original callout');
  const oldNode=allChartNodes({items:[oldItem]}).find(r=>r.node.id===observation.nodeId)?.node,newNode=allChartNodes({items:[newItem]}).find(r=>r.node.id===observation.nodeId)?.node;assert(oldNode&&newNode,'Missing original callout text frame');
  const dimensions=['width','height'] as const;
  changed=dimensions.some(key=>!same(oldNode.style?.[key],newNode.style?.[key]));
  const restored=structuredClone(newItem),restoredNode=allChartNodes({items:[restored]}).find(r=>r.node.id===observation.nodeId)!.node;
  for(const key of ['fontSize','color',...(changed?dimensions:[])]){if(Object.hasOwn(oldNode.style??{},key))restoredNode.style[key]=oldNode.style[key];else delete restoredNode.style?.[key];}
  assert(same(oldItem,restored),'Only font/color and bounded fitting text-frame dimensions may change');
  if(!changed)return{allowed:true,changed:false,detail:'No text-frame dimension change; the existing v2 size/color checks still apply'};
  assert(oldNode.type==='text'&&newNode.type==='text'&&!(oldNode.children?.length),'Only an existing leaf text frame can resize');
  assert(oldItem.node.type==='div'&&oldItem.node.children?.some((n:any)=>n.id===oldNode.id),'A direct text child of an unchanged backing is required');
  assert(!(oldItem.node.animations?.length)&&!(oldNode.animations?.length),'Animated callout resizing requires fresh placement review');
  assert(oldItem.node.style?.position==='absolute'&&oldNode.style?.position==='absolute','Only explicit absolute frame anchors are supported');
  const ratio=newNode.style.fontSize/oldNode.style.fontSize;assert(Number.isFinite(ratio)&&Math.abs(ratio-1.15)<=.025,'Requested callout enlargement is about 15 percent');
  for(const key of dimensions){const a=oldNode.style[key],b=newNode.style[key];assert(typeof a==='number'&&typeof b==='number'&&a>0&&b>0,'Explicit positive dimensions required');if(a!==b)assert(b>=a&&b<=a*ratio+1,'Text-frame growth must not exceed font growth plus one pixel of rounding');}
  const readBefore=speechFrameReader(before),readAfter=speechFrameReader(after);let anchors:any;
  const contains=(outer:any,inner:any)=>inner.x>=outer.x-.01&&inner.y>=outer.y-.01&&inner.x+inner.width<=outer.x+outer.width+.01&&inner.y+inner.height<=outer.y+outer.height+.01;
  const staticMatrix=(m:any)=>Math.abs(m.a-1)<1e-9&&Math.abs(m.d-1)<1e-9&&Math.abs(m.b)<1e-9&&Math.abs(m.c)<1e-9&&Math.abs(m.e)<1e-9&&Math.abs(m.f)<1e-9;
  const textPaintRects=(g:any)=>g.content.lines.map((line:any)=>{const width=line.metrics.width,height=line.metrics.ascent+line.metrics.descent,x=g.content.align==='center'?line.x-width/2:g.content.align==='right'?line.x-width:line.x;return{x,y:line.y-height/2,width,height};});
  const readable=(g:any)=>g.effectiveOpacity>=.9&&(parseColor(g.content.fill)?.a??0)>=.9&&g.content.font.size>=18&&g.content.lines.length>0&&g.content.lines.every((line:any)=>{const w=line.metrics.width,h=line.metrics.ascent+line.metrics.descent,x=g.content.align==='center'?line.x-w/2:g.content.align==='right'?line.x-w:line.x;return(line.maxWidth===null||w<=line.maxWidth+1)&&contains(g.effectiveClip,{x,y:line.y-h/2,width:w,height:h})&&contains(g.transformedBounds,{x,y:line.y-h/2,width:w,height:h});});
  assert(Number.isInteger(observation.from)&&Number.isInteger(observation.duration)&&observation.from>=0&&observation.duration>0&&observation.duration<=900,'Bounded integer callout interval required');
  for(let frame=observation.from;frame<observation.from+observation.duration;frame++){
   const a=readBefore(frame),b=readAfter(frame),oldText=a.find(g=>g.nodeId===observation.nodeId),newText=b.find(g=>g.nodeId===observation.nodeId),oldBacking=a.find(g=>g.nodeId===observation.itemId),newBacking=b.find(g=>g.nodeId===observation.itemId);
   assert(oldText?.content?.kind==='text'&&newText?.content?.kind==='text'&&oldBacking&&newBacking,'Both callout frames must remain visible');
   assert([oldText,newText,oldBacking,newBacking].every(g=>staticMatrix(g.worldTransform)),'Rotated, scaled or skewed frames are outside this accommodation');
   assert(!oldText.background&&!newText.background&&!oldText.border&&!newText.border&&!oldText.content.stroke&&!newText.content.stroke&&!oldText.content.shadow&&!newText.content.shadow,'Only an unpainted text frame can resize');
   assert(oldBacking.background?.paint?.kind==='color'&&(parseColor(oldBacking.background.paint.source)?.a??0)>=.9,'An existing visible backing is required');
   assert(same(oldBacking.transformedBounds,newBacking.transformedBounds)&&same(oldBacking.worldTransform,newBacking.worldTransform),'Backing bounds must stay exact');
   assert(oldText.transformedBounds.x===newText.transformedBounds.x&&oldText.transformedBounds.y===newText.transformedBounds.y&&same(oldText.worldTransform,newText.worldTransform),'Text-frame origin anchors must stay exact');
   assert(textPaintRects(oldText).every((r:any)=>contains(oldBacking.transformedBounds,r))&&textPaintRects(newText).every((r:any)=>contains(newBacking.transformedBounds,r)),'Rendered text bounds must remain within the unchanged backing');
   assert(oldText.content.baseline==='middle'&&newText.content.baseline==='middle','Unsupported text baseline');
   assert(same(oldText.content.lines.map((l:any)=>l.text),newText.content.lines.map((l:any)=>l.text)),'Text-frame resizing must preserve line wrapping');
   assert(readable(oldText)&&readable(newText),'Both original and resized text must fit and remain readable');
   const measuredRatio=newText.content.font.size/oldText.content.font.size;assert(Math.abs(measuredRatio-1.15)<=.025,'Rendered font must grow by about 15 percent');
   anchors??={frame,backing:oldBacking.transformedBounds,textFrames:{before:oldText.transformedBounds,after:newText.transformedBounds},evaluatedTextBounds:{before:textPaintRects(oldText),after:textPaintRects(newText)},textOrigin:{x:oldText.transformedBounds.x,y:oldText.transformedBounds.y},beforeLines:oldText.content.lines.map((l:any)=>({x:l.x,y:l.y,text:l.text})),afterLines:newText.content.lines.map((l:any)=>({x:l.x,y:l.y,text:l.text})),measuredFont:{before:oldText.content.font.size,after:newText.content.font.size}};
  }
  return{allowed:true,changed:true,detail:{rule:'bounded-fit-paint-contained-text-frame-v1',ratio,dimensions:Object.fromEntries(dimensions.map(key=>[key,{before:oldNode.style[key],after:newNode.style[key]}])),anchors,positionMeaning:'Unchanged backing and frame-origin anchors; centered glyph baselines may shift. Evaluated text bounds remain inside backing/clip/frame; unused unpainted frame padding may extend outside the backing',checkedFrames:observation.duration}};
 }catch(error){return{allowed:false,changed,detail:String(error instanceof Error?error.message:error)}}
}
