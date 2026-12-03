import { describe, expect, it, vi } from "vitest";
import { createEditorToolset, completionHash, readBoundedGraphicsSchema, GRAPHICS_SCHEMA_PAGE_BYTES,
  type EditorToolPorts, type GraphicsSchemaPage, type GraphicsSchemaQuery } from "../packages/agent-kit/src/index";
import { nativeAgentGraphicsSchema, nativeAgentResponseSchema } from "../packages/core/src/lib/video-project/agent-schema";
import { completeAuthoringObservation } from "../packages/core/src/lib/video-project/authoring-feedback";

const size = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).byteLength;
async function pages(descriptor: unknown, query: GraphicsSchemaQuery) {
  const result: GraphicsSchemaPage[] = [];
  let cursor: string | undefined;
  do {
    const page = await readBoundedGraphicsSchema(descriptor, { ...query, ...(cursor ? { cursor } : {}) });
    expect(size(page)).toBeLessThanOrEqual(GRAPHICS_SCHEMA_PAGE_BYTES);
    expect(size(completeAuthoringObservation("inspect_graphics_schema", page))).toBeLessThan(6144);
    result.push(page);
    cursor = page.coverage.nextCursor ?? undefined;
    if (result.length > 200) throw new Error("Pagination did not terminate");
  } while (cursor);
  return result;
}
function toolFixture(bounded: boolean, full: unknown = nativeAgentGraphicsSchema({}, { installedGrammar: true })) {
  const inspectGraphicsSchema = vi.fn(async () => full);
  const ports: EditorToolPorts<string> = {
    ...(bounded ? { schemaReading: "bounded-v1" as const } : {}),
    inspectGraphicsSchema, graphicsFeatureGrammar: () => ({ schema: { type: "object", description: "Installed feature grammar." } }),
    inspectProject: async () => ({}), searchTranscript: async () => ({}), prepareSvgGraphic: async () => ({}),
    listAssets: async () => ({}), readCaptionCues: async () => ({}), readCaptionTrack: async () => ({}),
    prepareThreeScene: async () => ({}), proposeEdit: async () => "proposal", askUser: async () => "question",
    reviewEdit: async () => ({ checks: [] }),
    stages: { generalEditing: true, preparedCommands: false, planEditStages: async () => { throw new Error("unused"); },
      saveCaptionBatch: async () => { throw new Error("unused"); }, readEditArtifact: async () => ({}), resolvePreparedEdit: async (value) => value },
  };
  const tool = createEditorToolset({ ports, skills: [], profile: "local-editor-v14", snapshotHash: "snapshot",
    proposalSchema: nativeAgentResponseSchema() }).tools.find((entry) => entry.name === "inspect_graphics_schema")!;
  return { tool, inspectGraphicsSchema, read: (input: unknown) => tool.execute(input, new AbortController().signal) };
}

