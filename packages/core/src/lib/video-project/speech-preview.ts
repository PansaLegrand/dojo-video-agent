import {compileNativeAgentResult,type NativeAgentRequest} from './agent-runtime';
import {canonicalSerialize,parseVideoProjectDocument} from './document';
import {executeVideoProjectCommands} from './commands';
/** Caption wording alone remains a direct edit. Source, styling, geometry and
 * source-bound callout changes require inspected pixels under the new policy. */
export async function nativeSpeechRequiresPreview(request:NativeAgentRequest,edit:unknown):Promise<boolean>{
  if(request.authoring?.speechPreview!=='owned-v1')return false;
  const before=parseVideoProjectDocument(request.document),compiled=await compileNativeAgentResult(request,edit);
  if(!compiled.proposal)return false;
  const after=executeVideoProjectCommands(before,compiled.proposal.commands).document;
  const ids=new Set([...Object.values(before.bindings),...Object.values(after.bindings)].map(b=>b.itemId));
  for(const d of [before,after])for(const i of d.items)if(i.caption||['video','audio'].includes(i.node.type))ids.add(i.id);
  if(!ids.size)return false;
  if(canonicalSerialize(before.format)!==canonicalSerialize(after.format)||canonicalSerialize(before.bindings)!==canonicalSerialize(after.bindings))return true;
  const normalize=(item:typeof before.items[number]|undefined)=>{
    if(!item)return null;const result=structuredClone(item);result.name="";
    if(result.caption)for(const cue of result.caption.cues)cue.text='';
    return result;
  };
  for(const id of ids)if(canonicalSerialize(normalize(before.items.find(i=>i.id===id)))!==canonicalSerialize(normalize(after.items.find(i=>i.id===id))))return true;
  return false;
}
