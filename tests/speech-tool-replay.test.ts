import { expect, it, vi } from "vitest";
import {
  createVideoToolset,
  type AgentTool,
} from "../packages/agent/src/tools";
import { builtInSkills } from "../packages/agent-kit/src/index";
import {
  runToolLoop,
  type LoopCheckpoint,
  type LoopCheckpointPort,
} from "../packages/agent-loop/src/index";
import {
  createVideoProjectDocument,
  hashVideoProjectDocument,
} from "../packages/core/src/lib/video-project/document";
import {
  compileNativeAgentResult,
  type NativeAgentRequest,
} from "../packages/core/src/lib/video-project/agent-runtime";
import {
  createBrowserInspectionRequest,
  browserHostValueHash,
  validateBrowserInspectionReceipt,
} from "../packages/core/src/lib/video-project/browser-host-requests";
import { receiptEngineVersion } from "../packages/core/src/lib/video-project/engine-version";
import { createHash } from "node:crypto";

function memory() {
  let value: LoopCheckpoint | null = null;
  const port: LoopCheckpointPort = {
    runId: "synthetic-run",
    snapshotHash: "frozen-local-tool-safety",
    load: async () => structuredClone(value),
    save: async (next, expected) => {
      expect(value?.revision ?? null).toBe(expected);
      value = structuredClone(next);
    },
  };
  return { port, read: () => value! };
}
async function fixture() {
  const document = createVideoProjectDocument({
    width: 960,
    height: 540,
    fps: 30,
    durationInFrames: 120,
  });
  document.assets.media = {
    id: "media",
    name: "Synthetic source",
    type: "video",
    source: "local",
    width: 640,
    height: 360,
    durationSeconds: 4,
  };
  document.sources.media = {
    assetId: "media",
    revision: "original",
    contentHash: "a".repeat(64),
  };
  for (const [id, from, start] of [
    ["source", 0, 0],
    ["tail", 60, 2],
  ] as const) {
    document.items.push({
      id,
      name: id,
      trackId: "visual",
      node: {
        id,
        type: "video",
        assetId: "media",
        from,
        duration: 60,
        videoStartTime: start,
        style: {
          position: "absolute",
          left: 0,
          top: 0,
          width: 960,
          height: 540,
          objectFit: "contain",
        },
      },
    });
    const caption = "captions-" + id;
    document.items.push({
      id: caption,
      name: caption,
      trackId: "visual",
      node: {
        id: caption,
        type: "div",
        from,
        duration: 60,
        style: {
          position: "absolute",
          left: 100,
          top: 430,
          width: 760,
          height: 44,
          fontSize: 24,
          color: "#ffffff",
        },
      },
      caption: {
        mode: "sentence",
        highlightColor: "#ffffff",
        direction: "ltr",
        sourceItemId: id,
        role: "original",
        language: "en",
        cues: [
          { id: "cue", text: "A readable caption", startMs: 100, endMs: 1800 },
        ],
      },
    });
  }
  const request: NativeAgentRequest = {
    contract: "video-project-commands",
    version: 1,
    baseRevision: 0,
    baseHash: await hashVideoProjectDocument(document),
    document,
    instruction: "Position the existing speech captions.",
    context: { selectedItemIds: [], playheadFrame: 0 },
    authoring: {
      version: 1,
      scope: { kind: "project" },
      speechAuthoring: "source-plan-v1",
      speechCompletion: "source-fragments-v1",
      draftWorkspace: "owned-v1",
      speechPreview: "owned-v1",
    },
  };
  const inspection = createBrowserInspectionRequest(
    {
      version: 1,
      kind: "source-inspection",
      projectId: "synthetic-project",
      runId: "synthetic-run",
      snapshot: { revision: 0, documentHash: request.baseHash },
      source: {
        sourceId: "media",
        sourceRevision: "original",
        contentHash: "a".repeat(64),
        byteLength: 100,
        type: "video",
      },
      momentsMs: [500, 2500],
      limits: {
        maxFrames: 8,
        maxDimension: 1024,
        maxFramePixels: 1_048_576,
        maxTotalPixels: 4_194_304,
        maxOutputBytes: 4 * 1024 * 1024,
        timeoutMs: 15000,
      },
    },
    "owned-source",
  );
  const grant = {
      version: 1 as const,
      id: "grant",
      scopeHash: inspection.scopeHash,
      mode: "cloud-visual-analysis" as const,
      authorizedAt: "2026-12-01T00:00:00.000Z",
    },
    bytes = Buffer.from([
      255, 216, 255, 192, 0, 17, 8, 0, 18, 0, 32, 3, 1, 17, 0, 2, 17, 0, 3, 17,
      0, 255, 217,
    ]);
  const receipt = validateBrowserInspectionReceipt(inspection, grant, {
    version: 1,
    requestId: inspection.id,
    requestHash: browserHostValueHash(inspection),
    scopeHash: inspection.scopeHash,
    authorizationId: grant.id,
    provenance: {
      algorithm: "dojo-source-inspection-v1",
      engineVersion: receiptEngineVersion(),
      sourceKind: "original",
      source: inspection.source,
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
    frames: inspection.momentsMs.map((time) => ({
      requestedMs: time,
      actualMs: time,
      durationMs: 33,
      width: 32,
      height: 18,
      byteLength: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      mimeType: "image/jpeg",
      dataUrl: "data:image/jpeg;base64," + bytes.toString("base64"),
    })),
  });
  const unavailable = async (): Promise<never> => {
      throw Error("Unexpected host mutation");
    },
    exportExecute = vi.fn(async (): Promise<never> => {
      throw Error("Unknown external export effect");
    });
  const extras: AgentTool[] = [
    {
      name: "request_project_preview",
      description: "Owned preview fixture",
      parameters: { type: "object", properties: {} },
      effect: "read",
      replaySafe: true,
      compactionSafe: false,
      execute: unavailable,
    },
    {
      name: "request_project_export",
      description: "External export fixture",
      parameters: { type: "object", properties: {} },
      effect: "read",
      replaySafe: false,
      compactionSafe: false,
      execute: exportExecute,
    },
  ];
  const options = {
    profile: "local-editor-v14" as const,
    agentKitVersion: "0.2.12",
    previewEvidence: unavailable,
    sourceEvidence: async () => ({ request: inspection, grant, receipt }),
    stages: {
      phase: "assemble" as const,
      generalEditing: true,
      preparedCommands: false,
      planEditStages: unavailable,
      saveCaptionBatch: unavailable,
      readEditArtifact: async () => null,
      recordReview: async () => {},
      resolvePreparedEdit: async (edit: unknown) => edit,
    },
  };
  const toolset = createVideoToolset(request, builtInSkills(), extras, options);
  const layout = {
    inspectionRequestId: inspection.id,
    sourceRevision: "original",
    sourceItemIds: ["source"],
    placements: [
      {
        itemId: "captions-tail",
        region: { x: 100, y: 430, width: 760, height: 44 },
        fontSize: 24,
        maxLines: 2,
      },
    ],
    protectedRegions: [],
  };
  return { document, request, toolset, layout, exportExecute };
}
it("marks all pure speech helpers replay-safe without allowing their evidence to be compacted", async () => {
  const f = await fixture();
  for (const name of [
    "inspect_speech",
    "prepare_speech_update",
    "prepare_speech_layout",
  ]) {
    expect(f.toolset.tools.find((t) => t.name === name)).toMatchObject({
      replaySafe: true,
      compactionSafe: false,
    });
  }
  expect(
    f.toolset.tools.find((t) => t.name === "request_project_export"),
  ).toMatchObject({ replaySafe: false, compactionSafe: false });
  expect(
    f.toolset.tools.find((t) => t.name === "request_project_preview"),
  ).toMatchObject({ replaySafe: true, compactionSafe: false });
});
it("persists a real layout validation error as compact feedback and lets a durable loop correct it", async () => {
  const f = await fixture(),
    before = structuredClone(f.document),
    checkpoint = memory();
  let calls = 0;
  const complete = vi.fn(async (messages: any[]) => {
    calls++;
    if (calls === 1)
      return {
        text: "",
        calls: [
          {
            id: "bad-layout",
            name: "prepare_speech_layout",
            arguments: JSON.stringify(f.layout),
          },
        ],
        usage: { inputTokens: 1, outputTokens: 1 },
      };
    const tool = messages.filter((m) => m.role === "tool").at(-1),
      value = JSON.parse(String(tool.content));
    if (calls === 2) {
      expect(value).toEqual({
        error:
          "Layout target captions-tail is not linked to one of the selected source fragments.",
        hint: "Correct the input or ask a focused question.",
      });
      expect(JSON.stringify(value).length).toBeLessThan(400);
      return {
        text: "",
        calls: [
          {
            id: "corrected-layout",
            name: "prepare_speech_layout",
            arguments: JSON.stringify({
              ...f.layout,
              sourceItemIds: ["source", "tail"],
            }),
          },
        ],
        usage: { inputTokens: 1, outputTokens: 1 },
      };
    }
    expect(value.status).toBe("prepared");
    return {
      text: "Layout preparation is available for review.",
      calls: [],
      usage: { inputTokens: 1, outputTokens: 1 },
    };
  });
  const result = await runToolLoop({
    model: { identity: "scripted-layout-validation", complete },
    checkpoint: checkpoint.port,
    signal: new AbortController().signal,
    messages: [{ role: "user", content: "Prepare the caption layout." }],
    tools: f.toolset.tools,
    answer: (text) =>
      compileNativeAgentResult(f.request, {
        outcome: "answer",
        summary: text,
        commands: [],
      }),
    maxSteps: 4,
    maxToolCalls: 5,
    maxOutputTokens: 1000,
  });
  expect(result.result.outcome).toBe("answer");
  expect(complete).toHaveBeenCalledTimes(3);
  expect(checkpoint.read().phase).toBe("completed");
  expect(checkpoint.read().usageKnown).toBe(true);
  expect(checkpoint.read().pinnedToolCallIds).toContain("bad-layout");
  expect(f.document).toEqual(before);
  expect(f.exportExecute).not.toHaveBeenCalled();
});
