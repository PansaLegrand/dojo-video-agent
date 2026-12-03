import {it,expect} from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {execFileSync} from 'node:child_process';
import {isSpeechNonProductSourcePath} from '../evals/speech-workflow/source-path-policy';
import {captureLocalSpeechReplayPolicy,resolveSpeechHostProducts} from '../evals/speech-workflow/host-identity';
import {sameSpeechProduct,assertFreshSpeechCandidate} from '../evals/speech-workflow/selection';

it('adds only exact root README.md and AGENTS.md documentation exceptions',()=>{
 for(const file of ['README.md','AGENTS.md','Open-Source.md','docs/agent-system.md','evals/speech-workflow/run.mts','tests/speech-source-path-policy.test.ts','tsconfig.workflow-qualification.json'])expect(isSpeechNonProductSourcePath(file),file).toBe(true);
 for(const file of ['packages/agent-kit/README.md','skills/AGENTS.md','skills/speech-editing.md','prompts/README.md','README.mdx','AGENTS.md.ts','README.md/commands','config/engine-release.json','packages/agent/src/loop.ts'])expect(isSpeechNonProductSourcePath(file),file).toBe(false);
});
it('preserves both host identities across actual committed root-doc edits but rejects runtime and model-input changes',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'speech-doc-policy-'));
 const git=(...args:string[])=>execFileSync('git',['-C',root,...args],{encoding:'utf8'}).trim();
 const commit=()=>{git('add','.');git('-c','user.name=Evaluation Test','-c','user.email=eval@example.invalid','commit','-qm','fixture');return git('rev-parse','HEAD')};
 try{
  const toolFile='packages/agent/src/tools.ts',policy=await captureLocalSpeechReplayPolicy({boundedAuthoring:true});
  await fs.mkdir(path.join(root,path.dirname(toolFile)),{recursive:true});await fs.writeFile(path.join(root,toolFile),await fs.readFile(toolFile));
  await fs.writeFile(path.join(root,'README.md'),'Old coding documentation\n');await fs.writeFile(path.join(root,'AGENTS.md'),'Old coding instructions\n');git('init','-q');const before=commit();
  await fs.writeFile(path.join(root,'README.md'),'Updated product documentation\n');await fs.writeFile(path.join(root,'AGENTS.md'),'Updated coding instructions\n');const after=commit();
  const record=(sha:string)=>({sources:[{root,commit:sha,dirty:false,files:[toolFile,'README.md','AGENTS.md']}],runtimeHashes:{sdk:'unchanged'},speechContext:'retained-neighbors-v1',graphicsSchemaReading:'bounded-v1',repairContext:'bounded-v3',localSpeechReplayPolicy:policy});
  for(const host of ['open-source','commercial-web'] as const){
   const compared=await resolveSpeechHostProducts(record(before),record(after),{host,root,ledger:{trials:[]},priorCohortId:'old'});
   expect(sameSpeechProduct(compared.before,compared.after,host)).toBe(true);
   expect(()=>assertFreshSpeechCandidate(compared.before,compared.after,true,host)).toThrow(/Evaluator-only/);
   expect(sameSpeechProduct(compared.before,{...compared.after,runtimeHashes:{sdk:'changed'}},host)).toBe(false);
   expect(sameSpeechProduct(compared.before,{...compared.after,localSpeechReplayPolicy:{...policy,modelInputSha256:'a'.repeat(64)}},host)).toBe(false);
  }
  await fs.mkdir(path.join(root,'skills'),{recursive:true});await fs.writeFile(path.join(root,'skills/AGENTS.md'),'Actual model-facing instructions\n');const modelChange=commit();
  for(const host of ['open-source','commercial-web'] as const){const compared=await resolveSpeechHostProducts(record(after),record(modelChange),{host,root,ledger:{trials:[]},priorCohortId:'old'});expect(sameSpeechProduct(compared.before,compared.after,host)).toBe(false);}
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
