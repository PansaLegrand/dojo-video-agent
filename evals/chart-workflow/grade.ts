import {auditSettledChartReading} from './settled-reading';
import {compileDisplayList,evaluateScene,layoutScene,transformLayoutRect,parseColor} from '@dojo-video-engine/core';
import {compileVideoProjectDocument} from '../../packages/core/src/lib/video-project/compilation';
import {bundledEditorFontMetadata} from '../../packages/core/src/lib/editor/fonts';
import {canonicalSerialize} from '../../packages/core/src/lib/video-project/document';
import type {chartBrief} from './fixtures';
export type ChartBrief={width:number;height:number;fps:number;frames:number;title:string;units:string;labels:readonly string[];values:readonly number[]};
export const allChartNodes=(d:any)=>{const rows:any[]=[];const visit=(node:any,item:any)=>{rows.push({node,item});for(const child of node.children??[])visit(child,item)};for(const item of d.items)visit(item.node,item);return rows};
export const nodeText=(n:any)=>n.text??n.runs?.map((r:any)=>r.text).join('')??'';
const same=(a:any,b:any)=>canonicalSerialize(a)===canonicalSerialize(b);
const area=(r:any)=>Math.max(0,r.width)*Math.max(0,r.height);
const intersection=(a:any,b:any)=>({x:Math.max(a.x,b.x),y:Math.max(a.y,b.y),width:Math.max(0,Math.min(a.x+a.width,b.x+b.width)-Math.max(a.x,b.x)),height:Math.max(0,Math.min(a.y+a.height,b.y+b.height)-Math.max(a.y,b.y))});
const center=(r:any)=>r.x+r.width/2;
const world=(m:any,p:any)=>({x:m.a*p.x+m.c*p.y+m.e,y:m.b*p.x+m.d*p.y+m.f});
/** Bounded independent reader for an explicitly straight SVG path. Curves and
 * disconnected subpaths are not silently approximated into data lines. */
function straightPath(d:string){
 if(d.length>20000)return null;
 const tokens=d.match(/[MmLlHhVv]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g)??[];
 if(tokens.join('')!==d.replace(/[\s,]/g,''))return null;
 let i=0,command='',x=0,y=0;const points:Array<{x:number;y:number}>=[];
 while(i<tokens.length){
  if(/^[MLHV]$/i.test(tokens[i]))command=tokens[i++];
  const upper=command.toUpperCase(),relative=command!==upper;
  if(!command||!points.length&&upper!=='M'||upper==='M'&&points.length)return null;
  const count=upper==='H'||upper==='V'?1:2,values=tokens.slice(i,i+count).map(Number);
  if(values.length!==count||values.some(v=>!Number.isFinite(v)))return null;i+=count;
  if(upper==='H')x=values[0]+(relative?x:0);else if(upper==='V')y=values[0]+(relative?y:0);else{x=values[0]+(relative?x:0);y=values[1]+(relative?y:0)}
  points.push({x,y});if(points.length>256)return null;if(upper==='M')command=relative?'l':'L';
 }
 return points.length>=2?points:null;
}
function linePoints(g:any){const geometry=g.content?.geometry;if(geometry?.kind==='polyline')return geometry.points.map((p:any)=>world(g.worldTransform,p));if(geometry?.kind==='svg-path'){const points=straightPath(geometry.d);return points?.map(p=>world(g.worldTransform,world(geometry.matrix,p)))}return null;}

const chartScene=(document:any)=>compileVideoProjectDocument(document,Object.fromEntries(Object.keys(document.assets??{}).map(id=>[id,'https://owned.invalid/'+encodeURIComponent(id)]))).scene;
export function chartDisplay(document:any,frame:number){return displayScene(chartScene(document),frame)}
function displayScene(scene:ReturnType<typeof chartScene>,frame:number){
 const rows:any[]=[];const visit=(g:any,opacity=1,clip={x:0,y:0,width:scene.width,height:scene.height})=>{
  const effectiveOpacity=opacity*g.composite.opacity;let effectiveClip=clip;
  for(const c of[g.clip,g.overflowClip])if(c?.rect)effectiveClip=intersection(effectiveClip,transformLayoutRect(g.worldTransform,c.rect));
  rows.push({...g,effectiveOpacity,effectiveClip});for(const child of g.children)visit(child,effectiveOpacity,effectiveClip);
 };compileDisplayList(layoutScene(evaluateScene(scene,frame))).groups.forEach(g=>visit(g));return rows;
}
const usable=(g:any)=>g.effectiveOpacity>=.8&&(g.content?.kind!=='text'||(parseColor(g.content.fill)?.a??0)>0)&&area(g.transformedBounds)>0&&area(intersection(g.transformedBounds,g.effectiveClip))>=area(g.transformedBounds)*.85;
const paintVisible=(p:any)=>!!p&&(p.kind!=='color'||(parseColor(p.source)?.a??0)>=.8);
const paint=(g:any)=>g.content?.kind==='shape'?{fill:g.content.fill,stroke:g.content.stroke,strokeWidth:g.content.strokeWidth}:g.background;
/** Independent observation of renderer geometry. Does not read chart binding,
 * helper configuration, native completion requirements or macro parameters. */
