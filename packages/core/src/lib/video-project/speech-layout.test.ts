import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import {
  createVideoProjectDocument,
  parseVideoProjectDocument,
  hashVideoProjectDocument,
} from "./document";
import { executeVideoProjectCommands } from "./commands";
import {
  createBrowserInspectionRequest,
  browserHostValueHash,
} from "./browser-host-requests";
import {
  prepareSpeechLayout,
  speechInspectionEvidence,
  type SpeechLayoutInput,
} from "./speech-layout";

async function fixture() {
  const document = createVideoProjectDocument({
    width: 960,
    height: 540,
    fps: 30,
    durationInFrames: 90,
  });
  document.assets.news = {
    id: "news",
    type: "video",
    source: "local",
    name: "News",
    width: 640,
    height: 360,
    durationSeconds: 12,
  };
  document.sources.news = {
    assetId: "news",
    revision: "news-r1",
    contentHash: "a".repeat(64),
  };
  document.items = [
    {
      id: "source",
      name: "News",
      trackId: "visual",
      node: {
        id: "source",
        type: "video",
        assetId: "news",
        from: 0,
        duration: 90,
        videoStartTime: 3.6,
        volume: 0.8,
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
  for (const [id, top, text, language, role, pairedItemId] of [
    ["en", 378, "The market is changing.", "en", "original", "es"],
    ["es", 459, "El mercado está cambiando.", "es", "translation", "en"],
  ] as const)
    document.items.push({
      id,
      name: id,
      trackId: "visual",
      node: {
        id,
        type: "div",
        from: 0,
        duration: 90,
        style: {
          position: "absolute",
          left: 48,
          top,
          width: 864,
          height: 65,
          fontSize: 27,
          minFontSize: 16,
          maxLines: 2,
          lineHeight: 1.15,
          textAlign: "center",
          color: id === "en" ? "#ffffff" : "#ffee44",
          fontWeight: 700,
          zIndex: 60,
        },
      },
      caption: {
        mode: "sentence",
        direction: "ltr",
        highlightColor: "#fff",
        sourceItemId: "source",
        pairedItemId,
        language,
        role,
        cues: [{ id: "cue-1", text, startMs: 0, endMs: 3000 }],
      },
    });
  document.items.push({
    id: "callout",
    name: "Key quote",
    trackId: "visual",
    node: {
      id: "callout",
      type: "div",
      from: 0,
      duration: 90,
      style: {
        position: "absolute",
        left: 24,
        top: 24,
        width: 140,
        height: 180,
        backgroundColor: "#112233",
        zIndex: 70,
      },
      children: [
        {
          id: "callout:text",
          type: "text",
          text: "The market",
          style: {
            position: "absolute",
            left: 8,
            top: 8,
            width: 124,
            height: 164,
            color: "#fff",
            fontSize: 24,
            lineHeight: 1.1,
          },
        },
      ],
    },
  });
  document.bindings.callout = {
    id: "callout",
    itemId: "callout",
    sourceItemId: "source",
    sourceAssetId: "news",
    sourceRevision: "news-r1",
    sourceStartMs: 3600,
    sourceEndMs: 6600,
    status: "active",
  };
  const request = createBrowserInspectionRequest(
    {
      version: 1,
      kind: "source-inspection",
      projectId: "project",
      runId: "run",
      snapshot: {
        revision: 2,
        documentHash: await hashVideoProjectDocument(document),
      },
      source: {
        sourceId: "news",
        sourceRevision: "news-r1",
        contentHash: "a".repeat(64),
        byteLength: 100,
        type: "video",
      },
      momentsMs: [4000],
      limits: {
        maxFrames: 4,
        maxDimension: 1024,
        maxFramePixels: 1048576,
        maxTotalPixels: 4194304,
        maxOutputBytes: 4194304,
        timeoutMs: 15000,
      },
    },
    "owned-inspection",
  );
  const grant = {
    version: 1 as const,
    id: "grant",
    scopeHash: request.scopeHash,
    mode: "cloud-visual-analysis" as const,
    authorizedAt: "2026-12-03T00:00:00.000Z",
  };
  // Header-only JPEG is contract validation, not decoded-image acceptance.
  const bytes = new Uint8Array([
    255, 216, 255, 192, 0, 17, 8, 1, 104, 2, 128, 3, 1, 17, 0, 2, 17, 0, 3, 17,
    0, 255, 217,
  ]);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const receipt = {
    version: 1,
    requestId: request.id,
    requestHash: browserHostValueHash(request),
    scopeHash: request.scopeHash,
    authorizationId: grant.id,
    provenance: {
      algorithm: "dojo-source-inspection-v1",
      engineVersion: "1.3.2-rc.1",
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
      sourceEndMs: 12000,
      coverage: "requested-moments-only",
    },
    frames: [
      {
        requestedMs: 4000,
        actualMs: 4000,
        durationMs: 1000 / 30,
        width: 640,
        height: 360,
        byteLength: bytes.length,
        sha256,
        mimeType: "image/jpeg",
        dataUrl:
          "data:image/jpeg;base64," + Buffer.from(bytes).toString("base64"),
      },
    ],
  };
  const envelope = { request, grant, receipt },
    inspection = speechInspectionEvidence(envelope);
  const input: SpeechLayoutInput = {
    inspectionRequestId: request.id,
    sourceRevision: "news-r1",
    sourceItemIds: ["source"],
    sourceViewport: { x: 160, y: 0, width: 640, height: 360 },
    placements: [
      { itemId: "en", region: { x: 40, y: 390, width: 880, height: 55 } },
      { itemId: "es", region: { x: 40, y: 465, width: 880, height: 55 } },
      {
        itemId: "callout",
        region: { x: 8, y: 30, width: 140, height: 180 },
        maxLines: 4,
      },
    ],
    protectedRegions: [
      {
        frameSha256: sha256,
        kind: "burned-text",
        region: { x: 0, y: 254, width: 640, height: 96 },
      },
      {
        frameSha256: sha256,
        kind: "face",
        region: { x: 95, y: 30, width: 80, height: 95 },
      },
      {
        frameSha256: sha256,
        kind: "face",
        region: { x: 440, y: 30, width: 80, height: 95 },
      },
    ],
  };
  return {
    document: parseVideoProjectDocument(document),
    input,
    inspection,
    envelope,
  };
}

describe("source-aware bounded speech layout", () => {
  it("blocks the old caption rows covering the burned-in headline and ticker", async () => {
    const f = await fixture();
    delete f.input.sourceViewport;
    f.input.placements = f.input.placements.slice(0, 2).map((p, i) => ({
      ...p,
      region: { x: 48, y: i ? 459 : 378, width: 864, height: 65 },
    }));
    const result = await prepareSpeechLayout(f.document, f.input, f.inspection);
    expect(result.status).toBe("blocked");
    expect(result.commands).toEqual([]);
    expect(
      result.checks.some((c) => c.code === "protected-region-overlap"),
    ).toBe(true);
  });
  it("prepares a contained picture plus caption gutter and preserves facts, pair metadata, audio and unrelated style", async () => {
    const f = await fixture(),
      before = structuredClone(f.document),
      result = await prepareSpeechLayout(f.document, f.input, f.inspection);
    expect(result.checks).toEqual([]);
    expect(result.status).toBe("prepared");
    expect(result.commands.length).toBeGreaterThan(0);
    expect(f.document).toEqual(before);
    const after = executeVideoProjectCommands(
      f.document,
      result.commands,
    ).document;
    for (const item of before.items) {
      const current = after.items.find((i) => i.id === item.id)!;
      expect(current.caption).toEqual(item.caption);
      expect(current.node.from).toBe(item.node.from);
      expect(current.node.duration).toBe(item.node.duration);
      expect(current.node.videoStartTime).toBe(item.node.videoStartTime);
      expect(current.node.volume).toBe(item.node.volume);
      expect(current.node.style?.color).toBe(item.node.style?.color);
      expect(current.node.style?.fontWeight).toBe(item.node.style?.fontWeight);
    }
    expect(after.bindings).toEqual(before.bindings);
    expect(after.evidence).toEqual(before.evidence);
    expect(after.sources).toEqual(before.sources);
    expect(result.projections).toMatchObject([
      { imageBounds: { x: 160, y: 0, width: 640, height: 360 } },
    ]);
    expect(result.coverage.sourceVisualCoverage).toContain(
      "no automatic face/OCR",
    );
    const repeated = await prepareSpeechLayout(after, f.input, f.inspection);
    expect(repeated.commands).toEqual([]);
    expect(repeated.status).toBe("prepared");
  });
  it("preserves an existing source viewport and manually edited captions on follow-up", async () => {
    const f = await fixture(),
      first = await prepareSpeechLayout(f.document, f.input, f.inspection),
      after = executeVideoProjectCommands(f.document, first.commands).document;
    after.items[1]!.caption!.cues[0]!.text = "My manual wording.";
    after.items[1]!.node.style!.color = "#44ccff";
    after.items[1]!.node.style!.fontWeight = 900;
    delete f.input.sourceViewport;
    f.input.placements = f.input.placements.slice(0, 2);
    f.input.placements[0]!.region.y = 395;
    const result = await prepareSpeechLayout(after, f.input, f.inspection);
    expect(result.status).toBe("prepared");
    expect(
      result.commands.every(
        (c) =>
          "target" in c &&
          c.target.kind === "node" &&
          c.target.itemId !== "source",
      ),
    ).toBe(true);
    const updated = executeVideoProjectCommands(
      after,
      result.commands,
    ).document;
    expect(updated.items[0]).toEqual(after.items[0]);
    expect(updated.items[1]!.caption).toEqual(after.items[1]!.caption);
    expect(updated.items[1]!.node.style).toMatchObject({
      color: "#44ccff",
      fontWeight: 900,
    });
  });
  it.each([
    "source hash",
    "source revision",
    "request",
    "foreign pixels",
    "frame bounds",
    "transform",
    "crop",
    "too small",
    "pair overlap",
    "opacity",
    "partial cover",
    "missing fragment",
  ])("rejects or blocks %s without proposing unsafe edits", async (flaw) => {
    const f = await fixture();
    if (flaw === "source hash")
      f.document.sources.news!.contentHash = "b".repeat(64);
    if (flaw === "source revision") f.input.sourceRevision = "old";
    if (flaw === "request") f.input.inspectionRequestId = "other";
    if (flaw === "foreign pixels")
      f.input.protectedRegions[0]!.frameSha256 = "b".repeat(64);
    if (flaw === "frame bounds")
      f.input.protectedRegions[0]!.region.width = 1000;
    if (flaw === "transform")
      f.document.items[1]!.node.style!.transform = "rotate(5deg)";
    if (flaw === "crop") {
      delete f.input.sourceViewport;
      Object.assign(f.document.items[0]!.node.style!, {
        width: 640,
        height: 300,
        objectFit: "cover",
      });
    }
    if (flaw === "too small") f.input.placements[0]!.region.width = 20;
    if (flaw === "pair overlap")
      f.input.placements[1]!.region = { ...f.input.placements[0]!.region };
    if (flaw === "opacity") f.document.items[1]!.node.style!.opacity = 0;
    if (flaw === "partial cover")
      f.document.items.push({
        id: "cover",
        name: "Manual overlay",
        trackId: "visual",
        node: {
          id: "cover",
          type: "div",
          from: 0,
          duration: 90,
          style: {
            position: "absolute",
            left: 60,
            top: 400,
            width: 50,
            height: 30,
            backgroundColor: "rgba(255,0,0,0.4)",
            zIndex: 100,
          },
        },
      });
    if (flaw === "missing fragment") {
      f.document.items[0]!.node.videoStartTime = 7;
      f.document.bindings.callout!.sourceStartMs = 7000;
      f.document.bindings.callout!.sourceEndMs = 10000;
    }
    try {
      const result = await prepareSpeechLayout(
        f.document,
        f.input,
        f.inspection,
      );
      expect(result.status, flaw).toBe("blocked");
      expect(result.commands).toEqual([]);
    } catch (error) {
      expect([
        "source hash",
        "source revision",
        "request",
        "foreign pixels",
        "frame bounds",
        "transform",
      ]).toContain(flaw);
      expect(error).toBeInstanceOf(Error);
    }
  });
  it("reports existing paint over protected source content without modifying it", async () => {
    const f = await fixture();
    f.document.items.push({
      id: "manual-cover",
      name: "Existing overlay",
      trackId: "visual",
      node: {
        id: "manual-cover",
        type: "div",
        from: 0,
        duration: 90,
        style: {
          position: "absolute",
          left: 240,
          top: 265,
          width: 100,
          height: 50,
          backgroundColor: "#f00",
          zIndex: 100,
        },
      },
    });
    const before = structuredClone(f.document),
      result = await prepareSpeechLayout(f.document, f.input, f.inspection);
    expect(result.status).toBe("blocked");
    expect(result.commands).toEqual([]);
    expect(result.checks.some((c) => c.code === "protected-source-paint")).toBe(
      true,
    );
    expect(f.document).toEqual(before);
  });
  it("rejects a too-short callout hold without altering source timing", async () => {
    const f = await fixture();
    f.document.items.at(-1)!.node.duration = 12;
    f.document.bindings.callout!.sourceEndMs = 4000;
    const result = await prepareSpeechLayout(f.document, f.input, f.inspection);
    expect(result.status).toBe("blocked");
    expect(
      result.checks.some((c) => c.code === "callout-reading-duration"),
    ).toBe(true);
    expect(result.commands).toEqual([]);
  });
  it("leaves source visual coverage explicitly incomplete even when bounded checks pass", async () => {
    const f = await fixture(),
      result = await prepareSpeechLayout(f.document, f.input, f.inspection);
    expect(result.status).toBe("prepared");
    expect(result.coverage.complete).toBe(false);
    expect(result.coverage.layoutChecksComplete).toBe(true);
    expect(result.coverage.sourceWindows[0]!.inspected).toBe(true);
  });
  it("requires actual owned receipt bytes and returns no inline image authority to model data", async () => {
    const f = await fixture();
    expect(JSON.stringify(f.inspection)).not.toContain("data:image");
    expect(f.inspection.frames[0]!.sha256).toBe(
      f.envelope.receipt.frames[0]!.sha256,
    );
    f.envelope.receipt.frames[0]!.sha256 = "b".repeat(64);
    expect(() => speechInspectionEvidence(f.envelope)).toThrow();
  });
  it("returns compact reading-duration warnings while preserving source-bound cue clocks", async () => {
    const f = await fixture();
    f.document.items[1]!.caption!.cues[0]!.endMs = 150;
    const result = await prepareSpeechLayout(f.document, f.input, f.inspection);
    expect(
      result.checks.some(
        (c) =>
          c.code === "caption-reading-duration" && c.severity === "warning",
      ),
    ).toBe(true);
    expect(
      result.commands.every((c) => "target" in c && c.target.kind === "node"),
    ).toBe(true);
  });
});
