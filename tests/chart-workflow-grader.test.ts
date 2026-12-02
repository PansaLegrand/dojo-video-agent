import {it,expect} from 'vitest';
import {createVideoProjectDocument,parseVideoProjectDocument} from '../packages/core/src/lib/video-project/document';
import {chartBrief,chartFixture} from '../evals/chart-workflow/fixtures';
import {observeChart,gradeChartTurn,gradeChartTurnV2,allChartNodes} from '../evals/chart-workflow/grade';
export function independentChart(values:number[]=chartBrief.values as unknown as number[],settle=24){
 const d=createVideoProjectDocument({width:960,height:540,fps:30,durationInFrames:240,backgroundColor:'#101820'});const top=120,base=380,scale=260/Math.max(40,...values);const children:any[]=[];
 const text=(id:string,text:string,left:number,y:number,width=80)=>({id,type:'text',text,style:{position:'absolute',left,top:y,width,height:28,fontSize:20,lineHeight:1.1,color:'#ffffff'}});
 children.push(text('heading','Weekly signups',50,30,800),text('units','Signups (thousands)',50,70,800));
 const xs=values.map((_,i)=>190+i*170);
 values.forEach((v,i)=>{const h=v*scale;children.push({id:'test-bar-'+i,type:'shape',shape:{kind:'rect'},style:{position:'absolute',left:xs[i]-35,top:base-h,width:70,height:h,fill:'#dc845b'},animations:[{kind:'keyframes',property:'height',frames:[{frame:0,value:0},{frame:settle,value:h}]},{kind:'keyframes',property:'top',frames:[{frame:0,value:base},{frame:settle,value:base-h}]}]});children.push(text('cat'+i,'W'+(i+1),xs[i]-40,base+16),text('val'+i,String(v),xs[i]-40,base-h-34));});
 children.push({id:'connecting-line',type:'shape',shape:{kind:'polyline',points:values.map((v,i)=>({x:i/(values.length-1),y:1-v*scale/260}))},style:{position:'absolute',left:xs[0],top:top,width:xs.at(-1)!-xs[0],height:260,stroke:'#86dad6',strokeWidth:3}});
 d.items=[{id:'chart',name:'Data',trackId:'visual',node:{id:'chart',type:'div',from:0,duration:240,style:{position:'absolute',inset:0},children}}];return parseVideoProjectDocument(d);
}
it('measures data geometry independently for fixed, heldout, fractional and zero values',()=>{
 for(const values of [[12,18,31,24],[5,16,9,22],[2.5,7.75,11.25,4],[0,4,8,6]]){const d=independentChart(values);const result=observeChart(d,{...chartBrief,values});expect(result.passed,JSON.stringify(result)).toBe(true);}
});
it('rejects a vertical fake line, a different line scale and missing numeric values',()=>{
 for(const flaw of ['vertical','scale','missing'] as const){const d=independentChart();const n=allChartNodes(d);if(flaw==='vertical')n.find(r=>r.node.id==='connecting-line').node.shape.points.forEach((p:any)=>p.x=.5);if(flaw==='scale')n.find(r=>r.node.id==='connecting-line').node.shape.points[2].y=.5;if(flaw==='missing')n.find(r=>r.node.id==='val1').node.text='';expect(observeChart(d,chartBrief).passed).toBe(false);}
});
it('rejects wrong bar ratios and invisible/outside category content',()=>{
 for(const flaw of ['ratio','hidden','outside','transparent-label'] as const){const d=independentChart();const nodes=allChartNodes(d);if(flaw==='ratio'){const bar=nodes.find(r=>r.node.id==='test-bar-1').node;bar.animations=[];bar.style.height=180;bar.style.top=200;}if(flaw==='hidden')nodes.find(r=>r.node.id==='cat1').node.style.opacity=0;if(flaw==='outside')nodes.find(r=>r.node.id==='cat1').node.style.left=1200;if(flaw==='transparent-label')nodes.find(r=>r.node.id==='cat1').node.style.color='rgba(255,255,255,0)';expect(observeChart(d,chartBrief).passed).toBe(false);}
});
it('grades real manual label/color preservation, stable geometry, slower reveal and peak emphasis',()=>{
 const before=independentChart(),manual={itemId:'chart',nodeId:'cat0'};let nodes=allChartNodes(before);nodes.find(r=>r.node.id==='cat0').node.text='Week one';nodes.find(r=>r.node.id==='cat0').node.style.color='#86DAD6';
 const after=structuredClone(before);nodes=allChartNodes(after);for(const {node}of nodes)for(const a of node.animations??[])a.frames.at(-1).frame=48;nodes.find(r=>r.node.id==='test-bar-2').node.style.fill='#ffcc00';
 const g=gradeChartTurn({brief:chartBrief,turn:2,before,after,manual});expect(g.passed,JSON.stringify(g.checks)).toBe(true);
 nodes.find(r=>r.node.id==='cat0').node.style.color='#fff';expect(gradeChartTurn({brief:chartBrief,turn:2,before,after,manual}).passed).toBe(false);
});
it('requires an animated entrance and a reading hold without prescribing tools in ordinary prompts',()=>{
 const f=chartFixture(1),d=independentChart();expect(gradeChartTurn({brief:chartBrief,turn:1,before:f.document,after:d}).passed).toBe(true);
 for(const {node}of allChartNodes(d))node.animations=[];expect(gradeChartTurn({brief:chartBrief,turn:1,before:f.document,after:d}).passed).toBe(false);
 expect(chartFixture(1).prompts.join(' ')).not.toMatch(/draft|review_edit|plan_edit|preview|tool|requirement/i);expect(chartFixture(2).prompts.join(' ')).not.toMatch(/draft|review_edit|plan_edit|preview|tool|requirement/i);
});

