import {it,expect} from 'vitest';
import fs from 'node:fs/promises';import path from 'node:path';import os from 'node:os';
import {cloneSavedTrial,treeHashes,retainChartRegrade,fileHash} from '../evals/chart-workflow/saved';
it('copies immutable evidence exactly, rejects existing destinations and symbolic links',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'chart-copy-'));
 try{const source=path.join(root,'source'),copy=path.join(root,'copy');await fs.mkdir(path.join(source,'store'),{recursive:true});await fs.writeFile(path.join(source,'store/project.json'),'original state');const hashes=await cloneSavedTrial(source,copy);expect(await treeHashes(source)).toEqual(hashes);expect(await treeHashes(copy)).toEqual(hashes);await expect(cloneSavedTrial(source,copy)).rejects.toThrow(/must not exist/);await fs.writeFile(path.join(copy,'store/project.json'),'changed clone');expect(await treeHashes(source)).toEqual(hashes);await fs.symlink(path.join(source,'store/project.json'),path.join(source,'link'));await expect(cloneSavedTrial(source,path.join(root,'other'))).rejects.toThrow(/symlinks/);}finally{await fs.rm(root,{recursive:true,force:true})}
});

it('reuses immutable JSON regrades across utility-only commits and rejects changed assessment or false provenance',async()=>{
 const {execFileSync}=await import('node:child_process');
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'chart-regrade-'));
 try{
  const git=(...args:string[])=>execFileSync('git',['-C',root,...args],{encoding:'utf8'}).trim();
  git('init','-q');await fs.mkdir(path.join(root,'evals/chart-workflow'),{recursive:true});
  const utility=path.join(root,'evals/chart-workflow/saved.ts');await fs.writeFile(utility,'original evaluator utility\n');git('add','.');git('-c','user.name=Eval Test','-c','user.email=eval@example.invalid','commit','-qm','original');
  const firstCommit=git('rev-parse','HEAD'),file=path.join(root,'report.json');
  const report={version:'natural-chart-v2',graderSourceCommit:firstCommit,utilitySha256:fileHash(await fs.readFile(utility)),graderSha256:'unchanged-grader',originalHashes:{'document.json':'original'},grade:{passed:true,checks:[{id:'geometry',detail:{strokeWidth:undefined,fill:'teal'},passed:true}]}};
  await retainChartRegrade(file,report,root);const originalBytes=await fs.readFile(file,'utf8');
  // Exact repeat must account for undefined fields omitted by JSON serialization.
  await retainChartRegrade(file,report,root);
  await fs.writeFile(utility,'fixed evaluator utility\n');git('add','evals/chart-workflow/saved.ts');git('-c','user.name=Eval Test','-c','user.email=eval@example.invalid','commit','-qm','utility-only');
  const next={...report,graderSourceCommit:git('rev-parse','HEAD'),utilitySha256:fileHash(await fs.readFile(utility))};
  await retainChartRegrade(file,next,root);await retainChartRegrade(file,next,root);expect(await fs.readFile(file,'utf8')).toBe(originalBytes);
  await expect(retainChartRegrade(file,{...next,grade:{...next.grade,passed:false}},root)).rejects.toThrow(/differs/);
  await expect(retainChartRegrade(file,{...next,originalHashes:{'document.json':'changed'}},root)).rejects.toThrow(/differs/);
  await fs.writeFile(file,JSON.stringify({...JSON.parse(originalBytes),utilitySha256:'forged'}));await expect(retainChartRegrade(file,next,root)).rejects.toThrow(/committed source/);
 }finally{await fs.rm(root,{recursive:true,force:true})}
});
