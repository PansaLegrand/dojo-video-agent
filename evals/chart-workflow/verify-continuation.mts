/** No network provider: restart the saved creation clone, then script only turn 2. */
import fs from 'node:fs/promises';import path from 'node:path';import assert from 'node:assert/strict';import {execFileSync} from 'node:child_process';
import {readSavedChartTurn,cloneSavedTrial,treeHashes} from './saved';
import {createOpenSourceCreativeSession} from '../agent/creative-runner';
import {fixturePreviewHost} from '../workflow-reliability/preview-host.mjs';
import {syntheticChartModel} from './synthetic';
import {observeChart,allChartNodes,nodeText,gradeChartTurnV2} from './grade';
import {manualColor} from './fixtures';
import {hashVideoProjectDocument} from '../../packages/core/src/lib/video-project/document';
import {createHash} from 'node:crypto';
const root=path.resolve('test-results/chart-workflow-r38-2026-11-30/live'),id='contrast-v1-chart-open-source-2';
assert(!process.argv.includes('--live'),'Scripted restart proof cannot use a live provider');
const saved=await readSavedChartTurn(root,id,1),out=path.resolve(`test-results/chart-continuation-offline-${Date.now()}`),source=path.join(root,id),web=path.resolve('../dojo-video-web');
const original=await cloneSavedTrial(source,out),projectFile=(await fs.readdir(path.join(out,'store/projects')))[0],initial=JSON.parse(await fs.readFile(path.join(out,'store/projects',projectFile),'utf8'));
const preview=fixturePreviewHost([],path.join(out,'continuation-previews'),{webRoot:web}),trace:any[]=[];
const script=syntheticChartModel(saved.fixture,2);
const model={identity:script.identity,async complete(...args:Parameters<typeof script.complete>){const reply=await script.complete(...args);for(const call of reply.calls??[])if(call.name==='prepare_chart_update'){const params=JSON.parse(call.arguments);params.highlightKey='W3';call.arguments=JSON.stringify(params)}const images=args[0].flatMap(m=>Array.isArray(m.content)?m.content:[]).filter((p:any)=>p.type==='image_url');trace.push({calls:reply.calls,text:reply.text,imageHashes:images.map((p:any)=>createHash('sha256').update(Buffer.from(p.image_url.url.split(',')[1],'base64')).digest('hex'))});return reply}};
const session=await createOpenSourceCreativeSession({scenario:{id:'scripted-saved-creation-restart',document:saved.document},directory:path.join(out,'store'),model,skillsDirectory:path.resolve('skills'),useCurrentLocalCatalog:true,candidateAuthoring:true,resume:{projectId:initial.id,revision:initial.revision,documentHash:initial.documentHash,completedTurn:1,runId:initial.runs[0].id,initialHistory:saved.result.history},browserFactory:store=>preview.local(store),signal:AbortSignal.timeout(300000)});
try{
 const observed=observeChart(saved.document,saved.fixture.brief),label=allChartNodes(saved.document).find(row=>row.node.id===observed.labelIds![0]&&nodeText(row.node)==='W1')!;assert(label);const manual={itemId:label.item.id,nodeId:label.node.id};
 const before=(await session.manualEdit([{type:'set',target:{kind:'node',...manual},path:['text'],value:'Week one'},{type:'set',target:{kind:'node',...manual},path:['style','color'],value:manualColor}])).document;
 const result=await session.run(saved.fixture.prompts[1],2),grade=gradeChartTurnV2({brief:saved.fixture.brief,turn:2,before,after:result.document,manual,previews:preview.records(),trace});assert(grade.passed,JSON.stringify(grade.checks.filter(c=>!c.passed)));assert.equal(await hashVideoProjectDocument(result.document),preview.records().at(-1)!.request.renderHash);
 const td=path.join(out,'scripted-turn-2');await fs.mkdir(td);for(const[name,value]of Object.entries({document:result.document,scene:result.scene,result,grade,trace}))await fs.writeFile(path.join(td,name+'.json'),JSON.stringify(value,null,2)+'\n',{flag:'wx'});
 const fixture=path.join(out,'render-fixture.json');await fs.writeFile(fixture,JSON.stringify({version:1,files:[]}));execFileSync(process.execPath,[path.join(web,'scripts/render-workflow-qualification.mjs'),path.join(td,'document.json'),fixture,path.join(td,'render'),path.join(td,'scene.json')],{cwd:web,stdio:['ignore','pipe','pipe'],timeout:300000});
 const after=JSON.parse(await fs.readFile(path.join(out,'store/projects',projectFile),'utf8'));assert.equal(after.runs.length,2);assert.deepEqual(after.runs[0],initial.runs[0]);assert.deepEqual(after.messages.slice(0,initial.messages.length),initial.messages);for(const [key,value]of Object.entries(initial.editStagePlans??{}))assert.deepEqual(after.editStagePlans[key],value);assert.deepEqual(await treeHashes(source),original);
 const report={passed:true,mode:'scripted-saved-state-continuation',providerRequests:0,modelCalls:trace.length,originalTrial:id,originalTree:original,originalProjectId:initial.id,originalRunId:initial.runs[0].id,initialRevision:initial.revision,finalRevision:after.revision,originalEvidenceUnchanged:true,priorRunAndHistoryUnchanged:true,originalCreationReused:true,grade,export:JSON.parse(await fs.readFile(path.join(td,'render/report.json'),'utf8')),limitations:'Scripted restart and export proof; no independent visual model call and no actual-model qualification'};
 await fs.writeFile(path.join(out,'continuation-proof.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify({report:path.join(out,'continuation-proof.json'),passed:true,providerRequests:0}));
}finally{await session.close();await preview.close()}
