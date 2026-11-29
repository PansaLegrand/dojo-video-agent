import { afterEach, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { attachEditDraftWorkspace, restoreEditDraftMessages, assertEditDraftRecoveryReceipt } from '../packages/agent-kit/src/draft-workspace';
import { assertFreshDraftInvocation } from '../packages/agent-kit/src/draft-invocation';
import { completionHash, createCompletionReceipt, restoreCompletionStateFromMessages, builtInSkills, createEditorHostTools } from '../packages/agent-kit/src/index';
import { AgentService } from '../apps/server/src/agent-service';
import { ProjectStore } from '../apps/server/src/store';
import { putLocalEditStageArtifact } from '../apps/server/src/edit-stage-store';
import type { LanguageModel } from '../packages/agent/src/types';

const hash = 'sha256:' + 'a'.repeat(64), signal = new AbortController().signal;
const requirements = [{ id:'title',kind:'item_present' as const,itemId:'title' }];
const command = (value:string) => ({ type:'set',target:{kind:'node',itemId:'title',nodeId:'title'},path:['style','color'],value });
function fixture() {
  let receiptHash='',claim=false,previewReject=false;
  const messages:any[]=[],expanded:any[]=[];
  const wrap=()=>attachEditDraftWorkspace<any>({ snapshotHash:hash, invalidateReview(){}, repairClaimed:()=>claim,
    ports:{inspect:async(edit)=>structuredClone(edit)}, tools:[
      {name:'review_edit',description:'Review',effect:'read',parameters:{type:'object',properties:{edit:{type:'object'},requirements:{type:'array'}}},execute:async(a:any)=>{
        expanded.push(structuredClone(a));const checks=[{id:'title',passed:true,message:'present'}];
        const receipt=await createCompletionReceipt({snapshotHash:hash,requirementsHash:await completionHash(requirements),commandsHash:await completionHash(a.edit.commands),compiledCommandsHash:await completionHash(a.edit.commands),previewHash:hash,checksHash:await completionHash(checks)});
        receiptHash=receipt.receiptHash;if(a.previewRepair)claim=true;
        return {kind:'observation',value:{completionPreflight:{version:1,snapshotHash:hash,requirements,requirementsHash:receipt.requirementsHash,status:'passed',checks,receipt,...(claim?{previewRepair:{}}:{})}}};
      }},
      {name:'request_project_preview',description:'Preview',effect:'read',parameters:{},execute:async()=>({kind:'observation',value:previewReject?{error:'Rejected preview request'}:{requestId:'owned-preview'}})},
      {name:'propose_edit',description:'Propose',effect:'read',parameters:{},execute:async()=>({kind:'terminal',result:{done:true}})},
    ] as any});
  let session=wrap();
  const call=async(name:string,args:any)=>{
    const id='call-'+messages.length;messages.push({role:'assistant',content:null,providerOutput:[{type:'reasoning',encrypted_content:'unchanged'}],tool_calls:[{id,function:{name,arguments:JSON.stringify(args)}}]});
    try{const result:any=await session.tools.find(t=>t.name===name)!.execute(args,signal);if(result.kind==='observation')messages.push({role:'tool',tool_call_id:id,content:JSON.stringify(result.value)});return result.value??result;}
    catch(error){messages.push({role:'tool',tool_call_id:id,content:JSON.stringify({error:String(error)})});throw error;}
  };
  return {call,messages,expanded,setPreviewReject(v:boolean){previewReject=v},get receiptHash(){return receiptHash},async restart(){session=wrap();return session.restoreDraftWorkspace(messages)}};
}
it('guards stale hashes, atomically rejects invalid splice batches, and copies caller-owned inputs',async()=>{
  const f=fixture(),commands=[command('blue')],created=await f.call('create_edit_draft',{summary:'title',commands}),ref=created.draftWorkspace.draft;
  commands[0].value='mutated caller input';
  await expect(f.call('patch_edit_draft',{draft:{...ref,hash:hash},changes:[{index:0,deleteCount:1,commands:[]}]})).rejects.toThrow(/stale|owned/);
  await expect(f.call('patch_edit_draft',{draft:ref,changes:[{index:0,deleteCount:1,commands:[command('green')]},{index:9,deleteCount:0,commands:[]}]})).rejects.toThrow(/index/);
  const inspected=await f.call('inspect_edit_draft',{draft:ref});expect(inspected.inspection.commands).toEqual([command('blue')]);
  const patched=await f.call('patch_edit_draft',{draft:ref,changes:[{index:0,deleteCount:1,commands:[command('green')]}]});
  expect(patched.draftWorkspace.draft.revision).toBe(1);await expect(f.call('inspect_edit_draft',{draft:ref})).rejects.toThrow(/stale/);
});
it('allows only one concurrent mutation against a draft revision',async()=>{
  const f=fixture(),ref=(await f.call('create_edit_draft',{summary:'title',commands:[command('blue')]})).draftWorkspace.draft;
  const results=await Promise.allSettled(['green','red'].map(value=>f.call('patch_edit_draft',{draft:ref,changes:[{index:0,deleteCount:1,commands:[command(value)]}]})));
  expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1);expect(results.filter(r=>r.status==='rejected')).toHaveLength(1);
});
it('invalidates old compact finalization and recovery after a patch, including restart',async()=>{
  const f=fixture(),ref=(await f.call('create_edit_draft',{summary:'title',commands:[command('blue')]})).draftWorkspace.draft;
  await f.call('review_edit',{draft:ref,requirements});const before=structuredClone(f.messages),receipt=f.receiptHash;
  const projected=await restoreEditDraftMessages(f.messages,hash);expect(f.messages).toEqual(before);
  expect((await restoreCompletionStateFromMessages(projected,hash,{retainSuccessfulEdit:true}))?.successfulEdit).toMatchObject({commands:[command('blue')]});
  await assertEditDraftRecoveryReceipt(f.messages,hash,receipt);
  await f.call('patch_edit_draft',{draft:ref,changes:[{index:0,deleteCount:1,commands:[command('green')]}]});
  const next=await f.restart();expect((await restoreCompletionStateFromMessages(next,hash,{retainSuccessfulEdit:true}))?.successfulReceipt).toBeUndefined();
  await expect(assertEditDraftRecoveryReceipt(f.messages,hash,receipt)).rejects.toThrow(/changed/);
  await expect(f.call('propose_edit',{reviewed:true,previewReport:{requestId:'old'}})).rejects.toThrow(/latest/);
  await expect(f.call('request_project_preview',{reviewed:true,frames:[0]})).rejects.toThrow(/latest/);
});
it('rejects changed checkpoints, foreign snapshot refs, and pending mutation recovery',async()=>{
  const f=fixture(),ref=(await f.call('create_edit_draft',{summary:'title',commands:[command('blue')]})).draftWorkspace.draft;
  await f.call('review_edit',{draft:ref,requirements});
  const tampered=structuredClone(f.messages),value=JSON.parse(tampered[1].content);value.draftWorkspace.commandCount=99;tampered[1].content=JSON.stringify(value);
  await expect(restoreEditDraftMessages(tampered,hash)).rejects.toThrow(/does not match/);
  await expect(restoreEditDraftMessages(f.messages,'sha256:'+'b'.repeat(64))).rejects.toThrow(/does not match/);
  const pending=[...f.messages,{role:'assistant',tool_calls:[{id:'pending',function:{name:'patch_edit_draft',arguments:JSON.stringify({draft:ref,changes:[]})}}]}];
  await expect(assertEditDraftRecoveryReceipt(pending,hash,f.receiptHash)).rejects.toThrow(/pending/);
});
it('does not lock a rejected preview but locks accepted prefixes and preserves the single repair claim',async()=>{
  const f=fixture();let ref=(await f.call('create_edit_draft',{summary:'title',commands:[command('blue')]})).draftWorkspace.draft;
  await f.call('review_edit',{draft:ref,requirements});f.setPreviewReject(true);await f.call('request_project_preview',{reviewed:true,frames:[0]});
  await f.restart();ref=(await f.call('patch_edit_draft',{draft:ref,changes:[{index:0,deleteCount:1,commands:[command('green')]}]})).draftWorkspace.draft;
  await f.call('review_edit',{draft:ref,requirements});f.setPreviewReject(false);await f.call('request_project_preview',{reviewed:true,frames:[0]});
  await expect(f.call('patch_edit_draft',{draft:ref,changes:[{index:0,deleteCount:1,commands:[]}]})).rejects.toThrow(/prefix/);
  await expect(f.call('create_edit_draft',{summary:'reset',commands:[]})).rejects.toThrow(/already owns/);
  await expect(f.call('review_edit',{edit:{outcome:'proposal',summary:'bypass',commands:[]}})).rejects.toThrow(/bypass/);
  ref=(await f.call('patch_edit_draft',{draft:ref,changes:[{index:1,deleteCount:0,commands:[command('red')]}]})).draftWorkspace.draft;
  await f.call('review_edit',{draft:ref,previewRepair:{mode:'append',requestId:'owned-preview',receiptHash:'a'.repeat(64),issues:[{frame:0,description:'repair'}]}});
  expect(f.expanded.at(-1).edit.commands).toEqual([command('red')]);
  await expect(f.call('patch_edit_draft',{draft:ref,changes:[{index:1,deleteCount:1,commands:[]}]})).rejects.toThrow(/claimed/);
  await expect(f.call('propose_edit',{reviewed:true,previewReport:{}})).rejects.toThrow(/latest/);
  await f.call('request_project_preview',{reviewed:true,frames:[0]});expect(await f.call('propose_edit',{reviewed:true,previewReport:{requestId:'second'}})).toMatchObject({kind:'terminal'});
});
it('fences fresh attempts after accepted or pending previews while allowing explicit rejected requests',async()=>{
  const f=fixture(),ref=(await f.call('create_edit_draft',{summary:'title',commands:[command('blue')]})).draftWorkspace.draft;
  await f.call('review_edit',{draft:ref,requirements});f.setPreviewReject(true);await f.call('request_project_preview',{reviewed:true,frames:[0]});
  await expect(assertFreshDraftInvocation(f.messages,hash)).resolves.toBeUndefined();
  const pending=[...f.messages,{role:'assistant',tool_calls:[{id:'waiting',function:{name:'request_project_preview',arguments:'{"reviewed":true}'}}]}];
  await expect(assertFreshDraftInvocation(pending,hash)).rejects.toThrow(/earlier stage/);
  f.setPreviewReject(false);await f.call('request_project_preview',{reviewed:true,frames:[0]});
  await expect(assertFreshDraftInvocation(f.messages,hash)).rejects.toThrow(/earlier stage/);
});

