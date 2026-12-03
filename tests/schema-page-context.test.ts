import {expect,it} from "vitest";
import {readBoundedGraphicsSchema} from "../packages/agent-kit/src/index";
import {compactSchemaReads} from "../packages/core/src/lib/video-project/repair-context";
it("recognizes actual registered schema page coverage for v3-only compaction",async()=>{
 const page=await readBoundedGraphicsSchema({version:1,kind:"native",node:{type:"object",properties:{fontSize:{type:"number",description:"Composition pixels"}}}},{kind:"native"});
 const pair=(id:string,name:string,value:unknown)=>[{role:"assistant",tool_calls:[{id,function:{name,arguments:"{}"}}]},{role:"tool",tool_call_id:id,content:JSON.stringify(value)}];
 const messages=[{role:"system",content:"Keep requirements"},...pair("schema","inspect_graphics_schema",page),...pair("first","inspect_edit_draft",{draft:{id:"owned",revision:0}}),...pair("latest","request_project_preview",{receipt:{id:"owned-preview"}})];
 const original=structuredClone(messages);expect(page.coverage.complete).toBe(false);expect(compactSchemaReads(messages,()=>true)).toEqual(messages);expect(compactSchemaReads(messages,()=>true,{boundedPages:true})).toEqual([messages[0],...messages.slice(3)]);expect(messages).toEqual(original);
});
