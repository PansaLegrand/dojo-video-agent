import assert from 'node:assert/strict';
import type {LanguageModel} from '../../packages/agent/src/types';
import type {draftFixture} from './fixtures';
export function syntheticDraftModel(f:ReturnType<typeof draftFixture>):LanguageModel {
 let step=0;
 return{identity:'scripted-draft-preview-proof-v1',complete:async(messages,tools)=>{
  const observations=messages.filter(m=>m.role==='tool'&&typeof m.content==='string').map(m=>{try{return JSON.parse(m.content as string)}catch{return{}}});
  const workspace=observations.map(v=>v.draftWorkspace).filter(Boolean).at(-1),draft=workspace?.draft;
  const preview=observations.map(v=>v.visualInput).filter(v=>v?.requestRef?.kind==='project-preview').at(-1);
  const correction={mode:'append',requestId:preview?.requestRef.id,receiptHash:preview?.receiptHash,issues:[{frame:0,description:f.task==='blocks'?'The target overlaps the green anchor.':'The heading has insufficient contrast.'}]};
  const actions:Array<[string,unknown]>=[
   ['plan_edit_stages',{requirements:f.requirements,captionPairs:[]}],
   ['create_edit_draft',{summary:'Inspect baseline before visual correction',commands:[{type:'set',target:{kind:'node',itemId:'target',nodeId:'target'},path:['style','opacity'],value:1}]}],
   ['inspect_edit_draft',{draft,itemIds:['target']}],
   ['review_edit',{draft,requirements:f.requirements}],
   ['request_project_preview',{reviewed:true,frames:[0,45]}],
   ['patch_edit_draft',{draft,changes:[{index:workspace?.commandCount,deleteCount:0,commands:f.corrections}]}],
   ['inspect_edit_draft',{draft,itemIds:['target']}],
   ['review_edit',{draft,previewRepair:correction}],
   ['request_project_preview',{reviewed:true,frames:[0,45]}],
   ['propose_edit',{reviewed:true,previewReport:{requestId:preview?.requestRef.id,receiptHash:preview?.receiptHash,issues:[]}}],
  ];
  assert(step<actions.length,'Synthetic trajectory exhausted; inspect actual failure instead of silently recovering');
  if(step===5||step===9)assert(messages.some(m=>Array.isArray(m.content)&&m.content.some((p:any)=>p.type==='image_url')),'Actual owned JPEGs must reach the next model call');
  const [name,args]=actions[step++];assert(tools.some(t=>t.name===name),'Missing required tool '+name);
  return{text:'Scripted offline mechanism check',calls:[{id:'controlled-'+step,name,arguments:JSON.stringify(args)}],usage:{inputTokens:0,outputTokens:0}};
 }};
}