describe("bounded installed graphics schema discovery", () => {
  it("returns a small useful overview bound to the full original native schema", async () => {
    const descriptor = nativeAgentGraphicsSchema({}, { installedGrammar: true });
    const page = await readBoundedGraphicsSchema(descriptor, { kind: "native" });
    expect(page).toMatchObject({ version: 1, kind: "graphics-schema-page", schemaKind: "native", mode: "overview",
      schemaHash: (await completionHash(descriptor)).slice(7), coverage: { complete: false } });
    expect(page.entries?.find((entry) => entry.key === "node")).toEqual({ key: "node", path: ["node"], type: "object", omitted: true });
    expect(page.guidance?.join(" ")).toMatch(/prepare_text_overlay/);
    expect(page.guidance?.join(" ")).toMatch(/lineHeight is a multiplier/);
    expect(size(page)).toBeLessThan(3500);
    expect(size(completeAuthoringObservation("inspect_graphics_schema", page))).toBeLessThan(6144);
  });
  it("preserves exact installed field constraints and descriptions on targeted reads", async () => {
    const descriptor = nativeAgentGraphicsSchema({}, { installedGrammar: true }) as any;
    for (const field of ["fontSize", "lineHeight", "transformOrigin", "color", "fontWeight", "height"]) {
      const page = await readBoundedGraphicsSchema(descriptor, { kind: "native", path: ["node", "properties", "style", "properties", field] });
      expect(page.mode).toBe("value");
      expect(page.coverage.complete).toBe(true);
      expect(page.value).toEqual(descriptor.node.properties.style.properties[field]);
    }
  });
  it("pages complete property descriptors without losing or clipping any field", async () => {
    const descriptor = { properties: Object.fromEntries(Array.from({ length: 70 }, (_, i) => [`field-${String(i).padStart(3, "0")}`, {
      type: "string", description: `Field ${i}: ${"完整描述 ".repeat(30)}`, enum: ["a", "b"],
    }])) };
    const result = await pages(descriptor, { kind: "native", path: ["properties"] });
    expect(result.length).toBeGreaterThan(1);
    const entries = result.flatMap((page) => page.entries!);
    expect(entries.every((entry) => !entry.omitted)).toBe(true);
    expect(Object.fromEntries(entries.map((entry) => [entry.key, entry.value]))).toEqual(descriptor.properties);
    expect(result.every((page) => !page.coverage.complete)).toBe(true);
    expect(result.at(-1)?.coverage.remaining).toBe(0);
  });
  it("pages array examples in their original order", async () => {
    const values = Array.from({ length: 40 }, (_, i) => ({ name: `example-${i}`, text: "x".repeat(200) }));
    const result = await pages({ examples: values }, { kind: "three", path: ["examples"] });
    expect(result.length).toBeGreaterThan(1);
    expect(result.flatMap((page) => page.entries!.map((entry) => entry.value))).toEqual(values);
  });
  it("reports oversized child omissions and allows lossless Unicode description paging", async () => {
    const description = "😀读完整说明\n\"quoted\" ".repeat(1500);
    const descriptor = { properties: { large: { description, type: "string" }, small: { type: "number" } } };
    const parent = await readBoundedGraphicsSchema(descriptor, { kind: "native", path: ["properties"] });
    expect(parent.entries?.find((entry) => entry.key === "large")).toMatchObject({ omitted: true, path: ["properties", "large"] });
    expect(parent.coverage).toMatchObject({ complete: false, omittedDetails: 1, nextCursor: null });
    const result = await pages(descriptor, { kind: "native", path: ["properties", "large", "description"] });
    expect(result.length).toBeGreaterThan(1);
    expect(result.map((page) => page.text).join("")).toBe(description);
    expect(result.every((page) => page.offsetUnit === "unicode-code-points")).toBe(true);
  });
  it("rejects cursors from a stale schema, another path, another kind or overview", async () => {
    const descriptor = { a: "x".repeat(10000), b: "y".repeat(10000) };
    const first = await readBoundedGraphicsSchema(descriptor, { kind: "native", path: ["a"] });
    const cursor = first.coverage.nextCursor!;
    for (const [value, query] of [
      [{ ...descriptor, b: "changed" }, { kind: "native", path: ["a"], cursor }],
      [descriptor, { kind: "native", path: ["b"], cursor }],
      [descriptor, { kind: "three", path: ["a"], cursor }],
      [descriptor, { kind: "native", cursor }],
    ] as const) await expect(readBoundedGraphicsSchema(value, query as GraphicsSchemaQuery)).rejects.toThrow(/stale|another query/);
    await expect(readBoundedGraphicsSchema(descriptor, { kind: "native", path: ["a"], cursor: cursor.replace(/gsp1\.\d+/, "gsp1.999999") })).rejects.toThrow(/beyond/);
  });
  it.each([["__proto__"], ["constructor"], ["prototype"], ["missing"], ["items", "01"]])("rejects foreign or reserved path %j", async (...path) => {
    await expect(readBoundedGraphicsSchema({ items: [1] }, { kind: "native", path })).rejects.toThrow(/Schema path/);
  });
  it("keeps the same hashes and page order for reordered object properties", async () => {
    const first = await readBoundedGraphicsSchema({ b: 2, a: 1 }, { kind: "native" });
    const reordered = await readBoundedGraphicsSchema({ a: 1, b: 2 }, { kind: "native" });
    expect(first).toEqual(reordered);
  });
  it("keeps flag-absent tool definitions and observations on the legacy full descriptor path", async () => {
    const descriptor = nativeAgentGraphicsSchema({}, { installedGrammar: true });
    const legacy = toolFixture(false, descriptor), bounded = toolFixture(true, descriptor);
    expect((legacy.tool.parameters as any).properties).not.toHaveProperty("path");
    expect((legacy.tool.parameters as any).properties).not.toHaveProperty("cursor");
    expect((bounded.tool.parameters as any).properties).toHaveProperty("path");
    expect((bounded.tool.parameters as any).properties).toHaveProperty("cursor");
    expect(legacy.tool.description).not.toContain("compact index");
    expect(await legacy.read({})).toEqual({ kind: "observation", value: descriptor });
    expect(await bounded.read({})).toMatchObject({ kind: "observation", value: { kind: "graphics-schema-page", schemaKind: "native" } });
    await expect(legacy.read({ path: [] })).rejects.toThrow(/Unknown tool field/);
    expect(legacy.inspectGraphicsSchema).toHaveBeenCalledWith(expect.any(AbortSignal), { kind: "native" });
  });
  it.each(["native", "macro", "three", "clip", "mask", "effect"])("wraps full %s descriptors after their existing generation", async (kind) => {
    const fixture = toolFixture(true, { version: 1, kind, parameters: { description: "Exact installed grammar" } });
    const result = await fixture.read({ kind, path: [] });
    expect(result).toMatchObject({ kind: "observation", value: { kind: "graphics-schema-page", schemaKind: kind, coverage: { complete: true } } });
    if (["clip", "mask", "effect"].includes(kind)) expect(fixture.inspectGraphicsSchema).not.toHaveBeenCalled();
    else expect(fixture.inspectGraphicsSchema).toHaveBeenCalledTimes(1);
  });
});
