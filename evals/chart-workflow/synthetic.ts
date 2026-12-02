import assert from 'node:assert/strict';
import type {LanguageModel} from '../../packages/agent/src/types';
import type {chartFixture} from './fixtures';
/** Scripted mechanics proof only. Live authoring never receives these actions,
 * role IDs, expected commands or oracle results. */
export function syntheticChartModel(f:ReturnType<typeof chartFixture>,turn:1|2):LanguageModel {
 let step=0;const itemId='weekly-signups';
 const requirements=[{id:'chart-preserved',kind:'item_present',itemId},{id:'duration',kind:'property',target:{kind:'format'},path:['durationInFrames'],equals:240}];
 return {identity:'scripted-natural-chart-mechanics-v1',complete:async(messages,tools)=>{
  const values=messages.filter(m=>m.role==='tool'&&typeof m.content==='string').map(m=>{try{return JSON.parse(m.content as string)}catch{return{}}});
  const draft=values.map(v=>v.draftWorkspace?.draft).filter(Boolean).at(-1);
  const prepared=values.filter(v=>Array.isArray(v.commands)).at(-1)?.commands;
  const preview=values.map(v=>v.visualInput).filter(v=>v?.requestRef?.kind==='project-preview').at(-1);
  const actions:Array<[string,unknown]>=turn===1?[
   ['plan_edit_stages',{requirements,captionPairs:[]}],
   ['prepare_chart',{itemId,trackId:'visual',title:f.brief.title,unit:'thousands',domain:{min:0,max:40},data:f.brief.labels.map((label,i)=>({key:'w'+(i+1),label,value:f.brief.values[i]})),from:0,duration:240,barRevealFrames:24,lineRevealFrames:15}],
   ['create_edit_draft',{summary:'Prepare the complete editable shared chart',commands:prepared}],
   ['inspect_chart',{itemId,draft}],
   ['review_edit',{draft,requirements}],
   ['request_project_preview',{reviewed:true,frames:[0,45,239]}],
   ['propose_edit',{reviewed:true,previewReport:{requestId:preview?.requestRef.id,receiptHash:preview?.receiptHash,issues:[]}}],
  ]:[
   ['inspect_chart',{itemId}],
   ['plan_edit_stages',{requirements,captionPairs:[]}],
   ['prepare_chart_update',{itemId,highlightKey:'w3',highlightColor:'#facc15',barRevealFrames:60}],
   ['create_edit_draft',{summary:'Highlight W3 and retime the bar reveal while preserving manual edits',commands:prepared}],
   ['inspect_chart',{itemId,draft}],
   ['review_edit',{draft,requirements}],
   ['request_project_preview',{reviewed:true,frames:[0,75,239]}],
   ['propose_edit',{reviewed:true,previewReport:{requestId:preview?.requestRef.id,receiptHash:preview?.receiptHash,issues:[]}}],
  ];
  assert(step<actions.length,'Scripted chart trajectory exhausted; preserve the failure instead of repairing silently');
  const[name,args]=actions[step++];assert(tools.some(t=>t.name===name),'Missing chart tool '+name);
  if(name==='create_edit_draft')assert(prepared?.length,'Chart helper must return actual commands');
  if(name==='propose_edit')assert(messages.some(m=>Array.isArray(m.content)&&m.content.some((p:any)=>p.type==='image_url')),'Actual owned preview pixels must reach finalization');
  return{text:'Scripted offline chart mechanics verification',calls:[{id:`scripted-chart-${turn}-${step}`,name,arguments:JSON.stringify(args)}],usage:{inputTokens:0,outputTokens:0}};
 }};
}