it('rejects hidden or incompletely drawn lines and transparent bars',()=>{for(const flaw of ['trim','line-alpha','bar-alpha']){const d=independentChart(),rows=allChartNodes(d);if(flaw==='trim')rows.find(r=>r.node.id==='connecting-line').node.style.trimEnd=.5;if(flaw==='line-alpha')rows.find(r=>r.node.id==='connecting-line').node.style.stroke='rgba(0,0,0,0)';if(flaw==='bar-alpha')rows.find(r=>r.node.id==='test-bar-0').node.style.fill='rgba(0,0,0,0)';expect(observeChart(d,chartBrief).passed).toBe(false)}});

it('rejects follow-ups that silently alter titles, text placement or project metadata',()=>{
 const before=independentChart();const rows=allChartNodes(before);rows.find(r=>r.node.id==='cat0').node.text='Week one';rows.find(r=>r.node.id==='cat0').node.style.color='#86DAD6';
 const base=structuredClone(before);for(const{node}of allChartNodes(base))for(const animation of node.animations??[])animation.frames.at(-1).frame=48;allChartNodes(base).find(r=>r.node.id==='test-bar-2').node.style.fill='#ffcc00';
 for(const flaw of ['title','position','metadata'] as const){const d=structuredClone(base);if(flaw==='title')allChartNodes(d).find(r=>r.node.id==='heading').node.text='Weekly signups (revised)';if(flaw==='position')allChartNodes(d).find(r=>r.node.id==='heading').node.style.top=12;if(flaw==='metadata')d.metadata.unrequested='changed';expect(gradeChartTurn({brief:chartBrief,turn:2,before,after:d,manual:{itemId:'chart',nodeId:'cat0'}}).passed).toBe(false);}
});
it('does not count unrelated numeric text as the missing plotted value label',()=>{
 const d=independentChart(),rows=allChartNodes(d);rows.find(r=>r.node.id==='val1').node.text='';const title=rows.find(r=>r.node.id==='heading').node;title.text='18';title.style.left=0;title.style.width=50;expect(observeChart(d,chartBrief).passed).toBe(false);
});

it('requires visible units but accepts an explicit k suffix on every plotted value',()=>{
 const f=chartFixture(1),d=independentChart(),rows=allChartNodes(d);rows.find(r=>r.node.id==='units').node.style.opacity=0;
 expect(gradeChartTurn({brief:chartBrief,turn:1,before:f.document,after:d}).passed).toBe(false);
 for(let i=0;i<4;i++)rows.find(r=>r.node.id==='val'+i).node.text=String(chartBrief.values[i])+'k';
 expect(gradeChartTurn({brief:chartBrief,turn:1,before:f.document,after:d}).passed).toBe(true);
});
it('requires the actual final owned preview image before finalization, not merely a skill image',()=>{
 const f=chartFixture(1),d=independentChart(),previews=[{receipt:{frames:[{sha256:'owned-final'}]}}];
 const trace=[{calls:[{name:'propose_edit'}],imageParts:1,imageHashes:['skill-reference']}];
 expect(gradeChartTurn({brief:chartBrief,turn:1,before:f.document,after:d,previews,trace}).passed).toBe(false);
 trace[0].imageHashes=['owned-final'];expect(gradeChartTurn({brief:chartBrief,turn:1,before:f.document,after:d,previews,trace}).passed).toBe(true);
});

it('accepts an equivalent editable straight SVG path without prescribing the helper implementation',()=>{
 const d=independentChart(),line=allChartNodes(d).find(r=>r.node.id==='connecting-line').node;
 const points=line.shape.points;line.shape={kind:'path',d:points.map((p:any,i:number)=>(i?'L':'M')+(p.x*510)+' '+(p.y*260)).join(' '),viewBox:{x:0,y:0,width:510,height:260}};
 expect(observeChart(d,chartBrief).passed).toBe(true);
 line.shape.d='M0 182 L0 143 L0 58.5 L0 104';expect(observeChart(d,chartBrief).passed).toBe(false);
});

it('requires a continuous settled ending instead of counting an early transient settle',()=>{
 const f=chartFixture(1),d=independentChart();
 const bar=allChartNodes(d).find(r=>r.node.id==='test-bar-2').node;
 for(const animation of bar.animations){const end=animation.frames.at(-1).value;animation.frames.push({frame:180,value:end},{frame:210,value:animation.property==='height'?0:380},{frame:239,value:end});}
 const result=gradeChartTurn({brief:chartBrief,turn:1,before:f.document,after:d});
 expect(result.checks.find(c=>c.id==='settled-reading-hold')?.passed).toBe(false);
});

