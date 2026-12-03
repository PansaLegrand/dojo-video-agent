import { expect, it } from "vitest";
import { createHash } from "node:crypto";
import {
  createVideoProjectDocument,
  parseVideoProjectDocument,
  hashVideoProjectDocument,
} from "../packages/core/src/lib/video-project/document";
import { executeVideoProjectCommands } from "../packages/core/src/lib/video-project/commands";
import {
  createBrowserInspectionRequest,
  browserHostValueHash,
  validateBrowserInspectionReceipt,
} from "../packages/core/src/lib/video-project/browser-host-requests";
import {
  createProjectPreviewRequest,
  validateProjectPreviewReceipt,
  OUTPUT_PREVIEW_LIMITS,
} from "../packages/core/src/lib/video-project/browser-output-requests";
import { receiptEngineVersion } from "../packages/core/src/lib/video-project/engine-version";
import {
  gradeSpeechTurn,
  manualSpeechCommands,
} from "../evals/speech-workflow/grade";
import {
  gradeSpeechTurnV2,
  speechSourceRefs,
  type PriorSpeechPlacement,
} from "../evals/speech-workflow/grade-v2";
import type { SpeechCase } from "../evals/speech-workflow/fixtures";

type Document = ReturnType<typeof createVideoProjectDocument>;
const contentHash = "a".repeat(64),
  projectId = "synthetic-project",
  priorRun = "initial-run",
  currentRun = "followup-run";
const digest = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");
/** Structurally valid, deliberately synthetic JPEG fixtures. No browser or
 * provider execution, private footage, paid artifacts or visual QA claims. */
