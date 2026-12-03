import { expect, it } from "vitest";
import {
  createVideoProjectDocument,
  hashVideoProjectDocument,
  canonicalSerialize,
} from "../packages/core/src/lib/video-project/document";
import {
  compileNativeAgentResult,
  type NativeAgentRequest,
  type NativeAgentResult,
} from "../packages/core/src/lib/video-project/agent-runtime";
import { nativeAuthoringSchema } from "../packages/core/src/lib/video-project/agent-authoring";
import {
  projectSpeechPreparation,
  speechPreparationCaptionContext,
} from "../packages/core/src/lib/video-project/speech-preparation";
import { withNativeSpeechStagePorts } from "../packages/core/src/lib/video-project/speech-stage-ports";
import { captionPairSettingsSchema } from "../packages/core/src/lib/video-project/caption-pair";
import {
  captionBatchManifestSchema,
  createCaptionBatchManifest,
  prepareCaptionTranslationBatch,
  assembleCaptionTranslationBatches,
  captionBatchModelContext,
} from "../packages/core/src/lib/video-project/caption-batches";
import { readNativeCaptionCues } from "../packages/core/src/lib/video-project/agent-readers";
import { compileNativeCompletionResponse } from "../packages/core/src/lib/video-project/completion-preflight";
import type { StageNativePorts } from "../packages/agent-kit/src/index";

