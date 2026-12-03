import { expect, it } from "vitest";
import {
  createVideoProjectDocument,
  hashVideoProjectDocument,
} from "../packages/core/src/lib/video-project/document";
import { executeVideoProjectCommands } from "../packages/core/src/lib/video-project/commands";
import {
  compileNativeAgentResult,
  type NativeAgentRequest,
} from "../packages/core/src/lib/video-project/agent-runtime";
import {
  projectSpeechPreparation,
  speechPreparationCaptionContext,
  inspectNativeSpeech,
  prepareNativeSpeechUpdate,
  prepareNativeSpeechEdit,
} from "../packages/core/src/lib/video-project/speech-preparation";
import {
  createCaptionBatchManifest,
  prepareCaptionTranslationBatch,
} from "../packages/core/src/lib/video-project/caption-batches";
import {
  completionSourceFamilies,
  assertFragmentCaptionPair,
} from "../packages/core/src/lib/video-project/completion-source-families";
import { nativeAuthoringSchema } from "../packages/core/src/lib/video-project/agent-authoring";
import {
  nativeAgentResponseSchema,
  nativeAgentModelResultSchema,
  nativeAgentSourcePlanModelResultSchema,
} from "../packages/core/src/lib/video-project/agent-schema";
import { NativeAgentDiagnosticError } from "../packages/core/src/lib/video-project/agent-diagnostics";
import {
  speechBindingCommand,
  speechCutCommands,
} from "../packages/core/src/lib/video-project/semantic";
import { sourceWindow } from "../packages/core/src/lib/video-project/source-clock";

