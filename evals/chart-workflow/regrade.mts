import path from 'node:path';
import assert from 'node:assert/strict';
import {writeSavedChartRegrade,readSavedChartTurn} from './saved';
const option=(name:string)=>{const index=process.argv.indexOf(name);return index<0?'':process.argv[index+1]};
assert(!process.argv.includes('--live'),'This regrader never sends provider requests');
assert(option('--output')&&option('--trial')&&option('--turn'),'Use --output CAMPAIGN --trial CASE --turn 1|2');
const result=await (process.argv.includes('--check-only')?readSavedChartTurn:writeSavedChartRegrade)(path.resolve(option('--output')),option('--trial'),Number(option('--turn')));
console.log(JSON.stringify({report:'regradeFile' in result?result.regradeFile:undefined,passed:result.grade.passed,independentReview:result.independentReview?.passed??'pending',providerRequests:0,originalStatus:result.entry.status}));
