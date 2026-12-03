import type { SharedSpeechPorts } from '../../../../agent-kit/src/speech-tools';
import { compileNativeAgentResult,type NativeAgentRequest } from './agent-runtime';
import { executeVideoProjectCommands } from './commands';
import { parseVideoProjectDocument } from './document';
import { inspectNativeSpeech,prepareNativeSpeechUpdate } from './speech-preparation';
import { prepareSpeechLayout,speechLayoutInputSchema,speechInspectionEvidence } from './speech-layout';
import { nativeSpeechRequiresPreview } from './speech-preview';
export function createNativeSpeechToolPorts(request:NativeAgentRequest,options:{
  resolvePreparedEdit?:(edit:unknown,signal:AbortSignal)=>Promise<unknown>;
  sourceEvidence?:(requestId:string,signal:AbortSignal)=>Promise<unknown>;
}={}):SharedSpeechPorts {
  const resolve=(edit:unknown,signal:AbortSignal)=>edit===undefined?undefined:options.resolvePreparedEdit?options.resolvePreparedEdit(edit,signal):edit;
  return {
    ...(request.authoring?.speechPreview==='owned-v1'?{requiresPreview:(edit:unknown,_signal:AbortSignal)=>nativeSpeechRequiresPreview(request,edit)}:{}),
    inspect:async(input,edit,signal)=>inspectNativeSpeech(request,input,await resolve(edit,signal)),
    update:async(input,edit,signal)=>prepareNativeSpeechUpdate(request,input,await resolve(edit,signal)),
    ...(options.sourceEvidence?{layout:async(raw:unknown,edit:unknown,signal:AbortSignal)=>{
      const input=speechLayoutInputSchema.parse(raw),resolved=await resolve(edit,signal);
      await inspectNativeSpeech(request,{sourceItemIds:input.sourceItemIds,limit:1},resolved);
      const inspection=speechInspectionEvidence(await options.sourceEvidence!(input.inspectionRequestId,signal));
      if(inspection.snapshot.revision!==request.baseRevision || inspection.snapshot.documentHash!==(request.visualDocumentHash??request.baseHash))
        throw Error('Original-source inspection belongs to another frozen project snapshot.');
      const base=parseVideoProjectDocument(request.document);
      const compiled=resolved===undefined?undefined:await compileNativeAgentResult(request,resolved);
      if(compiled&&!compiled.proposal)throw Error('Speech layout requires a valid owned candidate.');
      const document=compiled?.proposal?executeVideoProjectCommands(base,compiled.proposal.commands).document:base;
      const result=await prepareSpeechLayout(document,input,inspection);
      if(result.commands.length){
        const preceding=resolved===undefined?[]:(resolved as {commands:unknown[]}).commands;
        await compileNativeAgentResult(request,{outcome:'proposal',summary:'Place speech captions and callouts',commands:[...preceding,...result.commands]});
      }
      return result;
    }}:{}),
  };
}
