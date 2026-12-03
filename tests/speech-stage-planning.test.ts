import { expect, it, vi } from "vitest";
import {
  builtInSkills,
  completionCanonical,
  completionHash,
  createEditorHostTools,
  runEditingStages,
  transitionEditStagePlan,
  STAGED_EDIT_POLICY,
  type EditArtifactRef,
  type EditStagePort,
  type StageCoordinatorState,
  type StageCoordinatorRecords,
  type StageNativePorts,
  type StageModelInvocation,
  type PreviewRepairEvidence,
} from "../packages/agent-kit/src/index";
import { createVideoToolset } from "../packages/agent/src/tools";
import {
  compileNativeAgentResult,
  type NativeAgentRequest,
  type NativeAgentResult,
} from "../packages/core/src/lib/video-project/agent-runtime";
import {
  compileNativeCompletionResponse,
  validateNativeCompletionRequirements,
} from "../packages/core/src/lib/video-project/completion-preflight";
import {
  createVideoProjectDocument,
  hashVideoProjectDocument,
  canonicalSerialize,
} from "../packages/core/src/lib/video-project/document";
import { executeVideoProjectCommands } from "../packages/core/src/lib/video-project/commands";
import { captionPairSettingsSchema } from "../packages/core/src/lib/video-project/caption-pair";
import {
  captionBatchManifestSchema,
  createCaptionBatchManifest,
  prepareCaptionTranslationBatch,
  assembleCaptionTranslationBatches,
  captionBatchModelContext,
} from "../packages/core/src/lib/video-project/caption-batches";
import { readNativeCaptionCues } from "../packages/core/src/lib/video-project/agent-readers";
import { withNativeSpeechStagePorts } from "../packages/core/src/lib/video-project/speech-stage-ports";
import { sourceWindow } from "../packages/core/src/lib/video-project/source-clock";