function fixture() {
  const document = createVideoProjectDocument({
    width: 960,
    height: 540,
    fps: 30,
    durationInFrames: 180,
  });
  document.assets.speech = {
    id: "speech",
    type: "video",
    source: "local",
    name: "Interview",
    durationSeconds: 6,
  };
  document.sources.speech = { assetId: "speech", revision: "r1" };
  const words = [
    ["Hello", 100, 400],
    ["uh", 820, 900],
    ["Andrew", 1200, 1500],
    ["Ng", 1500, 1800],
    ["improved", 2000, 2300],
    ["uh", 3020, 3060],
    ["three", 3600, 3900],
    ["percent", 4000, 4400],
  ].map(([text, startMs, endMs], i) => ({
    id: "w" + i,
    text: String(text),
    startMs: Number(startMs),
    endMs: Number(endMs),
  }));
  document.evidence.e = {
    id: "e",
    sourceAssetId: "speech",
    sourceRevision: "r1",
    transcriptHash: "retained",
    language: "en",
    text: words.map((w) => w.text).join(" "),
    words,
  };
  document.items = [
    {
      id: "source",
      name: "Interview",
      trackId: "visual",
      node: {
        id: "source",
        type: "video",
        assetId: "speech",
        from: 0,
        duration: 180,
        style: { width: 960, height: 540 },
      },
    },
  ];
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
    cuts: [
      {
        sourceItemId: "source",
        evidenceId: "e",
        wordIds: ["w1"],
        mode: "remove",
      },
      {
        sourceItemId: "source",
        evidenceId: "e",
        wordIds: ["w5"],
        mode: "remove",
      },
    ],
    callouts: [
      {
        id: "name-binding",
        itemId: "name",
        sourceItemId: "source",
        evidenceId: "e",
        wordIds: ["w2", "w3"],
        holdMs: 900,
      },
    ],
  };
  return { document, pair, speech };
}
async function request(
  document: ReturnType<typeof fixture>["document"],
): Promise<NativeAgentRequest> {
  return {
    contract: "video-project-commands",
    version: 1,
    baseRevision: 0,
    baseHash: await hashVideoProjectDocument(document),
    document,
    instruction: "Edit the supplied speech using genuine source words.",
    context: { selectedItemIds: [], playheadFrame: 0 },
    authoring: {
      version: 1,
      scope: { kind: "project" },
      speechAuthoring: "source-plan-v1",
      speechCompletion: "source-fragments-v1",
      draftWorkspace: "owned-v1",
    },
  };
}
async function assembled() {
  const f = fixture(),
    projected = await projectSpeechPreparation(
      f.document,
      f.speech,
      [f.pair],
      2,
    ),
    context = speechPreparationCaptionContext(projected),
    captionCommands = [];
  for (const manifest of projected.preparation.manifests) {
    const batches = [];
    for (const batch of manifest.batches) {
      const page = context.readBatch(manifest, batch.id);
      batches.push(
        await context.prepareBatch(
          manifest,
          batch.id,
          page.cues.map((c) => ({
            cueId: c.cueId,
            text: "Traducción " + c.text,
          })),
        ),
      );
    }
    captionCommands.push(
      ...(await context.assembleBatches(manifest, batches)).commands,
    );
  }
  const commands = [...projected.loweredCommands, ...captionCommands],
    after = executeVideoProjectCommands(f.document, commands).document;
  return { ...f, projected, after, commands };
}
it("projects deterministic word cuts before translation and derives genuine fragment manifests", async () => {
  const f = fixture(),
    a = await projectSpeechPreparation(f.document, f.speech, [f.pair], 2),
    b = await projectSpeechPreparation(f.document, f.speech, [f.pair], 2);
  expect(a).toEqual(b);
  expect(a.fragments).toHaveLength(3);
  expect(a.preparation.rootPairs).toEqual([f.pair]);
  expect(a.document.evidence).toEqual(f.document.evidence);
  expect(a.document.sources).toEqual(f.document.sources);
  expect(a.preparation.commands.every((c) => c.type === "cutSpeech")).toBe(
    true,
  );
  const context = speechPreparationCaptionContext(a),
    texts = a.preparation.manifests
      .flatMap((m) =>
        m.batches.flatMap((b) =>
          context.readBatch(m, b.id).cues.map((c) => c.text),
        ),
      )
      .join(" ");
  expect(texts).not.toMatch(/\buh\b/);
  expect(texts).toContain("Andrew Ng");
  expect(a.callouts[0].duration).toBeGreaterThanOrEqual(27);
  const compiled = await compileNativeAgentResult(await request(f.document), {
    outcome: "proposal",
    summary: "Remove two fillers",
    commands: a.preparation.commands,
  });
  expect(
    executeVideoProjectCommands(f.document, compiled.proposal!.commands)
      .document,
  ).toEqual(a.document);
});
it("assembles every translated fragment once with reciprocal source-bound pairing", async () => {
  const f = await assembled(),
    families = completionSourceFamilies(f.document, f.after, f.commands);
  expect(
    assertFragmentCaptionPair(
      f.document,
      f.after,
      { id: "pair", kind: "caption_pair", ...f.pair },
      families,
    ),
  ).toBe(true);
  expect(f.after.items.filter((i) => i.caption)).toHaveLength(6);
  expect(f.after.evidence).toEqual(f.document.evidence);
});
it("rejects stale pre-cut manifests, incomplete batches, duplicate or foreign cues", async () => {
  const f = fixture(),
    old = await createCaptionBatchManifest(f.document, f.pair, 2),
    a = await projectSpeechPreparation(f.document, f.speech, [f.pair], 2),
    context = speechPreparationCaptionContext(a),
    m = a.preparation.manifests[0],
    b = m.batches[0];
  expect(() => context.readBatch(old, old.batches[0].id)).toThrow(/not part/);
  await expect(context.assembleBatches(m, [])).rejects.toThrow(
    /every completed/,
  );
  await expect(
    context.prepareBatch(m, b.id, [{ cueId: "foreign", text: "hola" }]),
  ).rejects.toThrow(/every genuine cue/);
  const tampered = structuredClone(m);
  tampered.sourceCoverage!.endMs -= 1;
  await expect(
    prepareCaptionTranslationBatch(a.document, tampered, b.id, []),
  ).rejects.toThrow(/stale/);
});
it("rejects overlapping cuts, foreign evidence, removed phrases and caption replacement", async () => {
  const f = fixture();
  await expect(
    projectSpeechPreparation(
      f.document,
      { cuts: [f.speech.cuts[0], f.speech.cuts[0]] },
      [f.pair],
    ),
  ).rejects.toThrow(/overlap/);
  const foreign = structuredClone(f.document);
  foreign.evidence.e.sourceRevision = "stale";
  await expect(
    projectSpeechPreparation(foreign, f.speech, [f.pair]),
  ).rejects.toThrow(/immutable|source/);
  await expect(
    projectSpeechPreparation(
      f.document,
      { ...f.speech, callouts: [{ ...f.speech.callouts[0], wordIds: ["w1"] }] },
      [f.pair],
    ),
  ).rejects.toThrow(/whole genuine phrase/);
  const full = await assembled();
  await expect(
    projectSpeechPreparation(full.after, { cuts: [] }, [
      { ...f.pair, originalItemId: "new-en", translatedItemId: "new-es" },
    ]),
  ).rejects.toThrow(/already has captions/);
});
it("keeps the source ending when trimming before a genuine word, and gates the new mode", async () => {
  const f = fixture(),
    speech = {
      cuts: [
        {
          sourceItemId: "source",
          evidenceId: "e",
          wordIds: ["w2"],
          mode: "trim_before",
        },
      ],
    },
    a = await projectSpeechPreparation(f.document, speech, [f.pair]);
  expect(a.document.items[0].node.videoStartTime).toBe(1.2);
  expect(a.document.format.durationInFrames).toBe(144);
  const r = await request(f.document),
    edit = {
      outcome: "proposal",
      summary: "Begin at Andrew",
      commands: a.preparation.commands,
    };
  expect((await compileNativeAgentResult(r, edit)).proposal).not.toBeNull();
  expect(nativeAgentModelResultSchema.safeParse(edit).success).toBe(false);
  expect(nativeAgentSourcePlanModelResultSchema.safeParse(edit).success).toBe(
    true,
  );
  delete r.authoring!.speechAuthoring;
  await expect(compileNativeAgentResult(r, edit)).rejects.toMatchObject({
    diagnostic: {
      commandIndex: 0,
      operation: "cutSpeech",
      issues: expect.arrayContaining([
        {
          path: ["commands", 0, "mode"],
          code: expect.any(String),
          message: expect.any(String),
          allowed: ["remove", "keep"],
        },
      ]),
    },
  });
  const old = nativeAgentResponseSchema() as any,
    current = nativeAgentResponseSchema({ sourceSpeechPlan: true }) as any;
  expect(old.definitions.cutSpeech.properties.mode.enum).toEqual([
    "remove",
    "keep",
  ]);
  expect(current.definitions.cutSpeech.properties.mode.enum).toContain(
    "trim_before",
  );
});
it.each([false, true])(
  "advertises only the saved speech parser's enum in repair diagnostics (source-plan=%s)",
  async (sourcePlan) => {
    const f = fixture(),
      r = await request(f.document);
    if (!sourcePlan) delete r.authoring!.speechAuthoring;
    let caught: unknown;
    try {
      await compileNativeAgentResult(r, {
        outcome: "proposal",
        summary: "Requested speech edit",
        commands: [
          {
            type: "cutSpeech",
            sourceItemId: "source",
            evidenceId: "e",
            wordIds: ["w1"],
            mode: "DO_NOT_ECHO_THIS_VALUE",
          },
        ],
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(NativeAgentDiagnosticError);
    const diagnostic = (caught as NativeAgentDiagnosticError).diagnostic;
    expect(diagnostic).toMatchObject({
      commandIndex: 0,
      operation: "cutSpeech",
    });
    expect(diagnostic.issues[0]).toMatchObject({
      path: ["commands", 0, "mode"],
      allowed: sourcePlan
        ? ["remove", "keep", "trim_before"]
        : ["remove", "keep"],
    });
    expect(JSON.stringify(diagnostic)).not.toContain("DO_NOT_ECHO_THIS_VALUE");
  },
);
it("inspects the current owned draft and patches only explicitly requested cue text", async () => {
  const f = await assembled(),
    before = structuredClone(f.after),
    translated = before.items.find((i) => i.caption?.role === "translation")!;
  translated.caption!.cues[0].text = "Manual correction";
  translated.node.style!.color = "#123456";
  const original = before.items.find((i) => i.caption?.role === "original")!,
    r = await request(before),
    edit = {
      outcome: "proposal",
      summary: "Requested cue change",
      commands: [
        {
          type: "set",
          target: {
            kind: "cue",
            itemId: original.id,
            cueId: original.caption!.cues[0].id,
          },
          path: ["text"],
          value: "Corrected display",
        },
      ],
    };
  const inspected = await inspectNativeSpeech(
    r,
    { captionItemIds: [original.id] },
    edit,
  );
  expect(inspected.cues[0].text).toBe("Corrected display");
  expect(inspected.candidateHash).not.toBe(r.baseHash);
  const update = await prepareNativeSpeechUpdate(r, {
      captionEdits: [
        {
          itemId: original.id,
          cueId: original.caption!.cues[0].id,
          text: "Display fix",
        },
      ],
    }),
    after = executeVideoProjectCommands(
      before,
      update.commands as any,
    ).document;
  expect(update.commands).toHaveLength(1);
  expect(after.items.find((i) => i.id === translated.id)).toEqual(translated);
  expect(after.evidence).toEqual(before.evidence);
  expect(after.format).toEqual(before.format);
});
it("requires speech policy dependencies and rejects legacy helper use", async () => {
  expect(
    nativeAuthoringSchema.safeParse({
      version: 1,
      scope: { kind: "project" },
      speechAuthoring: "source-plan-v1",
    }).success,
  ).toBe(false);
  const f = fixture(),
    r = await request(f.document);
  delete r.authoring!.speechAuthoring;
  await expect(
    prepareNativeSpeechEdit(r, { speech: f.speech, captionPairs: [f.pair] }),
  ).rejects.toThrow(/not enabled/);
});
it("restricts preparation and inspection to authorized source evidence", async () => {
  const f = fixture(),
    other = structuredClone(f.document.items[0]);
  other.id = other.node.id = "other";
  f.document.items.push(other);
  f.document.items.push({
    id: "secret-caption",
    name: "Other captions",
    trackId: "visual",
    node: { id: "secret-caption", type: "div", from: 0, duration: 180 },
    caption: {
      sourceItemId: "other",
      mode: "sentence",
      role: "original",
      highlightColor: "#ffffff",
      direction: "ltr",
      cues: [
        {
          id: "secret",
          text: "Outside selected scope",
          startMs: 0,
          endMs: 1000,
        },
      ],
    },
  });
  const r = await request(f.document);
  r.authoring!.scope = { kind: "selection", itemIds: ["source"] };
  const inspected = await inspectNativeSpeech(r, {});
  expect(inspected.sources.map((s) => s.itemId)).toEqual(["source"]);
  expect(JSON.stringify(inspected)).not.toContain("Outside selected scope");
  await expect(
    inspectNativeSpeech(r, { sourceItemIds: ["other"] }),
  ).rejects.toThrow(/authorized read scope/);
  await expect(
    inspectNativeSpeech(r, { captionItemIds: ["secret-caption"] }),
  ).rejects.toThrow(/authorized read scope/);
  await expect(
    prepareNativeSpeechEdit(r, {
      speech: {
        cuts: [],
        callouts: [{ ...f.speech.callouts[0], sourceItemId: "other" }],
      },
      captionPairs: [],
    }),
  ).rejects.toThrow(/authorized read scope/);
  await expect(
    prepareNativeSpeechEdit(r, {
      speech: { cuts: [] },
      captionPairs: [{ ...f.pair, sourceItemId: "other" }],
    }),
  ).rejects.toThrow(/authorized read scope/);
});
it("extends scoped draft reads only through observed source splits", async () => {
  const f = fixture(),
    r = await request(f.document);
  r.authoring!.scope = { kind: "selection", itemIds: ["source"] };
  const projected = await projectSpeechPreparation(f.document, f.speech, [
    f.pair,
  ]);
  const edit = {
      outcome: "proposal",
      summary: "Remove the selected fillers",
      commands: projected.preparation.commands,
    },
    child = projected.fragments[1].sourceItemId;
  await expect(
    inspectNativeSpeech(r, { sourceItemIds: [child] }, edit),
  ).rejects.toThrow(/project scope/);
  r.authoring!.scope = { kind: "project" };
  const inspected = await inspectNativeSpeech(
    r,
    { sourceItemIds: [child] },
    edit,
  );
  expect(inspected.sources[0].itemId).toBe(child);
  await expect(
    inspectNativeSpeech(r, { sourceItemIds: ["source:cut:invented"] }, edit),
  ).rejects.toThrow(/authorized read scope/);
});
it("changes only an explicitly requested callout hold and rejects unsupported duration", async () => {
  const f = await assembled();
  f.after.items.push({
    id: "name",
    name: "Name",
    trackId: "visual",
    node: {
      id: "name",
      type: "text",
      text: "Andrew Ng",
      from: 0,
      duration: 30,
      style: {
        left: 40,
        top: 40,
        width: 400,
        height: 60,
        fontSize: 30,
        color: "#ffffff",
      },
    },
  });
  const document = executeVideoProjectCommands(f.after, [
      speechBindingCommand(f.after, f.projected.callouts[0].command),
    ]).document,
    r = await request(document),
    update = await prepareNativeSpeechUpdate(r, {
      calloutHolds: [{ bindingId: "name-binding", holdMs: 1200 }],
    });
  expect(update.commands).toHaveLength(1);
  expect(update.commands[0].type).toBe("anchorSpeech");
  const compiled = await compileNativeAgentResult(r, {
    outcome: "proposal",
    summary: "Extend the named phrase callout",
    commands: update.commands,
  });
  const after = executeVideoProjectCommands(
    document,
    compiled.proposal!.commands,
  ).document;
  expect(after.items.filter((i) => i.caption)).toEqual(
    document.items.filter((i) => i.caption),
  );
  expect(after.items.find((i) => i.id === "name")!.node.style).toEqual(
    document.items.find((i) => i.id === "name")!.node.style,
  );
  expect(after.evidence).toEqual(document.evidence);
  await expect(
    prepareNativeSpeechUpdate(r, {
      calloutHolds: [{ bindingId: "name-binding", holdMs: 3000 }],
    }),
  ).rejects.toThrow(/beyond/);
});
it("styles only the requested callout while preserving the complete manual caption object", async () => {
  const f = await assembled(),
    caption = f.after.items.find((i) => i.caption?.role === "translation")!;
  caption.caption!.cues[0].text = "My manual translation";
  caption.node.style!.color = "#86DAD6";
  f.after.items.push({
    id: "name",
    name: "Name",
    trackId: "visual",
    node: {
      id: "name",
      type: "text",
      text: "Andrew Ng",
      from: 0,
      duration: 30,
      style: {
        left: 40,
        top: 40,
        width: 400,
        height: 60,
        fontSize: 30,
        color: "#ffffff",
      },
    },
  });
  const document = executeVideoProjectCommands(f.after, [
      speechBindingCommand(f.after, f.projected.callouts[0].command),
    ]).document,
    r = await request(document);
  const update = await prepareNativeSpeechUpdate(r, {
      styleEdits: [
        { itemId: "name", color: "#E37A64", fontSize: 34.5, fontWeight: 700 },
      ],
    }),
    after = executeVideoProjectCommands(
      document,
      update.commands as any,
    ).document;
  expect(update.commands).toHaveLength(3);
  expect(after.items.filter((i) => i.caption)).toEqual(
    document.items.filter((i) => i.caption),
  );
  expect(after.bindings).toEqual(document.bindings);
  expect(after.evidence).toEqual(document.evidence);
  expect(after.format).toEqual(document.format);
  const beforeNode = document.items.find((i) => i.id === "name")!.node,
    afterNode = after.items.find((i) => i.id === "name")!.node;
  expect({ ...afterNode, style: beforeNode.style }).toEqual(beforeNode);
  expect(afterNode.style).toEqual({
    ...beforeNode.style,
    color: "#E37A64",
    fontSize: 34.5,
    fontWeight: 700,
  });
  const inspected = await inspectNativeSpeech(r, {});
  expect(
    inspected.callouts.find((c) => c.itemId === "name")?.style?.fontSize,
  ).toBe(30);
  expect(inspected.callouts.find((c) => c.itemId === "name")?.text).toBe(
    "Andrew Ng",
  );
  const captionUpdate = await prepareNativeSpeechUpdate(r, {
    styleEdits: [{ itemId: caption.id, fontSize: 24 }],
  });
  expect(
    executeVideoProjectCommands(
      document,
      captionUpdate.commands as any,
    ).document.items.find((i) => i.id === caption.id)!.caption,
  ).toEqual(caption.caption);
  await expect(
    prepareNativeSpeechUpdate(r, {
      styleEdits: [{ itemId: "source", fontSize: 30 }],
    }),
  ).rejects.toThrow(/source-bound text callout/);
  await expect(
    prepareNativeSpeechUpdate(r, {
      styleEdits: [{ itemId: "missing", fontSize: 30 }],
    }),
  ).rejects.toThrow(/existing caption/);
  await expect(prepareNativeSpeechUpdate(r, {})).rejects.toThrow(
    /No requested/,
  );
  await expect(
    prepareNativeSpeechUpdate(r, { styleEdits: [{ itemId: "name" }] }),
  ).rejects.toThrow(/Request a caption/);
});
it.each([6.7, 13.3, 80])(
  "source-plan removes a complete %sms filler instead of retaining a rounded-start sliver",
  async (durationMs) => {
    const f = fixture(),
      word = f.document.evidence.e.words[1];
    word.endMs = word.startMs + durationMs;
    const cut = {
      sourceItemId: "source",
      evidenceId: "e",
      wordIds: [word.id],
      mode: "remove" as const,
    };
    const current = speechCutCommands(f.document, cut, {
      outwardRemoval: true,
    });
    if (durationMs < 14)
      expect(() => speechCutCommands(f.document, cut)).toThrow(
        /already been removed/,
      );
    else expect(speechCutCommands(f.document, cut)).not.toEqual(current);
    const after = executeVideoProjectCommands(f.document, current).document,
      overlap = after.items.reduce((n, item) => {
        const w = sourceWindow(item, after.format.fps);
        return (
          n +
          Math.max(
            0,
            Math.min(w.endMs, word.endMs) - Math.max(w.startMs, word.startMs),
          )
        );
      }, 0);
    expect(overlap).toBeLessThan(1e-6);
    const r = await request(f.document),
      edit = {
        outcome: "proposal",
        summary: "Remove the exact filler",
        commands: [{ type: "cutSpeech", ...cut }],
      };
    expect(
      (await compileNativeAgentResult(r, edit)).proposal!.commands,
    ).toEqual(current);
    delete r.authoring!.speechAuthoring;
    if (durationMs < 14)
      await expect(compileNativeAgentResult(r, edit)).rejects.toThrow(
        /already been removed/,
      );
    else
      expect(
        (await compileNativeAgentResult(r, edit)).proposal!.commands,
      ).toEqual(speechCutCommands(f.document, cut));
  },
);
it("rejects outward rounding that clips even part of an unselected neighboring word", () => {
  const f = fixture();
  f.document.evidence.e.words[0].startMs = 600;
  f.document.evidence.e.words[0].endMs = 815;
  const cut = {
    sourceItemId: "source",
    evidenceId: "e",
    wordIds: ["w1"],
    mode: "remove" as const,
  };
  expect(() =>
    speechCutCommands(f.document, cut, { outwardRemoval: true }),
  ).toThrow(/clip the neighboring word/);
  expect(() => speechCutCommands(f.document, cut)).not.toThrow();
});
it("projects outward removal through a non-30fps playback-rate source clock", async () => {
  const f = fixture();
  f.document.format.fps = 24;
  f.document.items[0].node.videoStartTime = 2;
  f.document.items[0].node.playbackRate = 1.5;
  const cut = {
      sourceItemId: "source",
      evidenceId: "e",
      wordIds: ["w5"],
      mode: "remove" as const,
    },
    commands = speechCutCommands(f.document, cut, { outwardRemoval: true });
  expect(commands).toEqual([
    { type: "removeTimelineRange", from: 16, duration: 1 },
  ]);
  const projected = await projectSpeechPreparation(
      f.document,
      { cuts: [cut] },
      [],
    ),
    compiled = await compileNativeAgentResult(await request(f.document), {
      outcome: "proposal",
      summary: "Remove the exact filler",
      commands: projected.preparation.commands,
    });
  expect(compiled.proposal!.commands).toEqual(commands);
  expect(executeVideoProjectCommands(f.document, commands).document).toEqual(
    projected.document,
  );
});

function trimBoundaryFixture() {
  const f = fixture();
  f.document.format.durationInFrames = 300;
  f.document.items[0].node.duration = 300;
  f.document.assets.speech.durationSeconds = 10;
  f.document.evidence.e.words = [
    ["opening", 100, 400],
    ["GDP", 5360, 5450],
    ["growth", 5500, 5700],
    ["year", 5740, 5980],
    ["ending", 8000, 8400],
  ].map(([text, startMs, endMs], i) => ({
    id: "k" + i,
    text: String(text),
    startMs: Number(startMs),
    endMs: Number(endMs),
  }));
  f.document.evidence.e.text = f.document.evidence.e.words
    .map((word) => word.text)
    .join(" ");
  return f;
}
it("floors source-plan opening trims so a 5.36-second first word stays whole in audio and captions", async () => {
  const f = trimBoundaryFixture(),
    cut = {
      sourceItemId: "source",
      evidenceId: "e",
      wordIds: ["k1"],
      mode: "trim_before" as const,
    };
  expect(speechCutCommands(f.document, cut)).toEqual([
    { type: "removeTimelineRange", from: 0, duration: 161 },
  ]);
  const projected = await prepareNativeSpeechEdit(await request(f.document), {
    speech: { cuts: [cut] },
    captionPairs: [f.pair],
  });
  expect(projected.loweredCommands).toEqual([
    { type: "removeTimelineRange", from: 0, duration: 160 },
  ]);
  const window = sourceWindow(projected.document.items[0], 30);
  expect(window.startMs).toBeLessThanOrEqual(5360);
  expect(window.endMs).toBeCloseTo(10000, 6);
  const context = speechPreparationCaptionContext(projected),
    text = projected.preparation.manifests
      .flatMap((m) =>
        m.batches.flatMap((b) =>
          context.readBatch(m, b.id).cues.map((c) => c.text),
        ),
      )
      .join(" ");
  expect(text).toContain("GDP");
  expect(text).toContain("growth");
  expect(text).toContain("ending");
  expect(text).not.toContain("opening");
});
it("rejects an opening boundary that would retain a preceding word when floored", async () => {
  const f = trimBoundaryFixture();
  f.document.evidence.e.words[0].startMs = 5300;
  f.document.evidence.e.words[0].endMs = 5355;
  const cut = {
    sourceItemId: "source",
    evidenceId: "e",
    wordIds: ["k1"],
    mode: "trim_before" as const,
  };
  await expect(
    projectSpeechPreparation(f.document, { cuts: [cut] }, [f.pair]),
  ).rejects.toThrow(/preceding word/);
  expect(() => speechCutCommands(f.document, cut)).not.toThrow();
});
it("floors opening trims through nonzero source/timeline offsets at 24fps and 1.5x playback", async () => {
  const f = trimBoundaryFixture();
  f.document.format.fps = 24;
  f.document.assets.speech.durationSeconds = 30;
  Object.assign(f.document.items[0].node, {
    from: 12,
    duration: 288,
    videoStartTime: 2,
    playbackRate: 1.5,
  });
  Object.assign(f.document.evidence.e.words[0], { startMs: 2700, endMs: 2940 });
  Object.assign(f.document.evidence.e.words[1], { startMs: 3040, endMs: 3120 });
  const cut = {
    sourceItemId: "source",
    evidenceId: "e",
    wordIds: ["k1"],
    mode: "trim_before" as const,
  };
  expect(speechCutCommands(f.document, cut)).toEqual([
    { type: "removeTimelineRange", from: 12, duration: 17 },
  ]);
  const projected = await prepareNativeSpeechEdit(await request(f.document), {
    speech: { cuts: [cut] },
    captionPairs: [f.pair],
  });
  expect(projected.loweredCommands).toEqual([
    { type: "removeTimelineRange", from: 12, duration: 16 },
  ]);
  const window = sourceWindow(projected.document.items[0], 24);
  expect(window.startMs).toBeCloseTo(3000, 6);
  expect(window.endMs).toBeCloseTo(20000, 6);
});
it("rejects keep projections that clip selected boundary words without changing legacy keep", async () => {
  const f = trimBoundaryFixture(),
    cut = {
      sourceItemId: "source",
      evidenceId: "e",
      wordIds: ["k1", "k2", "k3"],
      mode: "keep" as const,
    };
  const legacy = speechCutCommands(f.document, cut);
  expect(legacy).toEqual([
    { type: "removeTimelineRange", from: 179, duration: 121 },
    { type: "removeTimelineRange", from: 0, duration: 161 },
  ]);
  expect(() =>
    speechCutCommands(f.document, cut, { outwardRemoval: true }),
  ).toThrow(/keep range would clip selected word/);
  const r = await request(f.document),
    edit = {
      outcome: "proposal",
      summary: "Keep the selected phrase",
      commands: [{ type: "cutSpeech", ...cut }],
    };
  await expect(compileNativeAgentResult(r, edit)).rejects.toThrow(
    /keep range would clip selected word/,
  );
  delete r.authoring!.speechAuthoring;
  expect((await compileNativeAgentResult(r, edit)).proposal!.commands).toEqual(
    legacy,
  );
  await expect(
    projectSpeechPreparation(f.document, { cuts: [cut] }, [f.pair]),
  ).rejects.toThrow(/keep range would clip selected word/);
  await expect(
    projectSpeechPreparation(f.document, { cuts: [cut] }, []),
  ).rejects.toThrow(/keep range would clip selected word/);
});
it("still prepares frame-aligned keep ranges with every selected word intact", async () => {
  const f = trimBoundaryFixture();
  f.document.evidence.e.words[1].startMs = 5400;
  f.document.evidence.e.words[3].endMs = 6000;
  const cut = {
    sourceItemId: "source",
    evidenceId: "e",
    wordIds: ["k1", "k2", "k3"],
    mode: "keep" as const,
  };
  const projected = await prepareNativeSpeechEdit(await request(f.document), {
    speech: { cuts: [cut] },
    captionPairs: [f.pair],
  });
  const context = speechPreparationCaptionContext(projected),
    text = projected.preparation.manifests
      .flatMap((m) =>
        m.batches.flatMap((b) =>
          context.readBatch(m, b.id).cues.map((c) => c.text),
        ),
      )
      .join(" ");
  expect(text).toBe("GDP growth year");
});