const roots:string[]=[];
afterEach(async()=>{await Promise.all(roots.splice(0).map(root=>rm(root,{recursive:true,force:true})));});
it.each([false,true])('local staged recovery requires the latest draft revision (patched=%s)',async(patched)=>{
  const staged=true;
  const root=await mkdtemp(path.join(os.tmpdir(),'dojo-draft-recovery-'));roots.push(root);const store=new ProjectStore(root);await store.init();
  const initial=await store.create('Draft recovery');await store.commit(initial.id,{operationId:'title',baseRevision:0,baseHash:initial.documentHash,commands:[{type:'addItem',item:{id:'title',name:'Title',trackId:'visual',node:{id:'title',type:'text',text:'Hello',from:0,duration:90,style:{fontSize:40,color:'#ffffff'}}}}]});
  const project=await store.read(initial.id);let calls=0;
  const model:LanguageModel={identity:'offline-draft-recovery',complete:async(messages)=>{
    const step=calls++,index=staged?step-1:step;
    const tool=(name:string,args:unknown)=>({text:'',calls:[{id:'call-'+step,name,arguments:JSON.stringify(args)}],usage:{inputTokens:100,outputTokens:30}});
    if(staged&&step===0)return tool('plan_edit_stages',{requirements,captionPairs:[]});
    let ref:any;for(const message of messages)if(message.role==='tool'&&typeof message.content==='string'){const value=JSON.parse(message.content);if(value.draftWorkspace)ref=value.draftWorkspace.draft;}
    if(index===0)return tool('create_edit_draft',{summary:'Blue title',commands:[command('#2563eb')]});
    if(index===1)return tool('review_edit',{draft:ref,requirements});
    if(index===2&&patched)return tool('patch_edit_draft',{draft:ref,changes:[{index:0,deleteCount:1,commands:[command('#16a34a')]}]});
    throw Error('HTTP 429 synthetic provider fence');
  }};
  const agent=new AgentService(store,model,builtInSkills(),undefined,'direct',undefined,'local-editor-v14',{visualReview:true,browser:{tools:()=>createEditorHostTools({profile:'local-editor-v14',ports:{request_project_preview:async()=>{throw Error('No preview in stale-review recovery test')}}}),model:(_p,_r,model)=>model,previewEvidence:async()=>{throw Error('No preview receipt in stale-review recovery test')},cancel:async()=>{}}});
  const started=await agent.start(project.id,{operationId:'draft',instruction:'Make the title blue',baseRevision:project.revision,baseHash:project.documentHash,scope:{kind:'project'},context:{selectedItemIds:['title'],playheadFrame:0}});
  for(let n=0;n<500;n++){const p=await store.read(project.id);if(p.runs.find(r=>r.id===started.run.id)?.status==='failed')break;await new Promise(resolve=>setTimeout(resolve,10));}
  let current=await store.read(project.id);expect(current.runs.find(r=>r.id===started.run.id)?.status).toBe('failed');
  if(staged)await store.transaction(project.id,async p=>{const stage=p.editStagePlans![started.run.id],ref=stage.lastReviews!.assemble,review:any=stage.artifacts[ref.id].value;expect(review.receipt).toBeDefined();stage.savedCandidateRef=await putLocalEditStageArtifact(stage,'verification',{kind:'final-candidate',edit:review.edit,completion:{requirements:review.requirements,receipt:review.receipt}})});
  const before=calls;const recover=agent.recoverReviewedEdit(project.id,started.run.id,{operationId:'recover',baseRevision:project.revision,baseHash:project.documentHash});
  if(patched)await expect(recover).rejects.toThrow(/latest review|draft changed|No passing/);
  else{const result=await recover;expect(result.run.status).toBe('awaiting_review');expect(result.run.proposal?.commands).toEqual([command('#2563eb')]);}
  expect(calls).toBe(before);current=await store.read(project.id);expect(current.documentHash).toBe(project.documentHash);expect(current.runs).toHaveLength(patched?1:2);
});
