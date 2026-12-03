import { completionHash } from "./completion.js";

/** Leaves room for the host's authoringUnits envelope within a 6 KiB observation. */
export const GRAPHICS_SCHEMA_PAGE_BYTES = 5120;
export type GraphicsSchemaQuery = {
  kind: string;
  macro?: string;
  path?: string[];
  cursor?: string;
};
type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type Entry = { key: string; path: string[]; type: string; value?: Json; omitted?: true };
export type GraphicsSchemaPage = {
  version: 1;
  kind: "graphics-schema-page";
  schemaKind: string;
  schemaHash: string;
  queryHash: string;
  query: { kind: string; macro?: string };
  path: string[];
  mode: "overview" | "object" | "array" | "string" | "value";
  coverage: {
    /** True only when this response contains the entire selected value exactly. */
    complete: boolean;
    total: number;
    offset: number;
    returned: number;
    remaining: number;
    omittedDetails: number;
    nextCursor: string | null;
  };
  usage: string;
  guidance?: string[];
  entries?: Entry[];
  value?: Json;
  text?: string;
  offsetUnit?: "unicode-code-points";
};
const encoder = new TextEncoder();
const bytes = (value: unknown) => encoder.encode(JSON.stringify(value)).byteLength;
const type = (value: Json) => value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
const usage = "Repeat the same kind, macro and path with nextCursor. Omitted entry values are available at their exact path. An overview is an index, not the complete grammar. Path [] reads the root. Coverage.complete refers only to the selected value in this response.";
const guidance = [
  "For a simple title, lower-third or text callout, prefer prepare_text_overlay when available and reuse its prepared command. Use genuine source words with anchorSpeech when speech binding is needed.",
  "Native node.type is a primitive; installed macros use node.macro and their documented parameters. Read kind:macro for its index, then the named macro and path:['parameters'].",
  "Canvas lengths such as fontSize, width, height, left and top are numeric pixels; lineHeight is a multiplier. Root node starts are composition frames; nested node starts are parent-local frames; animation frames are local to the animated node. Node durations are frame counts. videoStartTime/audioStartTime offsets are seconds; caption cue and source-word times are milliseconds.",
  "Native fields: path:['node','properties']; style fields: path:['node','properties','style','properties']; exact font-size descriptor: append 'fontSize'. Animation syntax: path:['animation']; valid examples: path:['examples']. For other kinds start with path:[] and follow entry paths.",
];

function checkedPath(raw: unknown): string[] {
  if (!Array.isArray(raw) || raw.length > 32 || raw.some((part) =>
    typeof part !== "string" || !part.length || part.length > 160 ||
    ["__proto__", "constructor", "prototype"].includes(part)) || bytes(raw) > 1024)
    throw new Error("Schema path must contain at most 32 bounded, ordinary property names (or array indices), within 1024 UTF-8 bytes.");
  return raw as string[];
}
function atPath(root: Json, path: string[]): Json {
  let value = root;
  for (const part of path) {
    if (value === null || typeof value !== "object" ||
      (Array.isArray(value) && !/^(0|[1-9]\d*)$/.test(part)) ||
      !Object.prototype.hasOwnProperty.call(value, part))
      throw new Error("Schema path does not exist. Read the overview or its parent path and use an exact returned entry path.");
    value = (value as Record<string, Json>)[part]!;
  }
  return value;
}

/** Pure, portable discovery over the exact descriptor produced by the installed host.
 * Hashes identify schema/query bytes; cursors are pagination identities, not authority.
 * No renderer grammar, validation rule, source evidence or saved edit is replaced here. */
