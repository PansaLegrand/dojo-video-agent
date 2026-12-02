import {createVideoProjectDocument} from '../../packages/core/src/lib/video-project/document';
export const chartBrief=Object.freeze({width:960,height:540,fps:30,frames:240,title:'Weekly signups',units:'thousands',labels:['W1','W2','W3','W4'],values:[12,18,31,24]});
export const manualColor='#86DAD6';
export function chartFixture(variant:1|2){
 const document=createVideoProjectDocument({width:960,height:540,fps:30,durationInFrames:240,backgroundColor:'#101820'});
 const prompts=variant===1?[
  'Make an eight-second editable weekly-signups chart at 960×540 and 30fps. Title it Weekly signups. The data are W1=12, W2=18, W3=31 and W4=24, all in thousands. Show bars and a straight line connecting the corresponding bar tops on the same zero-based axes. Label the weeks W1, W2, W3, W4 and show each value. Use a clean, readable editorial layout with a measured bar entrance and enough time to read the settled chart.',
  'Keep my Week one label and its mint color exactly as I changed them. Make W3 stand out as the peak and slow the bars’ entrance. Keep the same data, chart layout, labels and eight-second duration.'
 ]:[
  'Create a restrained, legible 960×540/30fps chart titled Weekly signups, lasting eight seconds. Weeks W1 through W4 have 12, 18, 31 and 24 thousand signups. Combine columns with one straight connecting line in a single plot, both using the same zero baseline and scale; include W1–W4 category labels and the numeric values. Animate the columns growing into place, then hold the complete chart so it can be read. Keep the chart editable.',
  'Please preserve the manual Week one wording and mint styling. Emphasize the W3 high point and make the column reveal take longer. Everything else, including the values, geometry, other labels and eight-second length, should stay as it is.'
 ];
 return{variant,document,brief:structuredClone(chartBrief),prompts};
}