const signal = () => new AbortController().signal;
async function fixture(count = 8) {
  const document = createVideoProjectDocument({
    width: 960,
    height: 540,
    fps: 30,
    durationInFrames: count * 30,
  });
  document.assets.speech = {
    id: "speech",
    name: "Synthetic timed speech",
    type: "video",
    source: "local",
    durationSeconds: count,
    width: 960,
    height: 540,
  };
  document.sources.speech = {
    assetId: "speech",
    revision: "original-v1",
    contentHash: "a".repeat(64),
  };
  const words = Array.from({ length: count }, (_, i) => ({
    id: "w" + i,
    text: i === 1 || i === 5 ? "uh" : `Sentence ${i}.`,
    startMs: i * 1000 + 100,
    endMs: i * 1000 + 500,
  }));
  // Synthetic word timing exercises real native compilation; it is not ASR/provider evidence.
  document.evidence.e = {
    id: "e",
    sourceAssetId: "speech",
    sourceRevision: "original-v1",
    transcriptHash: "synthetic-fixture",
    language: "en",
    text: words.map((w) => w.text).join(" "),
    words,
  };
  document.items = [
    {
      id: "source",
      name: "Original speech",
      trackId: "visual",
      node: {
        id: "source",
        type: "video",
        assetId: "speech",
        from: 0,
        duration: count * 30,
        videoStartTime: 0,
        volume: 1,
        style: {
          position: "absolute",
          left: 0,
          top: 0,
          width: 960,
          height: 540,
          objectFit: "contain",
        },
      },
    },
  ];
  const request: NativeAgentRequest = {
    contract: "video-project-commands",
    version: 1,
    baseRevision: 0,
    baseHash: await hashVideoProjectDocument(document),
    document,
    instruction:
      "Remove the specified fillers, then add faithful English and Spanish captions and an editable badge.",
    context: { selectedItemIds: [], playheadFrame: 0 },
    authoring: {
      version: 1,
      scope: { kind: "project" },
      speechAuthoring: "source-plan-v1",
      speechCompletion: "source-fragments-v1",
      draftWorkspace: "owned-v1",
    },
  };
  const pair = {
    sourceItemId: "source",
    evidenceId: "e",
    originalItemId: "en",
    translatedItemId: "es",
    trackId: "visual",
    originalLanguage: "en",
    translatedLanguage: "es",
    originalColor: "#ffffff",
    translatedColor: "#86dad6",
  };
  const speech = {
    cuts: [1, 5].map((i) => ({
      sourceItemId: "source",
      evidenceId: "e",
      wordIds: ["w" + i],
      mode: "remove" as const,
    })),
  };
  const requirements = [
    { id: "badge", kind: "item_present" as const, itemId: "badge" },
  ];
  const binding = {
    projectId: "project",
    runId: "run",
    baseHash: request.baseHash,
    instructionHash: await completionHash(request.instruction),
    sourceHash: await completionHash(document.sources),
    scopeHash: await completionHash({ kind: "project" }),
    profile: "local-editor-v14",
    modelIdentity: "scripted-no-provider",
  };
  let state: StageCoordinatorState | null = null;
  const values = new Map<string, unknown>();
  const port: EditStagePort = {
    load: async () => (state ? structuredClone(state.plan) : null),
    initialize: async (plan) => {
      if (state) throw Error("Already initialized");
      state = { plan: structuredClone(plan), artifacts: {} };
      return { plan, created: true };
    },
    transition: async (event, expectedRevision) => {
      if (!state) throw Error("Missing plan");
      const result = await transitionEditStagePlan(state.plan, event, {
        expectedRevision,
        now: new Date().toISOString(),
      });
      state.plan = result.plan;
      return result;
    },
    putArtifact: async (kind, value) => {
      if (!state) throw Error("Missing plan");
      const sha256 = await completionHash(value),
        ref: EditArtifactRef = {
          version: 1,
          id: "artifact:" + sha256.slice(7),
          runId: binding.runId,
          bindingHash: await completionHash(binding),
          kind,
          sha256,
          sizeBytes: new TextEncoder().encode(completionCanonical(value))
            .byteLength,
        };
      values.set(ref.id, structuredClone(value));
      state.artifacts[ref.id] = { ref };
      return ref;
    },
    readArtifact: async (ref) => {
      const value = values.get(ref.id);
      if ((await completionHash(value)) !== ref.sha256)
        throw Error("Artifact content changed");
      return structuredClone(value);
    },
  };
  const records: StageCoordinatorRecords<NativeAgentResult> = {
    read: async () => (state ? structuredClone(state) : null),
    accountPlanning: async (stageId, attemptId) => {
      const plan = (await port.load())!;
      await port.transition(
        {
          type: "record_usage",
          operationId: "scripted-planning",
          stageId,
          attemptId,
          usage: {
            modelCalls: 1,
            toolCalls: 1,
            inputTokens: 10,
            outputTokens: 10,
            usageKnown: true,
          },
        },
        plan.revision,
      );
    },
    saveReview: async (stageId, ref) => {
      state!.lastReviews ??= {};
      state!.lastReviews[stageId] = ref;
    },
    saveCandidate: async (ref) => {
      state!.savedCandidateRef = ref;
    },
    checkpoint: async () => undefined,
  };
  const base: StageNativePorts<NativeAgentResult> = {
    readableSourceItemIds: ["source"],
    validateRequirements: (r) => {
      validateNativeCompletionRequirements(r, document);
    },
    parsePair: (r) => captionPairSettingsSchema.parse(r),
    parseManifest: (r) => captionBatchManifestSchema.parse(r),
    createManifest: vi.fn((p, n) => createCaptionBatchManifest(document, p, n)),
    prepareBatch: vi.fn((m, b, t) =>
      prepareCaptionTranslationBatch(document, m, b, t),
    ),
    assembleBatches: vi.fn((m, b) =>
      assembleCaptionTranslationBatches(document, m, b),
    ),
    batchContext: captionBatchModelContext,
    readCues: vi.fn((q, o) => readNativeCaptionCues(request, q, o)),
    compileAnswer: (s) =>
      compileNativeAgentResult(request, {
        outcome: "answer",
        summary: s,
        commands: [],
      }),
    compileFinal: (edit, completion) =>
      compileNativeCompletionResponse(
        request,
        { ...(edit as object), completion },
        {
          validateSourceRequirements: true,
          preserveAuthoredPaintOrder: true,
          preciseSpeechDiagnostics: true,
        },
      ),
  };
  const freshNative = () => withNativeSpeechStagePorts(request, base);
  const common = {
    port,
    records,
    binding,
    snapshotHash: request.baseHash,
    modelIdentity: binding.modelIdentity,
    run: {
      instruction: request.instruction!,
      createdAt: new Date().toISOString(),
    },
    history: [],
    generalEditing: true as const,
    deriveCaptionPlan: true as const,
    reviewReferences: true as const,
    phaseScopedTools: true as const,
    policy: { ...STAGED_EDIT_POLICY, captionBatchSize: 100 },
    signal: signal(),
  };
  return {
    document,
    request,
    pair,
    speech,
    requirements,
    base,
    freshNative,
    common,
    values,
    state: () => state!,
  };
}
const badge = {
  type: "insertGraphic",
  itemId: "badge",
  trackId: "visual",
  name: "Editable badge",
  node: {
    id: "badge",
    type: "shape",
    shape: { kind: "rect" },
    from: 0,
    duration: 30,
    style: {
      position: "absolute",
      left: 20,
      top: 20,
      width: 100,
      height: 60,
      fill: "#2255aa",
    },
  },
};
function session(
  f: Awaited<ReturnType<typeof fixture>>,
  options: StageModelInvocation<NativeAgentResult>,
) {
  const evidence = new Map<string, PreviewRepairEvidence>();
  // This is a receipt-contract stub only. Actual source/output pixels have their separate browser gate.
  const host = createEditorHostTools<NativeAgentResult>({
    profile: "local-editor-v14",
    ports: {
      request_project_preview: async (input: any) => {
        const ref = input.candidateRef as EditArtifactRef,
          record = f.values.get(ref.id) as any,
          id = "preview:" + ref.sha256.slice(7, 30);
        evidence.set(id, {
          requestId: id,
          receiptHash: "b".repeat(64),
          candidateRef: ref,
          snapshotHash: f.request.baseHash,
          renderHash: record.receipt.previewHash,
          frames: input.frames,
          audio: "not-inspected",
        });
        return {
          kind: "observation",
          value: {
            projectPreview: {
              requestRef: { kind: "project-preview", id, hash: "c".repeat(64) },
              status: "fulfilled",
            },
          },
        };
      },
    },
  });
  const set = createVideoToolset(f.request, builtInSkills(), host, {
    profile: "local-editor-v14",
    agentKitVersion: "0.2.12",
    stages: options.stages,
    previewEvidence: async (id) => {
      const value = evidence.get(id);
      if (!value) throw Error("Missing owned fixture preview");
      return value;
    },
  });
  const call = async (name: string, args: unknown) => {
    const tool = set.tools.find((t) => t.name === name);
    if (!tool) throw Error("Unavailable " + name);
    return (await tool.execute(args, signal())) as any;
  };
  return { set, call, evidence };
}
async function plan(
  f: Awaited<ReturnType<typeof fixture>>,
  options: StageModelInvocation<NativeAgentResult>,
) {
  const s = session(f, options);
  return (
    await s.call("plan_edit_stages", {
      requirements: f.requirements,
      captionPairs: [f.pair],
      speech: f.speech,
    })
  ).result as NativeAgentResult;
}
async function translate(
  f: Awaited<ReturnType<typeof fixture>>,
  options: StageModelInvocation<NativeAgentResult>,
  seen: Set<string>,
) {
  const context = options.stageContext as any,
    batch = context.captionBatch,
    s = session(f, options);
  expect(s.set.tools.some((t) => t.name === "create_edit_draft")).toBe(false);
  const page = (
    await s.call("read_caption_cues", {
      sourceItemId: batch.sourceItemId,
      evidenceId: batch.evidenceId,
    })
  ).value;
  expect(page.snapshotHash).toBe(f.request.baseHash);
  expect(page.candidateHash).not.toBe(f.request.baseHash);
  expect(page.candidateHash).toBe(batch.candidateHash);
  expect(page.preparationHash).toBe(batch.sourcePreparationHash);
  expect(page.coverage.complete).toBe(true);
  expect(page.cues.every((c: any) => !c.text.includes("uh"))).toBe(true);
  for (const cue of page.cues) {
    const ownedCue = batch.sourceItemId + ":" + cue.cueId;
    expect(seen.has(ownedCue)).toBe(false);
    seen.add(ownedCue);
  }
  return (
    await s.call("save_caption_batch", {
      translations: page.cues.map((c: any) => ({
        cueId: c.cueId,
        text: "Traducción " + c.text,
      })),
    })
  ).result as NativeAgentResult;
}