export async function readBoundedGraphicsSchema(
  descriptor: unknown,
  query: GraphicsSchemaQuery,
): Promise<GraphicsSchemaPage> {
  if (typeof query.kind !== "string" || !/^[a-z][a-z-]{0,31}$/.test(query.kind) ||
    (query.macro !== undefined && (query.kind !== "macro" || typeof query.macro !== "string" || !query.macro.length || query.macro.length > 64)))
    throw new Error("Choose a valid installed schema kind; only kind:macro accepts a bounded macro name.");
  const root = JSON.parse(JSON.stringify(descriptor)) as Json;
  const path = checkedPath(query.path === undefined ? [] : query.path);
  const overview = query.path === undefined;
  const selected = atPath(root, path);
  const selection = { kind: query.kind, ...(query.macro === undefined ? {} : { macro: query.macro }) };
  const schemaHash = (await completionHash(root)).slice(7);
  const queryHash = (await completionHash({ ...selection, path, overview })).slice(7);
  const cursor = (offset: number) => `gsp1.${offset}.${schemaHash}.${queryHash}`;
  let offset = 0;
  if (query.cursor !== undefined) {
    if (typeof query.cursor !== "string" || query.cursor.length > 256)
      throw new Error("Schema cursor must be the bounded nextCursor from the same schema and query.");
    const match = /^gsp1\.(0|[1-9]\d*)\.([a-f0-9]{64})\.([a-f0-9]{64})$/.exec(query.cursor);
    if (!match || match[2] !== schemaHash || match[3] !== queryHash || !Number.isSafeInteger(Number(match[1])))
      throw new Error("Schema cursor is stale or belongs to another query. Read the same kind/macro/path again without a cursor.");
    offset = Number(match[1]);
  }
  const base = { version: 1 as const, kind: "graphics-schema-page" as const, schemaKind: query.kind,
    schemaHash, queryHash, query: selection, path, usage };
  const coverage = (total: number, returned: number, omittedDetails = 0) => ({
    complete: !overview && offset === 0 && returned === total && omittedDetails === 0,
    total, offset, returned, remaining: total - offset - returned, omittedDetails,
    nextCursor: offset + returned < total ? cursor(offset + returned) : null,
  });
  if (!overview && offset === 0) {
    const whole: GraphicsSchemaPage = { ...base, mode: "value", coverage: coverage(1, 1), value: selected };
    if (bytes(whole) <= GRAPHICS_SCHEMA_PAGE_BYTES) return whole;
  }
  if (!overview && typeof selected === "string") {
    const points = Array.from(selected), total = points.length;
    if (offset >= total) throw new Error("Schema cursor is beyond this value; start again without a cursor.");
    const page = (count: number): GraphicsSchemaPage => ({ ...base, mode: "string", offsetUnit: "unicode-code-points",
      coverage: coverage(total, count), text: points.slice(offset, offset + count).join("") });
    let low = 0, high = total - offset;
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      if (bytes(page(mid)) <= GRAPHICS_SCHEMA_PAGE_BYTES) low = mid; else high = mid - 1;
    }
    if (!low) throw new Error("Schema path metadata exceeds the page budget; request a shorter parent path.");
    return page(low);
  }
  if (selected === null || typeof selected !== "object")
    throw new Error("This scalar schema value has no further pages; read its exact path without a cursor.");
  const keys = Array.isArray(selected) ? selected.map((_, index) => String(index)) : Object.keys(selected).sort();
  if (offset > keys.length || (offset === keys.length && offset !== 0))
    throw new Error("Schema cursor is beyond this value; start again without a cursor.");
  const entries: Entry[] = [];
  const page = (values: Entry[]): GraphicsSchemaPage => ({ ...base,
    mode: overview ? "overview" : Array.isArray(selected) ? "array" : "object",
    ...(overview ? { guidance } : {}), entries: values,
    coverage: coverage(keys.length, values.length, values.filter((entry) => entry.omitted).length),
  });
  for (const key of keys.slice(offset)) {
    const child = (selected as Record<string, Json>)[key]!;
    const entry: Entry = { key, path: [...path, key], type: type(child), ...(overview ? { omitted: true as const } : { value: child }) };
    if (bytes(page([...entries, entry])) <= GRAPHICS_SCHEMA_PAGE_BYTES) { entries.push(entry); continue; }
    // Keep a normal-sized child intact on the next page; only delegate children
    // that cannot fit even alone, so no description is silently shortened.
    if (!overview && bytes(page([entry])) <= GRAPHICS_SCHEMA_PAGE_BYTES) break;
    const omitted: Entry = { key, path: entry.path, type: entry.type, omitted: true };
    if (bytes(page([...entries, omitted])) > GRAPHICS_SCHEMA_PAGE_BYTES) break;
    entries.push(omitted);
  }
  const result = page(entries);
  if ((keys.length > offset && !entries.length) || bytes(result) > GRAPHICS_SCHEMA_PAGE_BYTES)
    throw new Error("Installed schema path metadata exceeds the bounded page budget. Request a shorter parent path.");
  return result;
}
