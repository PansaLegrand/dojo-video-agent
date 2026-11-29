import {it,expect} from 'vitest';import {draftFixture} from '../evals/draft-workspace/fixtures';import {gradeDraftFixture} from '../evals/draft-workspace/grade';
const sequence=['plan_edit_stages','create_edit_draft','inspect_edit_draft','review_edit','request_project_preview','patch_edit_draft','inspect_edit_draft','review_edit','request_project_preview','propose_edit'];
const trace=sequence.map(name=>({calls:[{name}],imageParts:2}));
const previews=[{request:{renderHash:'before'},ref:{receiptHash:'first'},receipt:{frames:[{frame:0}]}},{request:{renderHash:'after'},ref:{receiptHash:'second'},receipt:{frames:[{frame:0}]}}];
it('accepts variable valid placement rather than a memorized coordinate',()=>{for(const host of ['open-source','commercial-web'] as const){const f=draftFixture('blocks',host),d=structuredClone(f.document);d.items[0].node.style!.left=400;expect(gradeDraftFixture(f,d,trace,previews).passed).toBe(true);d.items[0].node.style!.left=140;expect(gradeDraftFixture(f,d,trace,previews).passed).toBe(false)}});
it('rejects unrelated edits, invisible target, and apparent completion without actual preview feedback',()=>{const f=draftFixture('title','open-source'),d=structuredClone(f.document);d.items[0].node.style!.color='#ffffff';expect(gradeDraftFixture(f,d,trace,previews).passed).toBe(true);d.items[0].node.style!.opacity=0;expect(gradeDraftFixture(f,d,trace,previews).passed).toBe(false);delete d.items[0].node.style!.opacity;d.items[1].node.text='changed';expect(gradeDraftFixture(f,d,trace,previews).passed).toBe(false);d.items[1].node.text=f.document.items[1].node.text;expect(gradeDraftFixture(f,d,trace.map(v=>({...v,imageParts:0})),previews).passed).toBe(false)});
it('rejects wrong ordering and repeated original preview masquerading as a second candidate',()=>{const f=draftFixture('blocks','open-source'),d=structuredClone(f.document);d.items[0].node.style!.left=400;const wrong=[...trace];[wrong[4],wrong[5]]=[wrong[5],wrong[4]];expect(gradeDraftFixture(f,d,wrong,previews).passed).toBe(false);expect(gradeDraftFixture(f,d,trace,[previews[0],previews[0]]).passed).toBe(false)});
it('accepts equivalent numeric, px, percentage and translated positions using real engine layout',()=>{
 const f=draftFixture('blocks','open-source');
 for(const style of [{left:'400px',top:'90px',width:'180px',height:'130px'},{left:'62.5%',top:'25%',width:'28.125%',height:'130px'},{left:40,transform:'translate(360px, 0px)'}]){
  const d=structuredClone(f.document);Object.assign(d.items[0].node.style!,style);const g=gradeDraftFixture(f,d,trace,previews);expect(g.passed,JSON.stringify(g.checks.filter(c=>!c.passed))).toBe(true);
 }
});
it('keeps containment, collision and size preservation checks for CSS-valued positions',()=>{
 const f=draftFixture('blocks','open-source');
 for(const style of [{left:'20%'},{left:'80%'},{left:'400px',width:'200px'},{left:'400px',transform:'scale(0.8)'}]){
  const d=structuredClone(f.document);Object.assign(d.items[0].node.style!,style);expect(gradeDraftFixture(f,d,trace,previews).passed).toBe(false);
 }
});
it('accepts layout-equivalent heading lengths but rejects moving a color-only heading',()=>{
 const f=draftFixture('title','open-source'),d=structuredClone(f.document);Object.assign(d.items[0].node.style!,{color:'#ffffff',left:'40px',top:'70px',width:'87.5%',height:'70px'});expect(gradeDraftFixture(f,d,trace,previews).passed).toBe(true);d.items[0].node.style!.top='30%';expect(gradeDraftFixture(f,d,trace,previews).passed).toBe(false);
});

it('allows initial draft repairs while requiring the later visual repair and its inspect-review-preview sequence',()=>{
 const f=draftFixture('blocks','open-source'),d=structuredClone(f.document);d.items[0].node.style!.left=360;
 const repaired=[...sequence.slice(0,4),'patch_edit_draft','inspect_edit_draft','review_edit',...sequence.slice(4)];
 const build=(names:string[])=>names.map(name=>({calls:[{name}],imageParts:2}));
 expect(gradeDraftFixture(f,d,build(repaired),previews).passed).toBe(true);
 const lastPatch=repaired.lastIndexOf('patch_edit_draft');
 for(const omitted of ['inspect_edit_draft','review_edit']){
  const missing=repaired.filter((name,index)=>!(index>lastPatch&&name===omitted));
  expect(gradeDraftFixture(f,d,build(missing),previews).passed).toBe(false);
 }
 const onlyPreparation=repaired.filter((name,index)=>!(index>repaired.indexOf('request_project_preview')&&name==='patch_edit_draft'));
 expect(gradeDraftFixture(f,d,build(onlyPreparation),previews).passed).toBe(false);
});
