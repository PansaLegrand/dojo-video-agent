import {it,expect} from 'vitest';
import fs from 'node:fs/promises';import path from 'node:path';import os from 'node:os';
import {cloneSavedTrial,treeHashes} from '../evals/chart-workflow/saved';
it('copies immutable evidence exactly, rejects existing destinations and symbolic links',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'chart-copy-'));
 try{const source=path.join(root,'source'),copy=path.join(root,'copy');await fs.mkdir(path.join(source,'store'),{recursive:true});await fs.writeFile(path.join(source,'store/project.json'),'original state');const hashes=await cloneSavedTrial(source,copy);expect(await treeHashes(source)).toEqual(hashes);expect(await treeHashes(copy)).toEqual(hashes);await expect(cloneSavedTrial(source,copy)).rejects.toThrow(/must not exist/);await fs.writeFile(path.join(copy,'store/project.json'),'changed clone');expect(await treeHashes(source)).toEqual(hashes);await fs.symlink(path.join(source,'store/project.json'),path.join(source,'link'));await expect(cloneSavedTrial(source,path.join(root,'other'))).rejects.toThrow(/symlinks/);}finally{await fs.rm(root,{recursive:true,force:true})}
});