it("freezes cuts before translation, resumes remaining fragments, and reviews the current draft with one prepared prefix", async () => {
  const f = await fixture(),
    before = canonicalSerialize(f.document),
    seen = new Set<string>();
  let planning = 0,
    translated = 0,
    interrupted = false,
    assembly = 0;
  const invoke = async (
    options: StageModelInvocation<NativeAgentResult>,
  ): Promise<NativeAgentResult> => {
    if (!options.stageContext) {
      planning++;
      return plan(f, options);
    }
    const context = options.stageContext as any,
      requirements = options.stages.completionState!.requirements;
    expect(requirements).toHaveLength(2);
    expect(requirements.filter((r) => r.kind === "caption_pair")).toHaveLength(
      1,
    );
    expect(requirements.find((r) => r.kind === "caption_pair")).toMatchObject({
      sourceItemId: "source",
      originalItemId: "en",
      translatedItemId: "es",
    });
    if (context.activeStage.kind === "caption_batch") {
      if (translated === 1 && !interrupted) {
        interrupted = true;
        throw Error("Simulated interruption after first saved translation");
      }
      const reply = await translate(f, options, seen);
      translated++;
      return reply;
    }
    assembly++;
    expect(context.activeStage.kind).toBe("assemble");
    expect(context.speechPreparation.fragments).toHaveLength(3);
    const prepared = (await options.stages.resolvePreparedEdit(
      { outcome: "proposal", summary: "Inspect prepared speech", commands: [] },
      signal(),
    )) as any;
    expect(
      prepared.commands.filter((c: any) => c.type === "cutSpeech"),
    ).toHaveLength(2);
    expect(
      await options.stages.resolvePreparedEdit(prepared, signal()),
    ).toEqual(prepared);
    for (const cut of [
      { type: "cutSpeech", ...f.speech.cuts[0] },
      { type: "removeTimelineRange", from: 0, duration: 1 },
      { type: "splitItem", id: "source", frame: 1 },
      { type: "trimItem", id: "source", from: 0, duration: 1 },
      {
        type: "set",
        target: { kind: "node", itemId: "source", nodeId: "source" },
        path: ["videoStartTime"],
        value: 1,
      },
    ])
      await expect(
        options.stages.resolvePreparedEdit(
          { ...prepared, commands: [...prepared.commands, cut] },
          signal(),
        ),
      ).rejects.toThrow(/frozen before translation/);
    const s = session(f, options),
      created = (
        await s.call("create_edit_draft", {
          summary: "Prepared captions and badge",
          commands: [],
        })
      ).value.draftWorkspace;
    const inspected = (
      await s.call("inspect_edit_draft", { draft: created.draft, limit: 12 })
    ).value.inspection;
    expect(inspected.status).toBe("compiled");
    expect(inspected.candidateHash).not.toBe(f.request.baseHash);
    expect(inspected.entries.filter((i: any) => i.caption)).toHaveLength(6);
    const failed = (await s.call("review_edit", { draft: created.draft })).value
      .completionPreflight;
    expect(failed.status).toBe("failed");
    const updated = (
      await s.call("patch_edit_draft", {
        draft: created.draft,
        changes: [{ index: 0, deleteCount: 0, commands: [badge] }],
      })
    ).value.draftWorkspace;
    await expect(
      s.call("inspect_edit_draft", { draft: created.draft }),
    ).rejects.toThrow(/stale/);
    const review = (await s.call("review_edit", { draft: updated.draft })).value
      .completionPreflight;
    expect(review.status, JSON.stringify(review.checks)).toBe("passed");
    expect(review.requirements).toHaveLength(2);
    const saved = f.values.get(review.reviewRef.id) as any;
    expect(
      saved.edit.commands.filter((c: any) => c.type === "cutSpeech"),
    ).toHaveLength(2);
    expect(
      saved.edit.commands.filter(
        (c: any) => c.type === "addItem" && c.item.caption,
      ),
    ).toHaveLength(6);
    await s.call("request_project_preview", { reviewed: true, frames: [10] });
    const proof = [...s.evidence.values()][0];
    return (
      await s.call("propose_edit", {
        reviewed: true,
        previewReport: {
          requestId: proof.requestId,
          receiptHash: proof.receiptHash,
          issues: [],
        },
      })
    ).result;
  };
  await expect(
    runEditingStages({ ...f.common, native: f.freshNative(), invoke }),
  ).rejects.toThrow("Simulated interruption");
  const afterInterruption = structuredClone(f.state()),
    completed = afterInterruption.plan.stages.filter(
      (s) => s.kind === "caption_batch" && s.status === "completed",
    );
  expect(completed).toHaveLength(1);
  const frozenHash = afterInterruption.plan.requirementsHash,
    firstOutput = completed[0].outputs[0];
  const result = await runEditingStages({
    ...f.common,
    native: f.freshNative(),
    invoke,
  });
  expect(result.outcome).toBe("proposal");
  expect([planning, translated, assembly]).toEqual([1, 3, 1]);
  expect(f.state().plan.requirementsHash).toBe(frozenHash);
  expect(
    f.state().plan.stages.find((s) => s.id === completed[0].id)!.outputs[0],
  ).toEqual(firstOutput);
  const after = executeVideoProjectCommands(
    f.document,
    result.proposal!.commands,
  ).document;
  expect(after.items.filter((i) => i.caption)).toHaveLength(6);
  expect(after.format.durationInFrames).toBe(
    f.document.format.durationInFrames - 24,
  );
  expect(after.evidence).toEqual(f.document.evidence);
  expect(after.sources).toEqual(f.document.sources);
  expect(
    after.items
      .filter((i) => i.node.type === "video")
      .map((i) => sourceWindow(i, 30)),
  ).toMatchObject([
    { startMs: 0, endMs: 1100 },
    { startMs: 1500, endMs: 5100 },
    { startMs: 5500, endMs: 8000 },
  ]);
  expect(canonicalSerialize(f.document)).toBe(before);
  expect(f.base.createManifest).not.toHaveBeenCalled();
  expect(f.base.prepareBatch).not.toHaveBeenCalled();
  expect(f.base.readCues).not.toHaveBeenCalled();
  const noModel = vi.fn(async (): Promise<NativeAgentResult> => {
    throw Error("No replay calls permitted");
  });
  expect(
    await runEditingStages({
      ...f.common,
      native: f.freshNative(),
      invoke: noModel,
    }),
  ).toEqual(result);
  expect(noModel).not.toHaveBeenCalled();
});

