import { expect, it, vi } from "vitest";
import { boundCreativeRequest } from "../packages/agent/src/request-budget";

const signal = new AbortController().signal;
const transport = () => ({ prepare: vi.fn(async () => {}), complete: vi.fn(async () => ({ text: "done", calls: [] })) });
it("compacts static discovery only under bounded-v2 and keeps bounded-v1 behavior exact", async () => {
  const messages = [{ role: "system" as const, content: "x".repeat(175000) },
    { role: "assistant" as const, content: null, tool_calls: [{ id: "schema", type: "function" as const, function: { name: "inspect_graphics_schema", arguments: "{}" } }] },
    { role: "tool" as const, tool_call_id: "schema", content: JSON.stringify({ version: 1, kind: "native", node: { description: "x".repeat(25000) } }) },
    ...["first", "latest"].flatMap(id => [{ role: "assistant" as const, content: null, tool_calls: [{ id, type: "function" as const, function: { name: "review_edit", arguments: "{}" } }] }, { role: "tool" as const, content: "{}", tool_call_id: id }]),
  ];
  const before = structuredClone(messages), seen: unknown[] = [];
  await expect(boundCreativeRequest(transport(), "bounded-v1").prepare!(messages, [], signal)).rejects.toThrow(/text and tool limit/);
  const model = boundCreativeRequest({ complete: async m => { seen.push(m); return { text: "done", calls: [] }; } }, "bounded-v2");
  await model.prepare!(messages, [], signal); await model.complete(messages, [], signal);
  expect(seen).toEqual([[messages[0], ...messages.slice(3)]]); expect(messages).toEqual(before);
});
it("checks preparation even when the underlying transport has no prepare hook", async () => {
  const complete = vi.fn(async () => ({ text: "", calls: [] }));
  await expect(boundCreativeRequest({ complete }).prepare!([{ role: "user", content: "x".repeat(200000) }], [], signal)).rejects.toThrow(/text and tool limit/);
  expect(complete).not.toHaveBeenCalled();
});
it("fits an oversized repair conversation only under the frozen opt-in, identically for prepare and complete", async () => {
  const hash = "sha256:" + "a".repeat(64);
  const pair = (id: string, status: string) => [
    { role: "assistant" as const, content: "draft", providerOutput: [{ arguments: "x".repeat(110000) }], tool_calls: [{ id, type: "function" as const, function: { name: "review_edit", arguments: "{}" } }] },
    { role: "tool" as const, tool_call_id: id, content: JSON.stringify({ nextAction: "No edit was applied.", completionPreflight: { version: 1, status, snapshotHash: hash, requirementsHash: hash, requirements: [{ id: "keep" }], checks: [{ passed: status === "passed" }] } }) },
  ];
  const messages = [{ role: "system" as const, content: "Never change frozen facts" }, ...pair("old", "failed"), ...pair("new", "passed")];
  const before = structuredClone(messages), seen: unknown[] = [];
  const wrapped = boundCreativeRequest({ prepare: async m => { seen.push(m); }, complete: async m => { seen.push(m); return { text: "done", calls: [] }; } }, "bounded-v1");
  await wrapped.prepare!(messages, [], signal); await wrapped.complete(messages, [], signal);
  expect(seen).toEqual([[messages[0], ...messages.slice(-2)], [messages[0], ...messages.slice(-2)]]);
  expect(messages).toEqual(before);
  await expect(boundCreativeRequest(transport()).complete(messages, [], signal)).rejects.toThrow(/text and tool limit/);
  await expect(wrapped.complete([{ role: "user", content: "x".repeat(200000) }], [], signal)).rejects.toThrow(/text and tool limit/);
});
it("checks exact UTF-8 text at the boundary, including tools and opaque replay", async () => {
  const mock = transport(), model = boundCreativeRequest(mock);
  const header = [{ role: "user" as const, content: "" }];
  const n = 192 * 1024 - Buffer.byteLength(JSON.stringify({ messages: header, tools: [] }));
  const messages = [{ role: "user" as const, content: "x".repeat(n) }];
  await model.prepare!(messages, [], signal);
  await model.complete(messages, [], signal);
  messages[0].content += "a";
  await expect(model.complete(messages, [], signal)).rejects.toThrow(/text and tool limit/);
  await expect(model.prepare!([], [{ name: "inspect", description: "界".repeat(66000), parameters: {} }], signal)).rejects.toThrow(/text and tool limit/);
  await expect(model.prepare!([{ role: "assistant", content: null, providerOutput: [{ encrypted_content: "x".repeat(n) }] }], [], signal)).rejects.toThrow(/text and tool limit/);
  expect(mock.prepare).toHaveBeenCalledTimes(1);
  expect(mock.complete).toHaveBeenCalledTimes(1);
});
it("counts real user image parts against the total and inline tool images as text", async () => {
  const model = boundCreativeRequest(transport());
  const image = { type: "image_url", image_url: { url: "data:image/jpeg;base64," + "a".repeat(300000) } };
  await model.prepare!([{ role: "user", content: [image] }], [], signal);
  await expect(model.prepare!([{ role: "user", content: Array(4).fill(image) }], [], signal)).rejects.toThrow(/model input limit/);
  await expect(model.prepare!([{ role: "tool", content: JSON.stringify(image) }], [], signal)).rejects.toThrow(/text and tool limit/);
});