export function observeChart(document:any,brief:ChartBrief,labels:readonly string[]=brief.labels){
 const scene=chartScene(document),final=displayScene(scene,document.format.durationInFrames-1),groups=final.filter(usable);
 const categories=labels.map(label=>groups.filter(g=>g.content?.kind==='text'&&g.content.value.trim().toLowerCase()===label.toLowerCase()));
 if(categories.some(rows=>rows.length!==1))return{passed:false,reason:'Each category needs one visible measurable label',categories:categories.map(g=>g.map(x=>x.nodeId))};
 const labelGroups=categories.map(g=>g[0]),xs=labelGroups.map(g=>center(g.transformedBounds)),spacing=Math.min(...xs.slice(1).map((x,i)=>x-xs[i]));
 if(!(spacing>10))return{passed:false,reason:'Category order/spacing is not measurable'};
 const barOptions=xs.map((x,i)=>groups.filter(g=>((g.content?.kind==='shape'&&['rect','rounded-rect'].includes(g.content.geometry?.kind)&&paintVisible(g.content.fill))||(g.nodeType==='div'&&paintVisible(g.background?.paint)))&&Math.abs(g.worldTransform.b)<1e-6&&Math.abs(g.worldTransform.c)<1e-6&&g.transformedBounds.width>5&&g.transformedBounds.width<spacing*.85&&g.transformedBounds.height>1&&Math.abs(center(g.transformedBounds)-x)<spacing*.12&&g.transformedBounds.y+g.transformedBounds.height<=labelGroups[i].transformedBounds.y+5).sort((a,b)=>b.transformedBounds.height-a.transformedBounds.height).slice(0,32));
 const paths=groups.filter(g=>g.content?.kind==='shape'&&g.content.stroke&&g.content.stroke.width>0&&paintVisible(g.content.stroke.paint)&&(g.node?.style?.trimEnd??1)>=.999&&(g.node?.style?.trimStart??0)<=.001).flatMap(g=>{const points=linePoints(g);return points?[{id:g.nodeId,paint:paint(g),points}]:[]});
 const near=(a:any,b:any)=>Math.abs(a.x-b.x)<Math.max(2,spacing*.025)&&Math.abs(a.y-b.y)<2.5;
 const connection=(expected:Array<{x:number;y:number}>)=>{
  const matching=paths.find(p=>p.points.length===expected.length&&p.points.every((q:any,i:number)=>near(q,expected[i])));
  const segments=expected.slice(1).map((p,i)=>paths.find(line=>line.points.length===2&&((near(line.points[0],expected[i])&&near(line.points[1],p))||(near(line.points[1],expected[i])&&near(line.points[0],p)))));
  return{connected:!!matching||segments.every(Boolean),lineIds:matching?[matching.id]:segments.filter(Boolean).map(g=>g!.id)};
 };
 // Find a common linear scale instead of mistaking the tallest decorative lane
 // behind a bar for the data mark. Candidate count is bounded independently.
 const candidates:Array<{bars:any[];baseline:number;scale:number;expected:Array<{x:number;y:number}>;connected:boolean;lineIds:string[]}>=[];
 for(const [i,options]of barOptions.entries())if(brief.values[i]>0)for(const source of options){
  const baseline=source.transformedBounds.y+source.transformedBounds.height,scale=source.transformedBounds.height/brief.values[i];
  const bars=barOptions.map((options,j)=>brief.values[j]===0?undefined:options.find(g=>Math.abs(g.transformedBounds.y+g.transformedBounds.height-baseline)<=2&&Math.abs(g.transformedBounds.height-brief.values[j]*scale)<=Math.max(1.5,g.transformedBounds.height*.02)));
  if(bars.some((g,j)=>!g&&brief.values[j]!==0)||!Number.isFinite(scale)||scale<=0)continue;
  const expected=xs.map((x,j)=>({x,y:baseline-brief.values[j]*scale}));candidates.push({bars,baseline,scale,expected,...connection(expected)});
 }
 const chosen=candidates.find(c=>c.connected)??candidates[0];
 if(!chosen)return{passed:false,reason:'No visible bar set shares the supplied data and a common zero scale',barCandidates:barOptions.map(options=>options.map(g=>g.nodeId))};
 const{bars,baseline,scale,expected,connected,lineIds}=chosen;const correctBars=true;
 const valueLabels=brief.values.map((v,i)=>groups.filter(g=>g.content?.kind==='text'&&new RegExp('^'+String(v).replace('.','\\.')+'(?:\\s*[kK])?$').test(g.content.value.trim())&&Math.abs(center(g.transformedBounds)-xs[i])<spacing*.3));
 const valuesVisible=valueLabels.every(rows=>rows.length>=1);
 const ids=bars.map(g=>g?.nodeId??null);let settled=0,animated=false;
 for(let frame=0;frame<document.format.durationInFrames;frame++){
  const at=displayScene(scene,frame);const ready=bars.every((bar,i)=>{if(!bar)return true;const g=at.find(g=>g.nodeId===bar.nodeId);return g&&usable(g)&&Math.abs(g.transformedBounds.height-bar.transformedBounds.height)<=Math.max(1,bar.transformedBounds.height*.02)&&Math.abs(g.transformedBounds.y-bar.transformedBounds.y)<=2});
  if(!ready){animated=true;settled=frame+1;}
 }
 return{passed:correctBars&&connected&&valuesVisible,correctBars,connected,valuesVisible,baseline,scale,barIds:ids,labelIds:labelGroups.map(g=>g.nodeId),valueIds:valueLabels.map(gs=>gs.map(g=>g.nodeId)),lineIds,barBounds:bars.map(g=>g?.transformedBounds??null),barPaints:bars.map(g=>g?paint(g):null),points:expected,settleFrame:settled,animated};
}
export function gradeChartTurn(input:{brief:ChartBrief;turn:number;before:any;after:any;manual?:{itemId:string;nodeId:string};previews?:any[];trace?:any[]}){
 const{brief,before,after,turn,manual}=input;const checks:any[]=[];const add=(id:string,passed:boolean,detail:unknown)=>checks.push({id,passed,detail});
 add('format',after.format.width===brief.width&&after.format.height===brief.height&&after.format.fps===brief.fps&&after.format.durationInFrames===brief.frames,after.format);
 const originalAssets=Object.entries(before.assets??{}).every(([id,value])=>same(value,after.assets?.[id]));
 const newAssets=Object.entries(after.assets??{}).filter(([id])=>!Object.hasOwn(before.assets??{},id));
 const permittedFonts=newAssets.every(([,value]:any)=>value.type==='font'&&value.source==='static'&&Object.keys(bundledEditorFontMetadata(value.src)).length>0);
 add('owned-inputs-preserved',originalAssets&&permittedFonts&&same(before.sources,after.sources)&&same(before.evidence,after.evidence)&&same(before.creativeContext,after.creativeContext),'Original assets/source/evidence/context remain exact; only required bundled static font additions are allowed');
 const observation=observeChart(after,brief,[turn===1?brief.labels[0]:'Week one',...brief.labels.slice(1)]);add('shared-data-geometry',observation.passed,observation);
 const visibleText=chartDisplay(after,brief.frames-1).filter(g=>usable(g)&&g.content?.kind==='text').map(g=>({id:g.nodeId,text:g.content.value}));
 const text=visibleText.map(v=>v.text).join('\n');const valuesCarryUnits=observation.passed&&observation.valueIds!.every((ids:string[])=>ids.some(id=>/[kK]$/.test(visibleText.find(t=>t.id===id)?.text.trim()??'')));
 add('title-and-units',text.toLowerCase().includes(brief.title.toLowerCase())&&(/thousands|\(k\)|000s/i.test(text)||valuesCarryUnits),'Visible title and thousands unit (legend or each value label)');
 if(observation.passed){add('animated-entrance',!!observation.animated&&observation.settleFrame!>=2,observation.settleFrame);add('settled-reading-hold',brief.frames-observation.settleFrame!>=brief.fps*2,{settled:observation.settleFrame,frames:brief.frames});}
 if(turn===2){
  const old=observeChart(before,brief,['Week one',...brief.labels.slice(1)]);const actualNodes=allChartNodes(after);const label=actualNodes.find(({node,item})=>node.id===manual?.nodeId&&item.id===manual?.itemId);
  add('manual-label-and-mint',!!label&&nodeText(label.node)==='Week one'&&same(parseColor(label.node.style?.color??''),parseColor('#86DAD6')),label?.node);
  add('stable-node-identities',allChartNodes(before).every(({node,item})=>actualNodes.some(row=>row.node.id===node.id&&row.item.id===item.id)),'Existing authored node IDs preserved');
  add('unchanged-project-structure', ['format','tracks','transitions','linkedGroups','bindings','audioBuses','markers','metadata'].every(key=>same(before[key],after[key])),'Format, timeline structure, source bindings and project metadata are unchanged');
  add('existing-text-preserved',allChartNodes(before).filter(({node})=>node.type==='text').every(({node,item})=>{const current=actualNodes.find(row=>row.node.id===node.id&&row.item.id===item.id);return current&&nodeText(current.node)===nodeText(node)}),'Every existing title/category/value/unit string remains exact');
  const oldDisplay=new Map(chartDisplay(before,brief.frames-1).map(g=>[g.nodeId,g]));const newDisplay=new Map(chartDisplay(after,brief.frames-1).map(g=>[g.nodeId,g]));
  add('text-layout-preserved',allChartNodes(before).filter(({node})=>node.type==='text').every(({node})=>{const a=oldDisplay.get(node.id)?.transformedBounds,b=newDisplay.get(node.id)?.transformedBounds;return !!a&&!!b&&['x','y','width','height'].every(key=>Math.abs(a[key]-b[key])<1e-6)}),'Resolved existing text boxes stay in place');
  const emphasizedText=new Set(old.passed?[old.labelIds![2],...old.valueIds![2]]:[]);
  add('unrelated-text-appearance-preserved',allChartNodes(before).filter(({node})=>node.type==='text'&&!emphasizedText.has(node.id)).every(({node})=>{const a=oldDisplay.get(node.id),b=newDisplay.get(node.id);if(!a||!b||a.content?.kind!=='text'||b.content?.kind!=='text')return false;return same(a.content.font,b.content.font)&&same(parseColor(a.content.fill),parseColor(b.content.fill))&&['direction','align','lineHeight','letterSpacing','stroke','shadow'].every(key=>same(a.content[key],b.content[key]))&&Math.abs(a.effectiveOpacity-b.effectiveOpacity)<1e-6}),'Fonts, paint and opacity of unrelated existing text are preserved');
  if(old.passed&&observation.passed){add('unchanged-plot',same(old.barIds,observation.barIds)&&old.points!.every((p:any,i:number)=>Math.abs(p.x-observation.points![i].x)<1e-6&&Math.abs(p.y-observation.points![i].y)<1e-6),'Data/positions/heights stay fixed');add('slower-bar-entrance',observation.settleFrame!>old.settleFrame!+2,{before:old.settleFrame,after:observation.settleFrame});
   const oldRows=allChartNodes(before),currentRows=allChartNodes(after);const w3Ids=new Set([old.barIds![2],old.labelIds![2],...old.valueIds![2]]);const changed=[...w3Ids].some(id=>{const a=oldRows.find(r=>r.node.id===id)?.node,b=currentRows.find(r=>r.node.id===id)?.node;return a&&b&&!same(a.style,b.style)});add('w3-emphasis-change',changed,'W3 bar/category/value appearance changes; visual emphasis is independently reviewed');}
 }
 const previews=input.previews??[];if(input.previews){add('owned-final-preview',previews.length>0,'At least one owned candidate preview in the authoring turn');add('preview-pixels-before-finish',(input.trace??[]).some(t=>(t.calls??[]).some((c:any)=>c.name==='propose_edit')&&previews.at(-1)?.receipt.frames.some((f:any)=>t.imageHashes?.includes(f.sha256))),'Actual last owned preview image bytes present before model finalization; unrelated skill images do not qualify');}
 return{version:'natural-chart-v1',passed:checks.every(c=>c.passed),checks,observation,coverage:'Observed native display geometry and temporal sampling; final visual readability and actual encoded output are separate checks.'};
}

/** v1 remains reproducible. v2 recognizes the English unit inflection and adds a complete-presentation
 * reading hold. All original geometry, timing, preservation and preview checks stay. */
export function gradeChartTurnV2(input: Parameters<typeof gradeChartTurn>[0]) {
 const original=gradeChartTurn(input);
 const visibleText=chartDisplay(input.after,input.brief.frames-1).filter(g=>usable(g)&&g.content?.kind==='text').map(g=>({id:g.nodeId,text:g.content.value}));
 const text=visibleText.map(v=>v.text).join('\n');
 const valuesCarryUnits=original.observation.passed&&original.observation.valueIds!.every((ids:string[])=>ids.some(id=>/[kK]$/.test(visibleText.find(t=>t.id===id)?.text.trim()??'')));
 const checks=original.checks.map(check=>check.id==='title-and-units'?{...check,passed:text.toLowerCase().includes(input.brief.title.toLowerCase())&&(/\bthousands?\b|\(k\)|000s/i.test(text)||valuesCarryUnits)}:check);
 checks.push(auditSettledChartReading(input.after));
 return {...original,version:'natural-chart-v2',checks,passed:checks.every(check=>check.passed)};
}