async function fixture(longNeighbors = false) {
  const document = createVideoProjectDocument({
    width: 960,
    height: 540,
    fps: 30,
    durationInFrames: 360,
  });
  document.assets.media = {
    id: "media",
    type: "video",
    source: "local",
    name: "Synthetic source",
    durationSeconds: 20,
  };
  document.sources.media = { assetId: "media", revision: "original" };
  const long = "界".repeat(999) + ".";
  const words = [
    ["outside-left", "OUTSIDE_LEFT", 100, 400],
    ["lead", longNeighbors ? long : "Lead sentence.", 2100, 2400],
    ["filler-one", "um", 2800, 2900],
    ["subject", "All of you,", 3100, 3600],
    ["filler-two", "uh", 4000, 4100],
    ["verb", longNeighbors ? long : "know the speaker.", 4400, 5000],
    ["next", "The next sentence.", 5400, 5800],
    ["last", "A final sentence.", 6500, 6900],
    ["outside-right", "OUTSIDE_RIGHT", 11000, 11200],
    ["other-root", "OTHER_ROOT_ONE.", 12100, 12500],
    ["other-root-two", "OTHER_ROOT_TWO.", 13100, 13500],
  ].map(([id, text, startMs, endMs]) => ({
    id: String(id),
    text: String(text),
    startMs: Number(startMs),
    endMs: Number(endMs),
  }));
  document.evidence.e = {
    id: "e",
    sourceAssetId: "media",
    sourceRevision: "original",
    transcriptHash: "synthetic-only",
    language: "en",
    text: words.map((w) => w.text).join(" "),
    words,
  };
  document.items = [
    {
      id: "source-a",
      name: "First authorized window",
      trackId: "visual",
      node: {
        id: "source-a",
        type: "video",
        assetId: "media",
        from: 0,
        duration: 240,
        videoStartTime: 2,
        style: { width: 960, height: 540 },
      },
    },
    {
      id: "source-b",
      name: "Second authorized window",
      trackId: "visual",
      node: {
        id: "source-b",
        type: "video",
        assetId: "media",
        from: 300,
        duration: 60,
        videoStartTime: 12,
        style: { width: 960, height: 540 },
      },
    },
  ];
  const pairs = ["a", "b"].map((key) => ({
    sourceItemId: "source-" + key,
    evidenceId: "e",
    originalItemId: "en-" + key,
    translatedItemId: "es-" + key,
    trackId: "visual",
    originalLanguage: "en",
    translatedLanguage: "es",
    originalColor: "#FFFFFF",
    translatedColor: "#86DAD6",
  }));
  const speech = {
    cuts: ["filler-one", "filler-two"].map((id) => ({
      sourceItemId: "source-a",
      evidenceId: "e",
      wordIds: [id],
      mode: "remove" as const,
    })),
  };
  const projected = await projectSpeechPreparation(document, speech, pairs, 1),
    legacy = speechPreparationCaptionContext(projected),
    current = speechPreparationCaptionContext(projected, {
      speechContext: "retained-neighbors-v1",
    });
  const manifest = projected.preparation.manifests.find((m) =>
    legacy
      .readBatch(m, m.batches[0].id)
      .cues.some((c) => c.text === "All of you,"),
  )!;
  return {
    document,
    pairs,
    speech,
    projected,
    legacy,
    current,
    manifest,
    batch: manifest.batches[0],
    long,
  };
}
async function ports(f: Awaited<ReturnType<typeof fixture>>, enabled: boolean) {
  const request: NativeAgentRequest = {
    contract: "video-project-commands",
    version: 1,
    baseRevision: 0,
    baseHash: await hashVideoProjectDocument(f.document),
    document: f.document,
    instruction: "Remove the specified fillers and add bilingual captions.",
    context: { selectedItemIds: [], playheadFrame: 0 },
    authoring: {
      version: 1,
      scope: { kind: "project" },
      speechAuthoring: "source-plan-v1",
      speechCompletion: "source-fragments-v1",
      draftWorkspace: "owned-v1",
      ...(enabled ? { speechContext: "retained-neighbors-v1" as const } : {}),
    },
  };
  const base: StageNativePorts<NativeAgentResult> = {
    readableSourceItemIds: ["source-a", "source-b"],
    parsePair: (raw) => captionPairSettingsSchema.parse(raw),
    parseManifest: (raw) => captionBatchManifestSchema.parse(raw),
    createManifest: (p, n) => createCaptionBatchManifest(f.document, p, n),
    prepareBatch: (m, b, t) =>
      prepareCaptionTranslationBatch(f.document, m, b, t),
    assembleBatches: (m, b) =>
      assembleCaptionTranslationBatches(f.document, m, b),
    batchContext: captionBatchModelContext,
    readCues: (q, o) => readNativeCaptionCues(request, q, o),
    compileAnswer: (summary) =>
      compileNativeAgentResult(request, {
        outcome: "answer",
        summary,
        commands: [],
      }),
    compileFinal: (edit, completion) =>
      compileNativeCompletionResponse(request, {
        ...(edit as object),
        completion,
      }),
  };
  const native = withNativeSpeechStagePorts(request, base);
  const prepared = await native.speechPlanning!.prepare(f.speech, f.pairs, 1);
  await native.speechPlanning!.activate(prepared);
  return { request, native, prepared };
}
it("provides only retained neighboring English cues across cuts of the same original root", async () => {
  const f = await fixture(),
    packet = f.current.readBatch(f.manifest, f.batch.id),
    context = packet.sourceContext!;
  expect(packet.cues.map((c) => c.text)).toEqual(["All of you,"]);
  expect(context.before.map((c) => c.text)).toEqual(["Lead sentence."]);
  expect(context.after.map((c) => c.text)).toEqual([
    "know the speaker.",
    "The next sentence.",
  ]);
  expect(context.rootSourceItemId).toBe("source-a");
  expect(context.evidenceId).toBe("e");
  expect(context.language).toBe("en");
  expect(context.instruction).toMatch(/context only, not translation targets/);
  const json = JSON.stringify(context);
  for (const forbidden of [
    "OUTSIDE_LEFT",
    "OUTSIDE_RIGHT",
    "OTHER_ROOT",
    "All of you,",
    '"um"',
    '"uh"',
  ])
    expect(json).not.toContain(forbidden);
  expect(context.before.every((row) => !Object.hasOwn(row, "cueId"))).toBe(
    true,
  );
  expect(context.after.every((row) => !Object.hasOwn(row, "cueId"))).toBe(true);
  expect(context.after.map((row) => row.distance)).toEqual([1, 2]);
  expect(context.coverage.omittedByWindow).toBe(1);
  expect(context.coverage.truncated).toBe(true);
});
it("includes same-fragment neighbors and crosses only the original root's retained boundaries", async () => {
  const f = await fixture(),
    manifest = f.projected.preparation.manifests.find(
      (m) => m.totalCues === 3,
    )!,
    middle = manifest.batches[1],
    context = f.current.sourceContext(manifest, middle.id)!;
  expect(context.before.map((c) => c.text)).toEqual([
    "All of you,",
    "know the speaker.",
  ]);
  expect(context.after.map((c) => c.text)).toEqual(["A final sentence."]);
  expect(JSON.stringify(context)).not.toContain("The next sentence.");
  const other = f.projected.preparation.manifests.find(
      (m) => m.settings.sourceItemId === "source-b",
    )!,
    otherContext = f.current.sourceContext(other, other.batches[0].id)!;
  expect(otherContext.before).toEqual([]);
  expect(otherContext.after.map((c) => c.text)).toEqual(["OTHER_ROOT_TWO."]);
  expect(JSON.stringify(otherContext)).not.toContain("All of you,");
});
it("does not change active targets, coverage, translation validation or cleanup packets", async () => {
  const f = await fixture(),
    before = canonicalSerialize(f.projected),
    old = f.legacy.readBatch(f.manifest, f.batch.id),
    { sourceContext, ...active } = f.current.readBatch(f.manifest, f.batch.id);
  expect(JSON.stringify(active)).toBe(JSON.stringify(old));
  expect(Object.hasOwn(old, "sourceContext")).toBe(false);
  expect(f.legacy.sourceContext(f.manifest, f.batch.id)).toBeUndefined();
  const valid = [
    { cueId: old.cues[0].cueId, text: "A valid test translation" },
  ];
  expect(await f.current.prepareBatch(f.manifest, f.batch.id, valid)).toEqual(
    await f.legacy.prepareBatch(f.manifest, f.batch.id, valid),
  );
  await expect(
    f.current.prepareBatch(f.manifest, f.batch.id, [
      ...valid,
      { cueId: "neighbor-cue", text: sourceContext!.after[0].text },
    ]),
  ).rejects.toThrow(/every genuine cue/);
  expect(canonicalSerialize(f.projected)).toBe(before);
});
it("excludes every active cue when the translation batch contains multiple cues", async () => {
  const f = await fixture(),
    projected = await projectSpeechPreparation(
      f.document,
      f.speech,
      f.pairs,
      2,
    ),
    context = speechPreparationCaptionContext(projected, {
      speechContext: "retained-neighbors-v1",
    });
  const manifest = projected.preparation.manifests.find(
      (m) => m.totalCues === 3,
    )!,
    packet = context.readBatch(manifest, manifest.batches[0].id);
  expect(packet.cues.map((c) => c.text)).toEqual([
    "know the speaker.",
    "The next sentence.",
  ]);
  expect(packet.sourceContext!.before.map((c) => c.text)).toEqual([
    "Lead sentence.",
    "All of you,",
  ]);
  expect(packet.sourceContext!.after.map((c) => c.text)).toEqual([
    "A final sentence.",
  ]);
  for (const cue of packet.cues)
    expect(JSON.stringify(packet.sourceContext)).not.toContain(cue.text);
});
it("labels context with the declared original language rather than assuming English", async () => {
  const f = await fixture();
  f.document.evidence.e.language = "fr";
  for (const word of f.document.evidence.e.words) {
    if (word.id === "subject") word.text = "Vous tous,";
    if (word.id === "verb") word.text = "connaissez la personne.";
  }
  f.document.evidence.e.text = f.document.evidence.e.words
    .map((w) => w.text)
    .join(" ");
  const projected = await projectSpeechPreparation(
      f.document,
      f.speech,
      f.pairs.map((p) => ({ ...p, originalLanguage: "fr" })),
      1,
    ),
    context = speechPreparationCaptionContext(projected, {
      speechContext: "retained-neighbors-v1",
    });
  const manifest = projected.preparation.manifests.find((m) =>
      context
        .readBatch(m, m.batches[0].id)
        .cues.some((c) => c.text === "Vous tous,"),
    )!,
    neighbors = context.sourceContext(manifest, manifest.batches[0].id)!;
  expect(neighbors.language).toBe("fr");
  expect(neighbors.after[0].text).toBe("connaissez la personne.");
  expect(neighbors.instruction).not.toMatch(/English|Spanish/);
});
it("omits whole Unicode neighbor cues when the UTF-8 context budget is exhausted", async () => {
  const f = await fixture(true),
    context = f.current.sourceContext(f.manifest, f.batch.id)!;
  expect(
    new TextEncoder().encode(JSON.stringify(context)).byteLength,
  ).toBeLessThanOrEqual(4096);
  expect(context.coverage.omittedByBytes).toBeGreaterThan(0);
  expect(context.coverage.truncated).toBe(true);
  const allowed = new Set([f.long, "The next sentence."]);
  for (const row of [...context.before, ...context.after])
    expect(allowed.has(row.text)).toBe(true);
  expect(
    context.coverage.omittedBeforeByBytes +
      context.coverage.omittedAfterByBytes,
  ).toBe(context.coverage.omittedByBytes);
});
it("rejects stale/foreign context manifests and batch identities", async () => {
  const f = await fixture(),
    foreign = structuredClone(f.manifest);
  foreign.settings.sourceItemId = "source-b";
  expect(() => f.current.sourceContext(foreign, f.batch.id)).toThrow(
    /not part/,
  );
  expect(() => f.current.readBatch(f.manifest, "foreign-batch")).toThrow(
    /exact post-cut/,
  );
});
it("delivers the same context in staged batchContext and readCues only under the new saved flag", async () => {
  const f = await fixture(),
    old = await ports(f, false),
    current = await ports(f, true);
  expect(current.prepared).toEqual(old.prepared);
  expect(current.prepared).toEqual(f.projected.preparation);
  const oldBatch = old.native.batchContext(f.manifest, f.batch.id) as any,
    currentBatch = current.native.batchContext(f.manifest, f.batch.id) as any;
  const query = {
      snapshotHash: current.request.baseHash,
      sourceItemId: f.manifest.settings.sourceItemId,
      evidenceId: f.manifest.settings.evidenceId,
    },
    options = { cueRange: { offset: f.batch.offset, count: f.batch.count } };
  const oldPage = (await old.native.readCues(query, options)) as any,
    currentPage = (await current.native.readCues(query, options)) as any;
  expect(currentPage.sourceContext).toEqual(currentBatch.sourceContext);
  expect(currentPage.sourceContext.after[0].text).toBe("know the speaker.");
  const { sourceContext: _batchContext, ...restBatch } = currentBatch,
    { sourceContext: _pageContext, ...restPage } = currentPage;
  expect(JSON.stringify(restBatch)).toBe(JSON.stringify(oldBatch));
  expect(JSON.stringify(restPage)).toBe(JSON.stringify(oldPage));
  expect(Object.hasOwn(oldBatch, "sourceContext")).toBe(false);
  expect(Object.hasOwn(oldPage, "sourceContext")).toBe(false);
});
it("requires the existing speech preparation policy before enabling retained context", () => {
  const base = {
    version: 1,
    scope: { kind: "project" },
    draftWorkspace: "owned-v1",
    speechCompletion: "source-fragments-v1",
  };
  expect(
    nativeAuthoringSchema.safeParse({
      ...base,
      speechContext: "retained-neighbors-v1",
    }).success,
  ).toBe(false);
  expect(
    nativeAuthoringSchema.safeParse({
      ...base,
      speechAuthoring: "source-plan-v1",
      speechContext: "retained-neighbors-v1",
    }).success,
  ).toBe(true);
  expect(
    Object.hasOwn(
      nativeAuthoringSchema.parse({
        ...base,
        speechAuthoring: "source-plan-v1",
      }),
      "speechContext",
    ),
  ).toBe(false);
});
