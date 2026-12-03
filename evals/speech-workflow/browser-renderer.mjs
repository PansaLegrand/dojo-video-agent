/** Task-owned qualification renderer. Uses production offscreen capture and
 * receipt validation, never screenshots of a mocked candidate. No provider I/O. */
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
const hash=b=>createHash('sha256').update(b).digest('hex');
export async function createSpeechWorkflowRenderer({webRoot,files}) {
 const repo=path.resolve(webRoot),require=createRequire(path.join(repo,'package.json'));
 const {enginePackagePaths}=await import(pathToFileURL(path.join(repo,'scripts/lib/engine-package-paths.mjs')).href);
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'dojo-workflow-preview-'));
 let server,browser,closed=false;
 try {
  await fs.writeFile(path.join(root,'index.html'),'<script type="module" src="/main.ts"></script>');
  await fs.writeFile(path.join(root,'main.ts'),`import {compileVideoProjectDocument} from '${repo}/lib/video-project/compilation.ts';
import {fulfillProjectPreview} from '${repo}/lib/video-project/browser-output-host.ts';
import {createOwnedOutputCapture} from '${repo}/lib/video-project/visual-inspection-output-render.ts';
import {fulfillBrowserInspection} from '${repo}/lib/video-project/browser-host-requests-client.ts';
window.captureOwnedWorkflow = async (document,request,grant,sources) => {
 const scene=compileVideoProjectDocument(document,sources).scene;
 const capture=createOwnedOutputCapture(scene,request.renderHash);
 const value=await fulfillProjectPreview(request,grant,{getState:()=>({...request.snapshot,pendingCommands:0,interactionDrafts:0,renderHash:request.renderHash}),capture:capture.capture,disposeCapture:capture.dispose,loadSaved:async()=>null,persist:async()=>({})});
 return value.receipt;
};
window.captureOwnedSpeechSource = async (request,grant,url) => {
 const source=await (await fetch(url)).blob();
 return (await fulfillBrowserInspection(request,grant,{getSource:async()=>source,isCurrentSource:()=>true,loadSavedReceipt:async()=>null,submitReceipt:async()=>({})})).receipt;
};`);
  const {createServer}=await import(createRequire(require.resolve('vitest/package.json')).resolve('vite'));
  server=await createServer({root,publicDir:path.join(repo,'public'),configFile:false,define:{'process.env':'{}'},resolve:{alias:[{find:'mediabunny',replacement:path.join(repo,'node_modules/mediabunny/dist/modules/src/index.js')},...Object.entries(enginePackagePaths()).map(([find,values])=>({find,replacement:path.join(repo,values[0])})).sort((a,b)=>b.find.length-a.find.length),{find:'@',replacement:repo}]},server:{host:'127.0.0.1',port:0,hmr:false,watch:null,fs:{allow:[root,repo]}},logLevel:'error'});
  await server.listen();const origin=`http://127.0.0.1:${server.httpServer.address().port}`;
  const {chromium}=createRequire(path.resolve(repo,'../dojo-video-engine/tools/golden/package.json'))('playwright');
  browser=await chromium.launch({headless:true});const page=await browser.newPage();const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',async route=>{const u=new URL(route.request().url());if(u.origin!==origin)return route.abort();if(u.pathname.startsWith('/fixture/')){const f=files[Number(u.pathname.split('/').at(-1))];if(!f)return route.abort();return route.fulfill({path:f.path,contentType:f.name.endsWith('.mp4')?'video/mp4':'image/png'})}return route.continue()});
  await page.goto(origin);await page.waitForFunction(()=>window.captureOwnedWorkflow);
  const urls=Object.fromEntries(files.map((file,i)=>[file.assetId,origin+'/fixture/'+i]));
  return {
   async capture(document,request,grant,signal) {
    if(closed)throw Error('Qualification renderer closed');signal.throwIfAborted();
    for(const file of files)if(hash(await fs.readFile(file.path))!==file.sha256)throw Error('Frozen source bytes changed before candidate capture');
    const receipt=await page.evaluate(({document,request,grant,urls})=>window.captureOwnedWorkflow(document,request,grant,urls),{document,request,grant,urls});
    signal.throwIfAborted();if(errors.length)throw Error('Candidate render failed: '+errors.join('; '));return receipt;
   },
   async inspect(request,grant,signal){
    if(closed)throw Error('Qualification renderer closed');signal.throwIfAborted();
    const file=files.find(f=>f.assetId===request.source.sourceId);if(!file||hash(await fs.readFile(file.path))!==file.sha256)throw Error('Owned original source changed');
    const receipt=await page.evaluate(({request,grant,url})=>window.captureOwnedSpeechSource(request,grant,url),{request,grant,url:urls[file.assetId]});
    signal.throwIfAborted();if(errors.length)throw Error('Source inspection failed: '+errors.join('; '));return receipt;
   },
   async close(){if(closed)return;closed=true;await browser.close();await server.close();await fs.rm(root,{recursive:true,force:true});},
  };
 }catch(error){await browser?.close();await server?.close();await fs.rm(root,{recursive:true,force:true});throw error}
}
