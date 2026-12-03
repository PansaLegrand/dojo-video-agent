type Message = { role: string; content?: unknown; tool_call_id?: string;
  tool_calls?: Array<{ id: string; function: { name: string; arguments?: string } }> };
function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

/** Successful static schema discovery has no project/receipt/source authority.
 * Under bounded-v2 it may leave transport context when capacity is exhausted.
 * Keep the two newest tool groups and all unrecognized/error observations. */
export function compactSchemaReads<T extends Message>(messages: T[], exceeds: (messages: T[]) => boolean, options: { boundedPages?: true } = {}): T[] {
  if (!exceeds(messages)) return messages;
  const recent = new Set(messages.flatMap((message, i) => message.role === "assistant" && message.tool_calls?.length ? [i] : []).slice(-2));
  const removed = new Set<number>();
  let output = messages;
  for (let i = 0; i < messages.length - 1 && exceeds(output); i++) {
    const call = messages[i], result = messages[i + 1];
    if (recent.has(i) || call.role !== "assistant" || call.tool_calls?.length !== 1 ||
      call.tool_calls[0].function.name !== "inspect_graphics_schema" || result.role !== "tool" ||
      result.tool_call_id !== call.tool_calls[0].id || messages[i + 2]?.role === "tool" ||
      typeof result.content !== "string") continue;
    try {
      const value: unknown = JSON.parse(result.content);
      if (!object(value) || value.pinned === true || value.ok === false || value.valid === false || value.success === false ||
        ["error", "failed"].includes(String(value.status)) || ["error", "errors", "issues", "receipt", "completionPreflight"].some(key => key in value)) continue;
      const schema = (value.version === 1 && value.kind === "native" && object(value.node)) ||
        (value.version === 1 && value.kind === "macro" && (object(value.parameters) || Array.isArray(value.macros))) ||
        (object(value.three) && object(value.extension));
      const pageCoverage = object(value.coverage) ? value.coverage : undefined;
      const page = options.boundedPages === true && value.version === 1 && value.kind === "graphics-schema-page" &&
        typeof value.schemaKind === "string" && /^[a-f0-9]{64}$/.test(String(value.schemaHash)) &&
        /^[a-f0-9]{64}$/.test(String(value.queryHash)) && Array.isArray(value.path) &&
        pageCoverage && typeof pageCoverage.complete === "boolean" &&
        ["total", "offset", "returned", "remaining", "omittedDetails"].every(key => Number.isInteger(pageCoverage[key]) && Number(pageCoverage[key]) >= 0) &&
        Number(pageCoverage.offset) + Number(pageCoverage.returned) + Number(pageCoverage.remaining) === pageCoverage.total &&
        Number(pageCoverage.omittedDetails) <= Number(pageCoverage.returned) &&
        !["commands", "proposal", "draft", "snapshotHash", "candidateHash"].some(key => key in value);
      if (!schema && !page) continue;
      removed.add(i); removed.add(i + 1);
      output = messages.filter((_, index) => !removed.has(index));
    } catch { /* Keep malformed or unfamiliar observations. */ }
  }
  return output;
}

/** Model transport only. Persisted checkpoints, tool arguments, receipts and
 * latest feedback remain unchanged. A complete later review can supersede only
 * a failed, effect-free review of the exact same frozen requirement set. */
export function compactSupersededReviews<T extends Message>(messages: T[], exceeds: (messages: T[]) => boolean): T[] {
  if (!exceeds(messages)) return messages;
  const reviews: Array<{ start: number; end: number; key: string; failed: boolean }> = [];
  for (let i = 0; i < messages.length - 1; i++) {
    const call = messages[i], result = messages[i + 1];
    if (call.role !== "assistant" || call.tool_calls?.length !== 1 ||
      call.tool_calls[0].function.name !== "review_edit" || result.role !== "tool" ||
      result.tool_call_id !== call.tool_calls[0].id || messages[i + 2]?.role === "tool" ||
      typeof result.content !== "string") continue;
    try {
      const value: unknown = JSON.parse(result.content);
      if (!object(value) || !object(value.completionPreflight)) continue;
      const review = value.completionPreflight;
      if (review.version !== 1 || review.previewRepair ||
        !["failed", "passed"].includes(String(review.status)) ||
        !Array.isArray(review.requirements) || !review.requirements.length ||
        !Array.isArray(review.checks) || !review.checks.length ||
        !/^sha256:[a-f0-9]{64}$/.test(String(review.snapshotHash)) ||
        !/^sha256:[a-f0-9]{64}$/.test(String(review.requirementsHash))) continue;
      const failed = review.status === "failed" && !review.receipt &&
        review.checks.some(check => object(check) && check.passed === false) &&
        typeof value.nextAction === "string" && value.nextAction.startsWith("No edit was applied.");
      reviews.push({ start: i, end: i + 2, failed,
        key: JSON.stringify([review.snapshotHash, review.requirementsHash, review.requirements]) });
    } catch { /* Malformed or unknown observations remain protected evidence. */ }
  }
  const removed = new Set<number>();
  let output = messages;
  for (const [index, review] of reviews.entries()) {
    if (!exceeds(output)) break;
    if (!review.failed || !reviews.slice(index + 1).some(next => next.key === review.key)) continue;
    for (let i = review.start; i < review.end; i++) removed.add(i);
    // Whole assistant/observation pairs include provider replay records. Never
    // rewrite an opaque provider record or leave an orphaned observation.
    output = messages.filter((_, i) => !removed.has(i));
  }
  return output;
}