function image(tag: number) {
  const bytes = Buffer.from([
    255,
    216,
    255,
    254,
    0,
    3,
    tag,
    255,
    192,
    0,
    17,
    8,
    0,
    18,
    0,
    32,
    3,
    1,
    17,
    0,
    2,
    17,
    0,
    3,
    17,
    0,
    255,
    217,
  ]);
  return {
    width: 32,
    height: 18,
    byteLength: bytes.length,
    sha256: digest(bytes),
    mimeType: "image/jpeg" as const,
    dataUrl: "data:image/jpeg;base64," + bytes.toString("base64"),
  };
}
function outcome() {
  const initial = createVideoProjectDocument({
    width: 960,
    height: 540,
    fps: 30,
    durationInFrames: 120,
    backgroundColor: "#101820",
  });
  initial.assets.media = {
    id: "media",
    type: "video",
    source: "local",
    name: "Synthetic owned source",
    width: 640,
    height: 360,
    durationSeconds: 4,
    byteLength: 100,
    mimeType: "video/mp4",
  };
  initial.sources.media = {
    assetId: "media",
    revision: "sha256:" + contentHash,
    contentHash,
  };
  initial.evidence.e = {
    id: "e",
    sourceAssetId: "media",
    sourceRevision: "sha256:" + contentHash,
    transcriptHash: "synthetic-transcript",
    text: "Hello uh world later",
    language: "en",
    words: [
      { id: "hello", text: "Hello", startMs: 100, endMs: 500 },
      { id: "filler", text: "uh", startMs: 1000, endMs: 1100 },
      { id: "world", text: "world", startMs: 1500, endMs: 2000 },
      { id: "later", text: "later", startMs: 3000, endMs: 3500 },
    ],
  };
  initial.items = [
    {
      id: "source",
      name: "Source",
      trackId: "visual",
      node: {
        id: "source",
        type: "video",
        assetId: "media",
        from: 0,
        duration: 120,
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
  const fixture: SpeechCase = {
    id: "synthetic-speech",
    ordinal: 1,
    document: parseVideoProjectDocument(initial),
    sourceKey: "synthetic",
    sourceAssetId: "media",
    evidenceId: "e",
    sourceRange: { startMs: 0, endMs: 4000 },
    removeWordIds: ["filler"],
    allowedCuts: [{ startMs: 1000, endMs: 1100 }],
    callouts: [{ text: "world", wordIds: ["world"], minimumHoldMs: 900 }],
    protectedRegions: [],
    prompts: [
      "Remove uh and add bilingual captions and a world callout.",
      "Preserve my manual caption and make the callout larger and coral.",
    ],
    provenance: "Synthetic unit fixture only",
  };
  const after = structuredClone(initial);
  after.format.durationInFrames = 117;
  after.items[0].node.duration = 30;
  const second = structuredClone(after.items[0]);
  second.id = second.node.id = "retained";
  Object.assign(second.node, { from: 30, duration: 87, videoStartTime: 1.1 });
  after.items.push(second);
  for (const [sourceId, from, duration, text, startMs, endMs] of [
    ["source", 0, 30, "Hello", 100, 500],
    ["retained", 30, 87, "world later", 400, 2400],
  ] as const) {
    for (const [role, language] of [
      ["original", "eng"],
      ["translation", "spa"],
    ] as const) {
      const id = sourceId + "-" + role,
        paired =
          sourceId + "-" + (role === "original" ? "translation" : "original");
      after.items.push({
        id,
        name: id,
        trackId: "visual",
        node: {
          id,
          type: "div",
          from,
          duration,
          style: {
            position: "absolute",
            left: 100,
            top: role === "original" ? 410 : 460,
            width: 760,
            height: 40,
            fontSize: 24,
            color: "#ffffff",
          },
        },
        caption: {
          sourceItemId: sourceId,
          pairedItemId: paired,
          role,
          language,
          mode: "sentence",
          highlightColor: "#ffffff",
          direction: "ltr",
          cues: [
            {
              id: "cue",
              text: role === "original" ? text : "Traducción",
              startMs,
              endMs,
            },
          ],
        },
      });
    }
  }
  after.items.push({
    id: "callout",
    name: "Callout",
    trackId: "visual",
    node: {
      id: "callout",
      type: "text",
      text: "world",
      from: 42,
      duration: 27,
      style: {
        position: "absolute",
        left: 650,
        top: 30,
        width: 240,
        height: 60,
        fontSize: 32,
        color: "#ffffff",
      },
    },
  });
  after.bindings.binding = {
    id: "binding",
    itemId: "callout",
    sourceItemId: "retained",
    sourceAssetId: "media",
    sourceRevision: "sha256:" + contentHash,
    sourceStartMs: 1500,
    sourceEndMs: 2000,
    evidenceId: "e",
    wordIds: ["world"],
    holdMs: 900,
    status: "active",
  };
  return { fixture, after: parseVideoProjectDocument(after) };
}
async function sourceReceipt(
  fixture: SpeechCase,
  project = projectId,
  run = priorRun,
  revision = 1,
  sourceRevision = fixture.document.sources.media.revision,
) {
  const request = createBrowserInspectionRequest(
    {
      version: 1,
      kind: "source-inspection",
      projectId: project,
      runId: run,
      snapshot: {
        revision,
        documentHash: await hashVideoProjectDocument(fixture.document),
      },
      source: {
        sourceId: "media",
        sourceRevision,
        contentHash,
        byteLength: 100,
        type: "video",
      },
      momentsMs: [100, 1500],
      limits: {
        maxFrames: 8,
        maxDimension: 1024,
        maxFramePixels: 1_048_576,
        maxTotalPixels: 4_194_304,
        maxOutputBytes: 4 * 1024 * 1024,
        timeoutMs: 15000,
      },
    },
    "source-" + run,
  );
  const grant = {
    version: 1 as const,
    id: "source-grant-" + run,
    scopeHash: request.scopeHash,
    mode: "cloud-visual-analysis" as const,
    authorizedAt: "2026-12-01T00:00:00.000Z",
  };
  const receipt = validateBrowserInspectionReceipt(request, grant, {
    version: 1,
    requestId: request.id,
    requestHash: browserHostValueHash(request),
    scopeHash: request.scopeHash,
    authorizationId: grant.id,
    provenance: {
      algorithm: "dojo-source-inspection-v1",
      engineVersion: receiptEngineVersion(),
      sourceKind: "original",
      source: request.source,
      displayWidth: 640,
      displayHeight: 360,
      orientation: "display-oriented",
      rotationDegrees: 0,
      sourceMimeType: "video/mp4",
      colorMetadata: {
        primaries: "bt709",
        transfer: "bt709",
        matrix: "bt709",
        fullRange: false,
      },
      colorPolicy: "browser-sdr-to-srgb-v1",
      firstTimestampMs: 0,
      sourceEndMs: 4000,
      coverage: "requested-moments-only",
    },
    frames: request.momentsMs.map((time, i) => ({
      requestedMs: time,
      actualMs: time,
      durationMs: 33,
      ...image(i + 1),
    })),
  });
  const ref = {
    version: 1,
    requestRef: {
      kind: "source-inspection",
      id: request.id,
      hash: browserHostValueHash(request),
    },
    receiptHash: browserHostValueHash(receipt),
    frames: receipt.frames.map((f) => ({
      sha256: f.sha256,
      byteLength: f.byteLength,
      mimeType: f.mimeType,
      width: f.width,
      height: f.height,
      sourceId: "media",
      sourceRevision: request.source.sourceRevision,
      requestedMs: f.requestedMs,
      actualMs: f.actualMs,
    })),
  };
  return {
    projectId: project,
    runId: run,
    scope: {
      sourceId: "media",
      sourceHash: contentHash,
      snapshotHash: request.snapshot.documentHash,
    },
    request,
    grant,
    receipt,
    ref,
  };
}
async function preview(
  before: Document,
  after: Document,
  project = projectId,
  run = currentRun,
  revision = 3,
) {
  const request = createProjectPreviewRequest(
    {
      version: 1,
      kind: "project-preview",
      projectId: project,
      runId: run,
      snapshot: {
        revision,
        documentHash: await hashVideoProjectDocument(before),
      },
      renderHash: await hashVideoProjectDocument(after),
      format: {
        width: 960,
        height: 540,
        fps: 30,
        durationInFrames: after.format.durationInFrames,
        hasAudio: true,
        requireAudibleAudio: false,
      },
      candidateRef: {
        version: 1,
        id: "artifact-" + run,
        runId: run,
        bindingHash: "sha256:" + "b".repeat(64),
        kind: "verification",
        sha256: "sha256:" + "c".repeat(64),
        sizeBytes: 100,
      },
      frames: [48, 60],
      limits: OUTPUT_PREVIEW_LIMITS,
    },
    "preview-" + run,
  );
  const grant = {
    version: 1 as const,
    id: "preview-grant-" + run,
    scopeHash: request.scopeHash,
    mode: "cloud-visual-analysis" as const,
    authorizedAt: "2026-12-01T00:00:00.000Z",
  };
  const receipt = validateProjectPreviewReceipt(request, grant, {
    version: 1,
    kind: "project-preview",
    requestId: request.id,
    requestHash: browserHostValueHash(request),
    scopeHash: request.scopeHash,
    authorizationId: grant.id,
    snapshot: request.snapshot,
    renderHash: request.renderHash,
    engineVersion: receiptEngineVersion(),
    frames: request.frames.map((frame, i) => ({
      frame,
      sceneTimestampUs: Math.round((frame * 1e6) / 30),
      ...image(i + (run === priorRun ? 10 : 20)),
    })),
    coverage: "requested-frames-only",
    semanticCoverage: "unknown",
    audio: "not-inspected",
  });
  const ref = {
    version: 1,
    requestRef: {
      kind: "project-preview",
      id: request.id,
      hash: "sha256:" + browserHostValueHash(request),
    },
    receiptHash: browserHostValueHash(receipt),
    frames: receipt.frames.map((f) => ({ frame: f.frame, sha256: f.sha256 })),
  };
  return { projectId: project, runId: run, request, grant, receipt, ref };
}
function trace(
  source: Awaited<ReturnType<typeof sourceReceipt>> | undefined,
  render: Awaited<ReturnType<typeof preview>>,
) {
  return [
    {
      calls: [{ name: source ? "sample_video_frames" : "read_skill" }],
      imageHashes: [],
      sourceReceiptRefs: [],
    },
    {
      calls: [{ name: "review_edit" }],
      imageHashes: source?.ref.frames.map((f) => f.sha256) ?? [],
      sourceReceiptRefs: source ? [source.ref] : [],
    },
    {
      calls: [{ name: "propose_edit" }],
      imageHashes: render.ref.frames.map((f) => f.sha256),
      sourceReceiptRefs: [],
    },
  ];
}
async function fixture() {
  const { fixture, after: first } = outcome(),
    source = await sourceReceipt(fixture),
    firstPreview = await preview(
      fixture.document,
      first,
      projectId,
      priorRun,
      1,
    ),
    firstTrace = trace(source, firstPreview);
  const initial = {
    fixture,
    turn: 1,
    before: fixture.document,
    after: first,
    previews: [firstPreview],
    sourceInspections: [source],
    trace: firstTrace,
  };
  const grade = gradeSpeechTurn(initial);
  expect(
    grade.passed,
    JSON.stringify(grade.checks.filter((c) => !c.passed)),
  ).toBe(true);
  const prior: PriorSpeechPlacement = {
    fixtureId: fixture.id,
    document: first,
    documentHash: await hashVideoProjectDocument(first),
    result: {
      result: { outcome: "edit", reviewed: true },
      document: structuredClone(first),
    },
    sourceInspections: [source],
    previews: [firstPreview],
    trace: firstTrace,
    audits: { layout: true, audio: true, pixels: true, export: true },
    independentReview: {
      version: "natural-speech-visual-translation-v1",
      passed: true,
      issues: [],
      cueChecks: grade.captionFacts.map((c) => ({
        id: c.id,
        passed: true,
        issues: [],
      })),
    },
  };
  const edit = manualSpeechCommands(first),
    before = executeVideoProjectCommands(first, edit.commands as any).document,
    after = structuredClone(before);
  Object.assign(after.items.find((i) => i.id === "callout")!.node.style!, {
    fontSize: 36.8,
    color: "#FF7F50",
  });
  const currentPreview = await preview(before, after),
    current = {
      fixture,
      turn: 2,
      before,
      after,
      manual: edit.manual,
      previews: [currentPreview],
      sourceInspections: [] as any[],
      trace: trace(undefined, currentPreview),
      priorPlacement: prior,
    };
  return { initial, current, prior };
}
async function refreshCurrent(f: Awaited<ReturnType<typeof fixture>>) {
  const row = await preview(f.current.before, f.current.after);
  f.current.previews = [row];
  f.current.trace = trace(undefined, row);
}
const sourceCheck = (grade: Awaited<ReturnType<typeof gradeSpeechTurnV2>>) =>
  grade.checks.find((c) => c.id === "source-pixels-before-placement");

it("permits only the exact style follow-up to inherit accepted source evidence, with a fresh owned preview", async () => {
  const f = await fixture(),
    old = gradeSpeechTurn(f.current),
    actual = await gradeSpeechTurnV2(f.current);
  expect(old.passed).toBe(false);
  expect(old.checks.filter((c) => !c.passed).map((c) => c.id)).toEqual([
    "source-pixels-before-placement",
  ]);
  expect(actual.passed, JSON.stringify(actual.sourcePolicy)).toBe(true);
  expect(actual.sourcePolicy.mode).toBe("unchanged-placement-reuse");
  expect(
    actual.checks.filter((c) => c.id !== "source-pixels-before-placement"),
  ).toEqual(
    old.checks.filter((c) => c.id !== "source-pixels-before-placement"),
  );
  expect(f.current.sourceInspections).toEqual([]);
  expect(gradeSpeechTurn(f.current)).toEqual(old);
});
it("retains fresh source acquisition before initial placement and never borrows a prior turn for creation", async () => {
  const f = await fixture();
  expect((await gradeSpeechTurnV2(f.initial)).sourcePolicy.mode).toBe(
    "fresh-original-inspection",
  );
  const missing = await gradeSpeechTurnV2({
    ...f.initial,
    sourceInspections: [],
    priorPlacement: f.prior,
  });
  expect(missing.passed).toBe(false);
  expect(sourceCheck(missing)?.passed).toBe(false);
});
it("fails closed when the caller omits the source evidence array", async () => {
  const f = await fixture(),
    { sourceInspections: _, ...initial } = f.initial;
  expect((await gradeSpeechTurnV2(initial)).passed).toBe(false);
  const { sourceInspections: __, priorPlacement: ___, ...current } = f.current;
  expect((await gradeSpeechTurnV2(current)).passed).toBe(false);
});
it.each([
  "missing",
  "fixture",
  "document-hash",
  "result-document",
  "failed-audit",
  "truthy-audit",
  "missing-audit-key",
  "review-missing",
  "review-failed",
  "review-cues",
])("rejects invalid prior proof: %s", async (kind) => {
  const f = await fixture();
  if (kind === "missing") delete (f.current as any).priorPlacement;
  if (kind === "fixture") f.prior.fixtureId = "other-fixture";
  if (kind === "document-hash")
    f.prior.documentHash = "sha256:" + "0".repeat(64);
  if (kind === "result-document")
    f.prior.result.document.items[0].name = "Different output";
  if (kind === "failed-audit") f.prior.audits.audio = false;
  if (kind === "truthy-audit") (f.prior.audits as any).audio = "passed";
  if (kind === "missing-audit-key")
    f.prior.audits = {
      layout: true,
      audio: true,
      pixels: true,
      unrelated: true,
    } as any;
  if (kind === "review-missing") delete f.prior.independentReview;
  if (kind === "review-failed")
    f.prior.independentReview.issues = ["unreadable"];
  if (kind === "review-cues") f.prior.independentReview.cueChecks.pop();
  const actual = await gradeSpeechTurnV2(f.current);
  expect(actual.passed, kind).toBe(false);
  expect(sourceCheck(actual)?.passed, kind).toBe(false);
});
it("allows omitted independent review only in explicitly scripted-reference mode", async () => {
  const f = await fixture();
  delete f.prior.independentReview;
  expect((await gradeSpeechTurnV2(f.current)).passed).toBe(false);
  expect(
    (
      await gradeSpeechTurnV2({
        ...f.current,
        qualificationMode: "scripted-reference",
      })
    ).passed,
  ).toBe(true);
});
it.each([
  "project",
  "source-owner",
  "source-revision",
  "receipt-bytes",
  "receipt-ref",
  "source-ref-kind",
  "source-frame-set",
  "source-ref-acquisition",
  "late-acquisition",
])("rejects foreign/stale/incomplete prior source proof: %s", async (kind) => {
  const f = await fixture();
  if (kind === "project") {
    const row = await sourceReceipt(f.current.fixture, "foreign-project"),
      render = await preview(
        f.current.fixture.document,
        f.prior.document,
        "foreign-project",
        priorRun,
        1,
      );
    f.prior.sourceInspections = [row];
    f.prior.previews = [render];
    f.prior.trace = trace(row, render);
  } else if (kind === "source-owner") {
    const row = await sourceReceipt(f.current.fixture, "foreign-project");
    f.prior.sourceInspections = [row];
    f.prior.trace = trace(row, f.prior.previews[0]);
  } else if (kind === "source-revision") {
    const row = await sourceReceipt(
      f.current.fixture,
      projectId,
      priorRun,
      1,
      "old-source-revision",
    );
    f.prior.sourceInspections = [row];
    f.prior.trace = trace(row, f.prior.previews[0]);
  } else if (kind === "receipt-bytes")
    f.prior.sourceInspections[0].receipt.frames[0].sha256 = "f".repeat(64);
  else if (kind === "receipt-ref")
    f.prior.sourceInspections[0].ref.requestRef.hash = "f".repeat(64);
  else if (kind === "source-ref-kind")
    f.prior.sourceInspections[0].ref.requestRef.kind = "project-preview";
  else if (kind === "source-frame-set") f.prior.trace[1].imageHashes.pop();
  else if (kind === "source-ref-acquisition")
    f.prior.trace[1].sourceReceiptRefs = [];
  else if (kind === "late-acquisition") {
    const frames = f.prior.trace[1].imageHashes,
      refs = f.prior.trace[1].sourceReceiptRefs;
    f.prior.trace[1].imageHashes = [];
    f.prior.trace[1].sourceReceiptRefs = [];
    f.prior.trace[2].imageHashes.push(...frames);
    f.prior.trace[2].sourceReceiptRefs = refs;
  }
  const actual = await gradeSpeechTurnV2(f.current);
  expect(actual.passed, kind).toBe(false);
  expect(sourceCheck(actual)?.passed, kind).toBe(false);
});
it("does not mistake a shared first-frame hash for full acquisition of a later receipt", async () => {
  const f = await fixture();
  const old = f.prior.sourceInspections[0],
    later = structuredClone(old);
  const { id: _requestId, scopeHash: _scopeHash, ...scope } = old.request;
  later.request = createBrowserInspectionRequest(
    { ...scope, momentsMs: [100, 2500] },
    "later-source",
  );
  later.grant = { ...old.grant, scopeHash: later.request.scopeHash };
  later.receipt = validateBrowserInspectionReceipt(later.request, later.grant, {
    ...old.receipt,
    requestId: later.request.id,
    requestHash: browserHostValueHash(later.request),
    scopeHash: later.request.scopeHash,
    frames: [
      old.receipt.frames[0],
      { requestedMs: 2500, actualMs: 2500, durationMs: 33, ...image(99) },
    ],
  });
  later.ref = {
    ...old.ref,
    requestRef: {
      kind: "source-inspection",
      id: later.request.id,
      hash: browserHostValueHash(later.request),
    },
    receiptHash: browserHostValueHash(later.receipt),
    frames: later.receipt.frames.map((frame: any) => ({
      sha256: frame.sha256,
    })),
  };
  f.prior.sourceInspections = [later];
  f.prior.trace[1].sourceReceiptRefs = [later.ref];
  expect((await gradeSpeechTurnV2(f.current)).passed).toBe(false);
});
it.each([
  "new-source",
  "source-viewport",
  "callout-position",
  "callout-width",
  "caption-cue",
  "manual-basis-viewport",
])(
  "requires fresh evidence for changes outside the preserved placement: %s",
  async (kind) => {
    const f = await fixture();
    if (kind === "new-source") {
      const item = structuredClone(f.current.after.items[0]);
      item.id = item.node.id = "new-source";
      f.current.after.items.push(item);
    }
    if (kind === "source-viewport")
      f.current.after.items[0].node.style!.left = 8;
    if (kind === "callout-position")
      f.current.after.items.find((i) => i.id === "callout")!.node.style!.left =
        620;
    if (kind === "callout-width")
      f.current.after.items.find((i) => i.id === "callout")!.node.style!.width =
        260;
    if (kind === "caption-cue")
      f.current.after.items.find((i) => i.caption)!.caption!.cues[0].text =
        "Changed words";
    if (kind === "manual-basis-viewport") {
      f.current.before.items[0].node.style!.left = 8;
      f.current.after.items[0].node.style!.left = 8;
    }
    await refreshCurrent(f);
    const actual = await gradeSpeechTurnV2(f.current);
    expect(actual.passed, kind).toBe(false);
    expect(sourceCheck(actual)?.passed, kind).toBe(false);
  },
);
it.each([
  "missing",
  "omitted",
  "no-pixels",
  "wrong-pixels",
  "stale-final",
  "wrong-ref-hash",
  "wrong-ref-kind",
  "same-run",
  "unordered-revision",
])(
  "never replaces current owned-preview requirements with old evidence: %s",
  async (kind) => {
    const f = await fixture();
    if (kind === "missing") f.current.previews = [];
    if (kind === "omitted") delete (f.current as any).previews;
    if (kind === "no-pixels") f.current.trace[2].imageHashes = [];
    if (kind === "wrong-pixels")
      f.current.trace[2].imageHashes =
        f.prior.sourceInspections[0].ref.frames.map(
          (frame: any) => frame.sha256,
        );
    if (kind === "stale-final")
      f.current.previews = [await preview(f.current.before, f.current.before)];
    if (kind === "wrong-ref-hash")
      f.current.previews[0].ref.requestRef.hash = "sha256:" + "0".repeat(64);
    if (kind === "wrong-ref-kind")
      f.current.previews[0].ref.requestRef.kind = "source-inspection";
    if (kind === "same-run" || kind === "unordered-revision") {
      const row = await preview(
        f.current.before,
        f.current.after,
        projectId,
        kind === "same-run" ? priorRun : currentRun,
        kind === "unordered-revision" ? 1 : 3,
      );
      f.current.previews = [row];
      f.current.trace = trace(undefined, row);
    }
    const actual = await gradeSpeechTurnV2(f.current);
    expect(actual.passed, kind).toBe(false);
    expect(sourceCheck(actual)?.passed, kind).toBe(false);
  },
);
it("takes acquired source references only from actual hydrated tool messages", async () => {
  const f = await fixture(),
    ref = f.prior.sourceInspections[0].ref,
    payload = JSON.stringify({ visualInput: ref });
  expect(
    speechSourceRefs([
      { role: "assistant", content: payload },
      { role: "user", content: payload },
      { role: "tool", content: "invalid JSON" },
      { role: "tool", content: payload },
    ]),
  ).toEqual([ref]);
});
