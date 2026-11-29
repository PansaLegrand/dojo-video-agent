import {compileDisplayList,evaluateScene,layoutScene} from '@dojo-video-engine/core';
import {compileVideoProjectDocument} from '../../packages/core/src/lib/video-project/compilation';
import {completionCanonical} from '../../packages/agent-kit/src/index';
import type {draftFixture} from './fixtures';
/** Resolve native CSS lengths/transforms using the same installed engine as
 * rendering. Values are pixels only after layout; never coerce CSS with Number(). */
export function draftLayout(document:any) {
 const scene=compileVideoProjectDocument(document,Object.fromEntries(Object.keys(document.assets??{}).map(id=>[id,'https://owned.invalid/'+encodeURIComponent(id)]))).scene;
 const groups=new Map<string,{bounds:{x:number;y:number;width:number;height:number};linear:number[]}>();
 const visit=(g:any)=>{const t=g.worldTransform;groups.set(g.nodeId,{bounds:g.transformedBounds,linear:[t.a,t.b,t.c,t.d]});g.children.forEach(visit)};
 compileDisplayList(layoutScene(evaluateScene(scene,0))).groups.forEach(visit);return groups;
}
const near=(a:number,b:number)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=1e-6;
export function gradeDraftFixture(f:ReturnType<typeof draftFixture>,after:any,trace:any[],previews:any[]){
 const checks:any[]=[];const add=(id:string,passed:boolean,detail:unknown)=>checks.push({id,passed,detail});
 const original=structuredClone(f.document) as any,actual=structuredClone(after),target=actual.items.find((i:any)=>i.id==='target');
 const baseline=draftLayout(f.document),layout=draftLayout(after),before=baseline.get('target'),current=layout.get('target');
 if(target){for(const name of ['left','top','right','bottom','inset','width','height','transform','transformOrigin','opacity',...(f.task==='title'?['color']:[])]){delete original.items.find((i:any)=>i.id==='target').node.style[name];delete target.node.style[name]}}
 add('unrelated-state-and-identities-preserved',!!target&&completionCanonical(original)===completionCanonical(actual),'Only target position (blocks), text color (heading), and layout-equivalent length representations may change; source/evidence/bindings remain exact');
 add('target-size-and-orientation-preserved',!!before&&!!current&&near(before.bounds.width,current.bounds.width)&&near(before.bounds.height,current.bounds.height)&&before.linear.every((n,i)=>near(n,current.linear[i])),{before,current});
 if(f.task==='title')add('heading-position-preserved',!!before&&!!current&&near(before.bounds.x,current.bounds.x)&&near(before.bounds.y,current.bounds.y),'Color-only edits preserve resolved heading position');
 const opacity=after.items.find((i:any)=>i.id==='target')?.node.style?.opacity;add('target-opacity-preserved',opacity===undefined||opacity===1,opacity);
 if(f.task==='blocks'){const a=layout.get('anchor')?.bounds,r=current?.bounds;add('target-contained',!!r&&[r.x,r.y,r.width,r.height].every(Number.isFinite)&&r.x>=0&&r.y>=0&&r.x+r.width<=after.format.width&&r.y+r.height<=after.format.height,r);add('blocks-separated',!!a&&!!r&&(r.x+r.width<=a.x||a.x+a.width<=r.x||r.y+r.height<=a.y||a.y+a.height<=r.y),'No positive-area target/anchor overlap in resolved engine bounds');}
 const names=trace.flatMap(t=>t.calls??[]).map((c:any)=>c.name);
 add('owned-draft-tool-trajectory',['create_edit_draft','patch_edit_draft','inspect_edit_draft','review_edit','request_project_preview','propose_edit'].every(name=>names.includes(name))&&names.filter((n:string)=>n==='inspect_edit_draft').length>=2,names);
 const firstPreview=names.indexOf('request_project_preview'),patch=names.lastIndexOf('patch_edit_draft'),lastPreview=names.lastIndexOf('request_project_preview'),propose=names.lastIndexOf('propose_edit');
 const inspected=names.findIndex((name,index)=>name==='inspect_edit_draft'&&index>patch&&index<lastPreview);
 const reviewed=names.findIndex((name,index)=>name==='review_edit'&&index>inspected&&index<lastPreview);
 add('preview-repair-preview-order',firstPreview>=0&&patch>firstPreview&&lastPreview>patch&&propose>lastPreview&&inspected>patch&&reviewed>inspected,'Initial draft preparation may include patches. A visual repair must follow the first preview, then inspection/review, a second preview and finalization.');
 add('pixels-delivered-before-repair-and-finish',trace.some(t=>(t.calls??[]).some((c:any)=>c.name==='patch_edit_draft')&&t.imageParts>0)&&trace.some(t=>(t.calls??[]).some((c:any)=>c.name==='propose_edit')&&t.imageParts>0),'Owned actual JPEGs present in subsequent model input');
 add('two-distinct-owned-previews',previews.length>=2&&previews[0].request.renderHash!==previews.at(-1).request.renderHash,previews.map(p=>({renderHash:p.request.renderHash,receiptHash:p.ref.receiptHash,frames:p.receipt.frames.map((x:any)=>x.frame)})));
 return{version:'controlled-draft-v3-repair-order',passed:checks.every(c=>c.passed),checks,coverage:'Controlled structural/geometry checks. Actual pixel checks and independent visual review are separate.'};
}