it("bounded-v3 reclaims only a corrected pure layout failure and retains the same hard limits", async () => {
 const hash="sha256:"+"a".repeat(64),scope={draft:{id:"draft",revision:0,hash},inspectionRequestId:"inspection",sourceRevision:"rev",sourceItemIds:["source"]};
 const call=(id:string,args:unknown,opaque="")=>({role:"assistant" as const,content:null,providerOutput:[{encrypted_content:opaque}],tool_calls:[{id,type:"function" as const,function:{name:"prepare_speech_layout",arguments:JSON.stringify(args)}}]});
 const failed={role:"tool" as const,tool_call_id:"failed",content:JSON.stringify({error:"Stale draft",hint:"Correct the input or ask a focused question."})};
 const prepared={role:"tool" as const,tool_call_id:"prepared",content:JSON.stringify({version:1,kind:"prepared-speech-layout",status:"prepared",snapshotHash:hash,candidateHash:hash,commands:[{type:"set"}],checks:[],omittedChecks:0,source:{inspectionRequestId:"inspection",sourceRevision:"rev",receiptHash:"b".repeat(64)},coverage:{layoutChecksComplete:true,complete:false,sourceWindows:[{itemId:"source",inspected:true}]}})};
 const messages=[{role:"system" as const,content:"x".repeat(172000)},call("failed",{...scope,draft:{...scope.draft,hash:"mistyped"}},"x".repeat(30000)),failed,call("prepared",scope),prepared,{role:"assistant" as const,content:null,tool_calls:[{id:"latest",type:"function" as const,function:{name:"inspect_graphics_schema",arguments:"{}"}}]},{role:"tool" as const,tool_call_id:"latest",content:JSON.stringify({version:1,kind:"native",node:{type:"object"}})}],original=structuredClone(messages),seen:unknown[]=[];
 await expect(boundCreativeRequest({complete:async()=>({text:"",calls:[]})},"bounded-v2").prepare!(messages,[],signal)).rejects.toThrow(/text and tool limit/);
 const model=boundCreativeRequest({prepare:async m=>{seen.push(m)},complete:async m=>{seen.push(m);return{text:"done",calls:[]}}},"bounded-v3");await model.prepare!(messages,[],signal);await model.complete(messages,[],signal);
 expect(seen).toEqual([[messages[0],...messages.slice(3)],[messages[0],...messages.slice(3)]]);expect(messages).toEqual(original);
 await expect(model.prepare!([{role:"user",content:"x".repeat(200000)}],[],signal)).rejects.toThrow(/text and tool limit/);
});