/** Bounded-v3 transport only. A pure layout preparation may fail before producing
 * any commands (for example a mistyped draft hash). Its exact failed call/result
 * pair, including opaque provider replay, can leave model context after a later
 * verified preparation supersedes it for the same owned draft revision and
 * source-inspection scope. Persisted checkpoints and every successful result stay
 * untouched. Latest feedback, mutations and unmatched failures remain protected. */
export function compactSupersededSpeechLayoutFailures<T extends Message>(messages: T[], exceeds: (messages: T[]) => boolean): T[] {
  if (!exceeds(messages)) return messages;
  const recent = new Set(messages.flatMap((m,i)=>m.role === "assistant" && m.tool_calls?.length ? [i] : []).slice(-2));
  const rows: Array<{index:number;key:string;failed:boolean;prepared:boolean}> = [];
  const digest=(v:unknown)=>typeof v === "string" && /^sha256:[a-f0-9]{64}$/.test(v);
  for(let i=0;i<messages.length-1;i++){
    const call=messages[i],reply=messages[i+1];
    if(call.role!=="assistant"||call.tool_calls?.length!==1||call.tool_calls[0].function.name!=="prepare_speech_layout"||reply.role!=="tool"||reply.tool_call_id!==call.tool_calls[0].id||messages[i+2]?.role==="tool"||typeof reply.content!=="string")continue;
    try{
      const args:unknown=JSON.parse(call.tool_calls[0].function.arguments??"null"),value:unknown=JSON.parse(reply.content);
      if(!object(args)||!object(args.draft)||!object(value)||typeof args.draft.id!=="string"||!args.draft.id.length||!Number.isInteger(args.draft.revision)||Number(args.draft.revision)<0||typeof args.inspectionRequestId!=="string"||!args.inspectionRequestId.length||typeof args.sourceRevision!=="string"||!args.sourceRevision.length||!Array.isArray(args.sourceItemIds)||!args.sourceItemIds.length||args.sourceItemIds.length>8||!args.sourceItemIds.every(id=>typeof id==="string"&&id.length>0)||new Set(args.sourceItemIds).size!==args.sourceItemIds.length)continue;
      const sourceIds=[...args.sourceItemIds].sort();
      const key=JSON.stringify([args.draft.id,args.draft.revision,args.inspectionRequestId,args.sourceRevision,sourceIds]);
      const failed=typeof value.error==="string"&&value.error.length>0&&value.hint==="Correct the input or ask a focused question."&&Object.keys(value).every(key=>key==="error"||key==="hint");
      const source=object(value.source)?value.source:undefined,coverage=object(value.coverage)?value.coverage:undefined;
      const prepared=value.version===1&&value.kind==="prepared-speech-layout"&&value.status==="prepared"&&digest(args.draft.hash)&&digest(value.snapshotHash)&&digest(value.candidateHash)&&Array.isArray(value.commands)&&value.commands.length>0&&Array.isArray(value.checks)&&value.checks.length===0&&value.omittedChecks===0&&source?.inspectionRequestId===args.inspectionRequestId&&source.sourceRevision===args.sourceRevision&&/^[a-f0-9]{64}$/.test(String(source.receiptHash))&&coverage?.layoutChecksComplete===true&&Array.isArray(coverage.sourceWindows)&&coverage.sourceWindows.every(w=>object(w)&&w.inspected===true)&&JSON.stringify(coverage.sourceWindows.map(w=>(w as Record<string,unknown>).itemId).sort())===JSON.stringify(sourceIds);
      rows.push({index:i,key,failed,prepared});
    }catch{/* Unknown, malformed or partial observations are never discarded. */}
  }
  const removed=new Set<number>();let output=messages;
  for(const [index,row] of rows.entries()){
    if(!exceeds(output))break;
    if(!row.failed||recent.has(row.index)||!rows.slice(index+1).some(next=>next.prepared&&next.key===row.key))continue;
    removed.add(row.index);removed.add(row.index+1);output=messages.filter((_,i)=>!removed.has(i));
  }
  return output;
}
