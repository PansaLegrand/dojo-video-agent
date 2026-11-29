import type { EditDraftQuery } from "../../../../agent-kit/src/index";
import {
  compileNativeAgentResult,
  type NativeAgentRequest,
} from "./agent-runtime";
import { executeVideoProjectCommands } from "./commands";
import {
  hashVideoProjectDocument,
  parseVideoProjectDocument,
} from "./document";
import { generatedTrackCommands } from "./agent-tracks";

/** Same native compilation/track placement as review, without requiring a draft
 * to satisfy its final completion checklist. No project writes or receipts. */
export async function inspectNativeEditDraft(
  request: NativeAgentRequest,
  edit: unknown,
  query: EditDraftQuery,
  options: { preserveAuthoredPaintOrder?: boolean } = {
    preserveAuthoredPaintOrder: true,
  },
) {
  const base = parseVideoProjectDocument(request.document);
  const compiled = await compileNativeAgentResult(request, edit);
  if (!compiled.proposal)
    throw Error("Draft inspection needs an editing proposal.");
  const first = executeVideoProjectCommands(base, compiled.proposal.commands);
  const placement = generatedTrackCommands(base, first.document, options);
  const document = placement.length
    ? executeVideoProjectCommands(base, [
        ...compiled.proposal.commands,
        ...placement,
      ]).document
    : first.document;
  const candidates: Array<Record<string, unknown>> = [];
  for (const item of document.items) {
    if (query.itemIds && !query.itemIds.includes(item.id)) continue;
    if (!query.nodeIds)
      candidates.push(item as unknown as Record<string, unknown>);
    else {
      const visit = (node: typeof item.node) => {
        if (query.nodeIds!.includes(node.id))
          candidates.push({ itemId: item.id, nodeId: node.id, node });
        for (const child of node.children ?? []) visit(child);
      };
      visit(item.node);
    }
  }
  const entries: Array<Record<string, unknown>> = [];
  let bytes = 0;
  let omitted = 0;
  for (const value of candidates.slice(
    query.offset,
    query.offset + query.limit,
  )) {
    const length = new TextEncoder().encode(JSON.stringify(value)).byteLength;
    const over = length > 12000;
    const entry = over
      ? {
          id: value.id,
          itemId: value.itemId,
          nodeId: value.nodeId,
          omitted: true,
          reason:
            "This item/node exceeds the bounded inspection view. Query specific child nodeIds.",
          nodeIds: flattenIds(value).slice(0, 12),
        }
      : value;
    const size = new TextEncoder().encode(JSON.stringify(entry)).byteLength;
    if (bytes + size > 24000) break;
    entries.push(entry);
    bytes += size;
    if (over) omitted++;
  }
  return {
    status: "compiled",
    snapshotHash: request.baseHash,
    candidateHash: await hashVideoProjectDocument(document),
    format: document.format,
    entries,
    coverage: {
      total: candidates.length,
      offset: query.offset,
      returned: entries.length,
      omitted,
      complete:
        query.offset === 0 && entries.length === candidates.length && !omitted,
      nextOffset:
        query.offset + entries.length < candidates.length
          ? query.offset + entries.length
          : null,
    },
    note: "Candidate inspection is not completion approval. Validate and render the exact draft before finalization.",
  };
}
function flattenIds(value: Record<string, unknown>): string[] {
  const ids: string[] = [];
  const visit = (v: unknown) => {
    if (!v || typeof v !== "object") return;
    if (Array.isArray(v)) {
      v.forEach(visit);
      return;
    }
    const r = v as Record<string, unknown>;
    if (typeof r.id === "string") ids.push(r.id);
    if (r.node) visit(r.node);
    if (r.children) visit(r.children);
  };
  visit(value);
  return ids;
}