it("pages projected cues with original snapshot identity and rejects foreign cursors or pre-cut batches", async () => {
  const f = await fixture(210),
    native = f.freshNative(),
    preparation = await native.speechPlanning!.prepare(
      { cuts: [f.speech.cuts[0]] },
      [f.pair],
      500,
    );
  await native.speechPlanning!.activate(preparation);
  const manifest = preparation.manifests.find((m) => m.totalCues > 100)!,
    batch = manifest.batches[0],
    query = {
      snapshotHash: f.request.baseHash,
      sourceItemId: manifest.settings.sourceItemId,
      evidenceId: "e",
    },
    options = { cueRange: { offset: batch.offset, count: batch.count } };
  const first = (await native.readCues(query, options)) as any;
  expect(first).toMatchObject({
    snapshotHash: f.request.baseHash,
    candidateHash: manifest.snapshotHash,
    manifestHash: manifest.manifestHash,
    preparationHash: preparation.preparationHash,
    coverage: { offset: 0, returned: 100, complete: false },
  });
  expect(first.candidateHash).not.toBe(f.request.baseHash);
  const second = (await native.readCues(
    { ...query, cursor: first.coverage.nextCursor },
    options,
  )) as any;
  expect(second.coverage.offset).toBe(100);
  const third = (await native.readCues(
    { ...query, cursor: second.coverage.nextCursor },
    options,
  )) as any;
  expect(third.coverage.complete).toBe(true);
  const cues = [...first.cues, ...second.cues, ...third.cues];
  expect(cues).toHaveLength(manifest.totalCues);
  expect(new Set(cues.map((c) => c.cueId)).size).toBe(cues.length);
  await expect(
    native.readCues({ ...query, snapshotHash: manifest.snapshotHash }, options),
  ).rejects.toThrow(/snapshot changed/);
  await expect(
    native.readCues(
      {
        ...query,
        cursor: first.coverage.nextCursor.replace(
          "speech-v1:100:",
          "speech-v1:101:",
        ),
      },
      options,
    ),
  ).rejects.toThrow(/cursor/);
  const other = preparation.manifests.find((m) => m !== manifest)!;
  await expect(
    native.readCues(
      {
        ...query,
        sourceItemId: other.settings.sourceItemId,
        cursor: first.coverage.nextCursor,
      },
      {
        cueRange: {
          offset: other.batches[0].offset,
          count: other.batches[0].count,
        },
      },
    ),
  ).rejects.toThrow(/cursor/);
  const stale = await createCaptionBatchManifest(f.document, f.pair, 500);
  await expect(async () =>
    native.prepareBatch(stale, stale.batches[0].id, []),
  ).rejects.toThrow(/current post-cut/);
});

