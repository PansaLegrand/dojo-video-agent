import {it,expect} from 'vitest';
import {createVideoProjectDocument,hashVideoProjectDocument} from '../packages/core/src/lib/video-project/document';
import {executeVideoProjectCommands} from '../packages/core/src/lib/video-project/commands';
import {captionSourceCommands} from '../packages/core/src/lib/video-project/semantic';
import {nativeSpeechRequiresPreview} from '../packages/core/src/lib/video-project/speech-preview';
import {createVideoToolset} from '../packages/agent/src/tools';
import {builtInSkills} from '../packages/agent-kit/src/index';
async function fixture(){
 let document=createVideoProjectDocument({width:960,height:540,fps:30,durationInFrames:90});
 document.assets.v={id:'v',name:'Speech',type:'video',source:'local',durationSeconds:3};
 document.sources.v={assetId:'v',revision:'r1'};
 document.evidence.e={id:'e',sourceAssetId:'v',sourceRevision:'r1',transcriptHash:'genuine-fixture',language:'en',text:'Hello uh world',words:[{id:'a',text:'Hello',startMs:100,endMs:300},{id:'b',text:'uh',startMs:820,endMs:900},{id:'c',text:'world',startMs:1200,endMs:1600}]};
 document.items=[{id:'clip',name:'Speech',trackId:'visual',node:{id:'clip',type:'video',assetId:'v',from:0,duration:90,style:{width:960,height:540}}}];
 document=executeVideoProjectCommands(document,captionSourceCommands(document,{sourceItemId:'clip',evidenceId:'e',itemId:'captions',trackId:'visual',phraseSafe:true})).document;
 const request={contract:'video-project-commands' as const,version:1 as const,baseRevision:0,baseHash:await hashVideoProjectDocument(document),document,instruction:'Make the requested visual change.',context:{selectedItemIds:[],playheadFrame:0},authoring:{version:1 as const,scope:{kind:'project' as const},draftWorkspace:'owned-v1' as const,speechCompletion:'source-fragments-v1' as const,speechAuthoring:'source-plan-v1' as const,speechPreview:'owned-v1' as const}};
 return {document,request};
}
const edit=(commands:unknown[])=>({outcome:'proposal',summary:'Adjust speech layout',commands});
it('requires owned preview for source/caption appearance and source cuts but retains direct cue wording and legacy behavior',async()=>{
 const {request,document}=await fixture();
 const cue=document.items.find(i=>i.id==='captions')!.caption!.cues[0];
 const text=edit([{type:'set',target:{kind:'cue',itemId:'captions',cueId:cue.id},path:['text'],value:cue.text+'!'}]);
 expect(await nativeSpeechRequiresPreview(request,text)).toBe(false);
 const visual=edit([{type:'set',target:{kind:'node',itemId:'captions',nodeId:'captions'},path:['style','color'],value:'#86DAD6'}]);
 expect(await nativeSpeechRequiresPreview(request,visual)).toBe(true);
 expect(await nativeSpeechRequiresPreview({...request,authoring:{...request.authoring,speechPreview:undefined}},visual)).toBe(false);
 expect(await nativeSpeechRequiresPreview(request,edit([{type:'set',target:{kind:'node',itemId:'clip',nodeId:'clip'},path:['style','width'],value:640}]))).toBe(true);
 const withoutCaptions=structuredClone(document);withoutCaptions.items=withoutCaptions.items.filter(i=>!i.caption);
 expect(await nativeSpeechRequiresPreview({...request,document:withoutCaptions,baseHash:await hashVideoProjectDocument(withoutCaptions)},edit([{type:'cutSpeech',sourceItemId:'clip',evidenceId:'e',wordIds:['b'],mode:'remove'}]))).toBe(true);
});
it('planning cannot finalize a visual speech change without first using an owned preview stage',async()=>{
 const {request}=await fixture();
 const unavailable=async()=>{throw Error('Not expected to leave planning in this test');};
 const tools=createVideoToolset(request,builtInSkills(),[],{profile:'local-editor-v14',agentKitVersion:'0.2.12',stages:{phase:'planning',generalEditing:true,deriveCaptionPlan:true,preparedCommands:false,planEditStages:unavailable,saveCaptionBatch:unavailable,readEditArtifact:async()=>null,resolvePreparedEdit:async raw=>raw}}).tools;
 const review=tools.find(t=>t.name==='review_edit')!;
 const result=await review.execute({requirements:[{id:'captions',kind:'item_present',itemId:'captions'}],edit:edit([{type:'set',target:{kind:'node',itemId:'captions',nodeId:'captions'},path:['style','fontSize'],value:30}])},new AbortController().signal);
 expect(result).toMatchObject({kind:'observation',value:{completionPreflight:{status:'failed',checks:[{passed:false,message:expect.stringMatching(/speech edit needs an owned preview/)}]}}});
 expect((result as any).value.completionPreflight.receipt).toBeUndefined();
});
