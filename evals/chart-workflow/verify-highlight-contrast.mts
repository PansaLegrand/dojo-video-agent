/** Offline regression of the observed line-on-highlight collision. The bad
 * candidate reproduces the old default; the fixed candidate uses current
 * prepare_chart_update without a requested color. No paid candidate is changed. */
import fs from 'node:fs/promises';import path from 'node:path';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {execFileSync} from 'node:child_process';import {createHash} from 'node:crypto';
import {createVideoProjectDocument,hashVideoProjectDocument} from '../../packages/core/src/lib/video-project/document';
import {compileNativeAgentResult} from '../../packages/core/src/lib/video-project/agent-runtime';
import {executeVideoProjectCommands} from '../../packages/core/src/lib/video-project/commands';
import {prepareNativeChart,prepareNativeChartUpdate} from '../../packages/core/src/lib/video-project/chart-authoring';
import {chartBrief,manualColor} from './fixtures';import {observeChart,gradeChartTurn,allChartNodes} from './grade';
const option=(name:string,fallback:string)=>{const i=process.argv.indexOf(name);return i<0?fallback:process.argv[i+1]};
const agent=process.cwd(),web=path.resolve('../dojo-video-web'),root=path.resolve(option('--output','test-results/chart-highlight-contrast-'+Date.now()));
await fs.mkdir(root,{recursive:true,mode:0o700});const save=(file:string,value:unknown)=>fs.writeFile(path.join(root,file),JSON.stringify(value,null,2)+'\n',{flag:'wx',mode:0o600});
const manifest=path.join(root,'fixtures.json');await save('fixtures.json',{version:1,files:[]});
const sharp=createRequire(path.join(web,'package.json'))('sharp');
const palettes=[{name:'observed-cream',palette:{background:'#F4F1E7',text:'#173D35',bars:'#297565',line:'#D86B45',axis:'#A7B4AA'}},{name:'default-dark',palette:{background:'#101820',text:'#ffffff',bars:'#f4a58a',line:'#7de0d3',axis:'#82919a'}}];
const reports:any[]=[];const sourceCommits=Object.fromEntries([['agent',agent],['web',web]].map(([name,cwd])=>[name,execFileSync('git',['rev-parse','HEAD'],{cwd,encoding:'utf8'}).trim()]));
const workingTrees=Object.fromEntries([['agent',agent],['web',web]].map(([name,cwd])=>[name,{commit:sourceCommits[name],dirty:!!execFileSync('git',['status','--porcelain'],{cwd,encoding:'utf8'}).trim()}]));
const sourceFiles=[path.join(agent,'packages/core/src/lib/video-project/chart-authoring.ts'),path.join(agent,'evals/chart-workflow/grade.ts'),path.join(agent,'evals/chart-workflow/verify-highlight-contrast.mts'),path.join(web,'scripts/render-workflow-qualification.mjs')];
const sourceHashes=Object.fromEntries(await Promise.all(sourceFiles.map(async file=>[file,createHash('sha256').update(await fs.readFile(file)).digest('hex')])));
function imageSample(image:any,x:number,y:number){const xx=Math.max(0,Math.min(image.info.width-1,Math.round(x))),yy=Math.max(0,Math.min(image.info.height-1,Math.round(y))),i=(yy*image.info.width+xx)*image.info.channels;return [...image.data.subarray(i,i+3)] as number[]}
const difference=(a:number[],b:number[])=>Math.hypot(...a.map((v,i)=>v-b[i]));
for(const variant of palettes){
 const document=createVideoProjectDocument({width:960,height:540,fps:30,durationInFrames:240,backgroundColor:variant.palette.background});
 const request={contract:'video-project-commands' as const,version:1 as const,baseRevision:0,baseHash:await hashVideoProjectDocument(document),document,context:{selectedItemIds:[],playheadFrame:0},authoring:{version:1 as const,scope:{kind:'project' as const},chartAuthoring:'shared-v1' as const}};
 const prepared=await prepareNativeChart(request,{itemId:'chart',trackId:'visual',title:chartBrief.title,unit:'thousands',domain:{min:0,max:40},data:chartBrief.values.map((value,i)=>({key:'w'+(i+1),label:chartBrief.labels[i],value})),from:0,duration:240,barRevealFrames:60,lineRevealFrames:20,palette:variant.palette});
 const compiled=await compileNativeAgentResult(request,{summary:'Prepare diagnostic chart',outcome:'proposal',commands:prepared.commands});assert(compiled.proposal);
 let before=executeVideoProjectCommands(document,compiled.proposal.commands).document;
 const manual={itemId:'chart',nodeId:prepared.roles.points[0].label};
 before=executeVideoProjectCommands(before,[{type:'set',target:{kind:'node',...manual},path:['text'],value:'Week one'},{type:'set',target:{kind:'node',...manual},path:['style','color'],value:manualColor}]).document;
 const nextRequest={...request,document:before,baseRevision:1,baseHash:await hashVideoProjectDocument(before)};
 const update=await prepareNativeChartUpdate(nextRequest,{itemId:'chart',highlightKey:'w3',barRevealFrames:90});
 const fixed=executeVideoProjectCommands(before,update.commands).document;
 const bad=structuredClone(fixed);for(const role of [prepared.roles.points[2].bar,prepared.roles.points[2].marker])allChartNodes(bad).find(row=>row.node.id===role)!.node.style.fill=variant.palette.line;
 const structural=gradeChartTurn({brief:chartBrief,turn:2,before,after:fixed,manual});assert(structural.passed,JSON.stringify(structural.checks.filter(c=>!c.passed)));
 const observations:any={};
 for(const [kind,candidate]of [['old-collision',bad],['checked-default',fixed]] as const){
  const filename=variant.name+'-'+kind+'.json';await save(filename,candidate);
  const render=path.join(root,variant.name+'-'+kind);execFileSync(process.execPath,[path.join(web,'scripts/render-workflow-qualification.mjs'),path.join(root,filename),manifest,render],{cwd:web,stdio:['ignore','pipe','pipe'],timeout:300000,maxBuffer:8*1024*1024});
  const rendered=JSON.parse(await fs.readFile(path.join(render,'report.json'),'utf8'));assert(rendered.passed);
  const image=await sharp(path.join(render,'ending.png')).raw().toBuffer({resolveWithObject:true}),observed=observeChart(candidate,chartBrief,['Week one',...chartBrief.labels.slice(1)]);assert(observed.passed);
  const points=observed.points!,bar=observed.barBounds![2],peak=points[2];const samples=[];
  for(const adjacent of [points[1],points[3]]){
   const dx=Math.sign(adjacent.x-peak.x)*Math.min(bar.width*.3,Math.abs(adjacent.x-peak.x)*.1),x=peak.x+dx,y=peak.y+(adjacent.y-peak.y)*dx/(adjacent.x-peak.x);
   assert(x>bar.x+3&&x<bar.x+bar.width-3&&y>bar.y+2&&y+10<bar.y+bar.height,'Sample must be inside highlighted bar and away from marker');
   const background=imageSample(image,x,y+10);let contrast=0;
   for(let yy=-1;yy<=1;yy++)for(let xx=-1;xx<=1;xx++)contrast=Math.max(contrast,difference(imageSample(image,x+xx,y+yy),background));
   samples.push({x,y,barPixel:background,lineContrast:contrast});
  }
  const barPixel=imageSample(image,peak.x,bar.y+bar.height-12),backgroundPixel=imageSample(image,bar.x+bar.width+12,bar.y+bar.height-12);
  observations[kind]={lineVisible:samples.every(s=>s.lineContrast>=40),samples,barBackgroundContrast:difference(barPixel,backgroundPixel),barPixel,backgroundPixel,exportSha256:rendered.fileSha256,endingSha256:createHash('sha256').update(await fs.readFile(path.join(render,'ending.png'))).digest('hex')};
 }
 assert(!observations['old-collision'].lineVisible,'The old same-paint collision must remain a failing image');
 assert(observations['checked-default'].lineVisible,'New default must leave both crossing line segments visible');
 assert(observations['checked-default'].barBackgroundContrast>=40,'Highlighted bar must remain visible against the chart background');
 const report={variant:variant.name,palette:variant.palette,selectedColor:update.commands.flatMap(c=>c.type==='set'&&c.target.kind==='node'&&c.target.nodeId===prepared.roles.points[2].bar?[c.value]:[])[0],sourceCommits,workingTrees,sourceHashes,structural,observations,passed:true,providerRequests:0,scope:'Actual decoded export regression; deliberately reproduced old collision and current helper default. No live output repaired or regraded.'};
 reports.push(report);await save(variant.name+'-report.json',report);console.log(JSON.stringify({variant:variant.name,passed:true,selectedColor:report.selectedColor,lineContrasts:observations['checked-default'].samples.map((s:any)=>s.lineContrast)}));
}
await save('report.json',{passed:true,providerRequests:0,reports});