it.each([
  "commands",
  "manifest",
  "source-basis",
  "preparation-hash",
  "missing-runtime",
])(
  "rejects resumed %s tampering before invoking another model stage",
  async (kind) => {
    const f = await fixture();
    await expect(
      runEditingStages({
        ...f.common,
        native: f.freshNative(),
        invoke: async (options) => {
          if (!options.stageContext) return plan(f, options);
          throw Error("Stop before first translation");
        },
      }),
    ).rejects.toThrow("Stop before first translation");
    const preparation = f.state().plan.stages[0].descriptor!.preparation as any;
    if (kind === "commands") preparation.commands[0].wordIds = ["w0"];
    if (kind === "manifest")
      preparation.manifests[0].batches[0].cuesHash = "sha256:" + "b".repeat(64);
    if (kind === "source-basis")
      preparation.snapshotHash = "sha256:" + "b".repeat(64);
    if (kind === "preparation-hash")
      preparation.preparationHash = "sha256:" + "b".repeat(64);
    const noModel = vi.fn(async (): Promise<NativeAgentResult> => {
      throw Error("Must fail before further calls");
    });
    await expect(
      runEditingStages({
        ...f.common,
        native: kind === "missing-runtime" ? f.base : f.freshNative(),
        invoke: noModel,
      }),
    ).rejects.toThrow(/preparation|source basis|speech-capable/);
    expect(noModel).not.toHaveBeenCalled();
  },
);
