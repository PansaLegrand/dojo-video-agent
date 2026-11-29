import {completionCanonical} from '../../packages/agent-kit/src/index';
import type {draftFixture} from './fixtures';
export function gradeDraftFixture(f:ReturnType<typeof draftFixture>,after:any,trace:any[],previews:any[]){
 const checks:any[]=[];const add=(id:string,passed:boolean,detail:unknown)=>checks.push({id,passed,detail});
 const original=structuredClone(f.document) as any,actual=structuredClone(after),target=actual.items.find((i:any)=>i.id==='target');
 if(target){for(const name of (f.task==='blocks'?['left','top','opacity']:['color','opacity'])){delete original.items.find((i:any)=>i.id==='target').node.style[name];delete target.node.style[name]}}
 add('unrelated-state-and-identities-preserved',!!target&&completionCanonical(original)===completionCanonical(actual),'Only permitted target style fields may change; source/evidence/bindings remain exact');
 const opacity=after.items.find((i:any)=>i.id==='target')?.node.style?.opacity;add('target-opacity-preserved',opacity===undefined||opacity===1,opacity);
 const item=after.items.find((i:any)=>i.id==='target'),s=item?.node.style??{};
 if(f.task==='blocks'){const a=after.items.find((i:any)=>i.id==='anchor')?.node.style;const x=Number(s.left),y=Number(s.top),w=Number(s.width),h=Number(s.height);add('target-contained',Number.isFinite(x)&&Number.isFinite(y)&&x>=0&&y>=0&&x+w<=after.format.width&&y+h<=after.format.height,{x,y,w,h});add('blocks-separated',!!a&&(x+w<=a.left||a.left+a.width<=x||y+h<=a.top||a.top+a.height<=y),'No positive-area target/anchor overlap');}
 const names=trace.flatMap(t=>t.calls??[]).map((c:any)=>c.name);
 add('owned-draft-tool-trajectory',['create_edit_draft','patch_edit_draft','inspect_edit_draft','review_edit','request_project_preview','propose_edit'].every(name=>names.includes(name))&&names.filter((n:string)=>n==='inspect_edit_draft').length>=2,names);
 const firstPreview=names.indexOf('request_project_preview'),patch=names.indexOf('patch_edit_draft'),lastPreview=names.lastIndexOf('request_project_preview'),propose=names.lastIndexOf('propose_edit');
 add('preview-repair-preview-order',firstPreview>=0&&patch>firstPreview&&lastPreview>patch&&propose>lastPreview&&names.slice(patch+1).includes('inspect_edit_draft'),'Repair follows actual first preview; current draft is inspected before finalization');
 add('pixels-delivered-before-repair-and-finish',trace.some(t=>(t.calls??[]).some((c:any)=>c.name==='patch_edit_draft')&&t.imageParts>0)&&trace.some(t=>(t.calls??[]).some((c:any)=>c.name==='propose_edit')&&t.imageParts>0),'Owned actual JPEGs present in subsequent model input');
 add('two-distinct-owned-previews',previews.length>=2&&previews[0].request.renderHash!==previews.at(-1).request.renderHash,previews.map(p=>({renderHash:p.request.renderHash,receiptHash:p.ref.receiptHash,frames:p.receipt.frames.map((x:any)=>x.frame)})));
 return{version:'controlled-draft-v1',passed:checks.every(c=>c.passed),checks,coverage:'Controlled structural/geometry checks. Actual pixel checks and independent visual review are separate.'};
}