it('allows compiler-provisioned bundled fonts while rejecting arbitrary or replaced assets',()=>{
 const f=chartFixture(1),d=independentChart();d.assets.Inter={id:'Inter',name:'Inter',type:'font',source:'static',src:'/fonts/inter-latin-wght-normal.woff2',mediaMetadata:{fontFamily:'Inter'}};
 expect(gradeChartTurn({brief:chartBrief,turn:1,before:f.document,after:d}).passed).toBe(true);
 d.assets.Inter.src='/fonts/unregistered.woff2';expect(gradeChartTurn({brief:chartBrief,turn:1,before:f.document,after:d}).passed).toBe(false);
});

it('distinguishes data bars from taller decorative column lanes using the shared line and scale',()=>{
 const d=independentChart();const children=d.items[0].node.children!;
 const lanes=chartBrief.values.map((_,i)=>({id:'lane-'+i,type:'shape' as const,shape:{kind:'rect' as const},style:{position:'absolute' as const,left:190+i*170-55,top:100,width:110,height:280,fill:'#18283a'},from:0,animations:[],children:[]}));
 children.unshift(...lanes);const observed=observeChart(d,chartBrief);expect(observed.passed).toBe(true);expect(observed.barIds).toEqual(['test-bar-0','test-bar-1','test-bar-2','test-bar-3']);
});

it('accepts the whole owned contact-sheet JPEG hash and rejects an old preview or unrelated image',()=>{
 const f=chartFixture(1),d=independentChart();const oldHash='b'.repeat(64),sheetHash='a'.repeat(64);
 // The preview host validates the receipt before invoking this oracle. A contact
 // sheet is one encoded frame with tile metadata, not a separate image array.
 const previews=[{receipt:{coverage:'requested-frames-only',frames:[{sha256:oldHash}]}},{receipt:{coverage:'sampled-interval-strip',frames:[{sha256:sheetHash,contactSheet:{version:1,unit:'timeline-frames',columns:2,rows:2,everyNthFrame:20,tiles:[{position:0},{position:20},{position:40},{position:60}]}}]}}];
 const trace=[{calls:[{name:'propose_edit'}],imageParts:1,imageHashes:[sheetHash]}];
 expect(gradeChartTurn({brief:chartBrief,turn:1,before:f.document,after:d,previews,trace}).passed).toBe(true);
 trace[0].imageHashes=[oldHash,'c'.repeat(64)];expect(gradeChartTurn({brief:chartBrief,turn:1,before:f.document,after:d,previews,trace}).passed).toBe(false);
});

it('v2 accepts whole-word singular/plural thousand, keeping every other v1 criterion exact',()=>{
 const fixture=chartFixture(2);
 for(const unit of ['thousand signups','Signups (thousands)','THOUSAND SIGNUPS','(k)','000s']){
  const document=independentChart();allChartNodes(document).find(r=>r.node.id==='units').node.text=unit;
  const input={brief:chartBrief,turn:1,before:fixture.document,after:document};
  const v1=gradeChartTurn(input),v2=gradeChartTurnV2(input);
  expect(v2.passed,unit).toBe(true);expect(v2.version).toBe('natural-chart-v2');expect(v1.version).toBe('natural-chart-v1');
  expect(v2.checks.filter(c=>!['title-and-units','complete-chart-settled-reading-hold'].includes(c.id))).toEqual(v1.checks.filter(c=>c.id!=='title-and-units'));
  expect(v2.observation).toEqual(v1.observation);
  if(unit.toLowerCase()==='thousand signups')expect(v1.passed).toBe(false);
 }
 for(const unit of ['', 'signups', 'millions', 'hundreds', 'thousandths', 'thousandsome', 'antithousand']){
  const document=independentChart();allChartNodes(document).find(r=>r.node.id==='units').node.text=unit;
  const grade=gradeChartTurnV2({brief:chartBrief,turn:1,before:fixture.document,after:document});
  expect(grade.checks.find(c=>c.id==='title-and-units')?.passed,unit).toBe(false);
 }
});

it('v2 singular units still require the original visible-text predicate',()=>{
 for(const flaw of ['hidden','outside','clipped','transparent']){
  const document=independentChart(),unit=allChartNodes(document).find(r=>r.node.id==='units').node;unit.text='thousand signups';
  if(flaw==='hidden')unit.style.opacity=0;if(flaw==='outside')unit.style.left=1000;if(flaw==='transparent')unit.style.color='rgba(255,255,255,0)';
  if(flaw==='clipped'){document.items[0].node.style!.overflow='hidden';document.items[0].node.style!.width=1;}
  expect(gradeChartTurnV2({brief:chartBrief,turn:1,before:chartFixture(2).document,after:document}).checks.find(c=>c.id==='title-and-units')?.passed,flaw).toBe(false);
 }
});
