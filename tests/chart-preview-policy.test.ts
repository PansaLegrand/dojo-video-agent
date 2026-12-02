import { it, expect } from "vitest";
import { nativeAuthoringSchema } from "../packages/core/src/lib/video-project/agent-authoring";
import {
  prepareNativeChart,
  prepareNativeChartUpdate,
  nativeChartRequiresPreview,
} from "../packages/core/src/lib/video-project/chart-authoring";
import {
  compileNativeAgentResult,
  type NativeAgentRequest,
  type NativeAgentResult,
} from "../packages/core/src/lib/video-project/agent-runtime";
import { executeVideoProjectCommands } from "../packages/core/src/lib/video-project/commands";
import {
  createVideoProjectDocument,
  hashVideoProjectDocument,
  parseVideoProjectDocument,
} from "../packages/core/src/lib/video-project/document";
import { createVideoToolset } from "../packages/agent/src/tools";
import {
  builtInSkills,
  completionHash,
  completionCanonical,
  createEditorHostTools,
  type EditArtifactRef,
  type PreviewRepairEvidence,
  type EditorStagePorts,
} from "../packages/agent-kit/src/index";
const signal = new AbortController().signal;
const args = {
  itemId: "weekly",
  trackId: "visual",
  title: "Weekly signups",
  unit: "thousands",
  from: 0,
  duration: 240,
  domain: { min: 0, max: 40 },
  data: [
    { key: "w1", label: "W1", value: 12 },
    { key: "w2", label: "W2", value: 18 },
    { key: "w3", label: "W3", value: 31 },
    { key: "w4", label: "W4", value: 24 },
  ],
};
async function request(
  document = createVideoProjectDocument({
    width: 960,
    height: 540,
    fps: 30,
    durationInFrames: 240,
  }),
  policy = true,
): Promise<NativeAgentRequest> {
  return {
    contract: "video-project-commands",
    version: 1,
    baseRevision: 0,
    baseHash: await hashVideoProjectDocument(document),
    document,
    context: { selectedItemIds: [], playheadFrame: 0 },
    authoring: {
      version: 1,
      scope: { kind: "project" },
      chartAuthoring: "shared-v1",
      ...(policy ? { chartPreview: "owned-v1" as const } : {}),
    },
  };
}
const edit = (commands: unknown[]) => ({
  outcome: "proposal",
  summary: "Update chart",
  commands,
});
async function source() {
  const r = await request();
  const prepared = await prepareNativeChart(r, args);
  const compiled = await compileNativeAgentResult(r, edit(prepared.commands));
  return {
    empty: r,
    creation: edit(prepared.commands),
    document: executeVideoProjectCommands(
      parseVideoProjectDocument(r.document),
      compiled.proposal!.commands,
    ).document,
  };
}
const set = (nodeId: string, path: string[], value: unknown) => ({
  type: "set",
  target: { kind: "node", itemId: "weekly", nodeId },
  path,
  value,
});
async function session(r: NativeAgentRequest, phase: "planning" | "assemble") {
  const values = new Map<string, any>(),
    evidence = new Map<string, PreviewRepairEvidence>();
  let previews = 0;
  const unsupported = async (): Promise<never> => {
    throw Error("Unused stage operation");
  };
  const stages: EditorStagePorts<NativeAgentResult> = {
    phase,
    generalEditing: true,
    preparedCommands: false,
    planEditStages: async () => ({
      contract: "video-project-commands",
      version: 1,
      baseRevision: r.baseRevision,
      baseHash: r.baseHash,
      outcome: "answer",
      summary: "Plan saved",
      proposal: null,
    }),
    saveCaptionBatch: unsupported,
    readEditArtifact: unsupported,
    resolvePreparedEdit: async (raw) => {
      const ref = (raw as any)?.reviewRef;
      if (!ref) return raw;
      const saved = values.get(ref.id);
      if (
        !saved ||
        ref.runId !== "chart-run" ||
        ref.sha256 !== (await completionHash(saved))
      )
        throw Error("Foreign review");
      return saved.edit;
    },
    recordReview: async (value) => {
      const sha256 = await completionHash(value),
        ref: EditArtifactRef = {
          version: 1,
          id: sha256,
          runId: "chart-run",
          bindingHash: "sha256:" + "a".repeat(64),
          kind: value.receipt ? "verification" : "failure",
          sha256,
          sizeBytes: Buffer.byteLength(completionCanonical(value)),
        };
      values.set(ref.id, value);
      return value.receipt ? { reviewRef: ref } : undefined;
    },
  };
  const extra = createEditorHostTools<NativeAgentResult>({
    profile: "local-editor-v14",
    ports: {
      request_project_preview: async (input) => {
        previews++;
        const ref = input.candidateRef as EditArtifactRef,
          review = values.get(ref.id);
        if (!review) throw Error("Missing reviewed artifact");
        const id = "owned-" + previews;
        evidence.set(id, {
          requestId: id,
          receiptHash: "b".repeat(64),
          snapshotHash: r.baseHash,
          candidateRef: ref,
          renderHash: review.receipt.previewHash,
          frames: [45],
          audio: "not-inspected",
        });
        return { kind: "observation", value: { requestId: id } };
      },
    },
  });
  const toolset = createVideoToolset(r, builtInSkills(), extra, {
    profile: "local-editor-v14",
    agentKitVersion: "0.2.12",
    stages,
    previewEvidence: async (id) => {
      const e = evidence.get(id);
      if (!e) throw Error("Unknown owned preview");
      return e;
    },
  });
  const invoke = (name: string, params: unknown) =>
    toolset.tools.find((t) => t.name === name)!.execute(params, signal);
  return { invoke, evidence, previews: () => previews };
}
it("requires previews for chart creation, deletion, visual data, geometry, reveal, format and damaged role changes", async () => {
  const f = await source(),
    r = await request(f.document);
  expect(await nativeChartRequiresPreview(f.empty, f.creation)).toBe(true);
  for (const commands of [
    [set("weekly-bar-w3", ["style", "fill"], "#ffff00")],
    [
      set(
        "weekly-line",
        ["shape", "points"],
        Array(4).fill({ x: 0.5, y: 0.5 }),
      ),
    ],
    [set("weekly-line-marks", ["from"], 60)],
    [set("weekly-value-w3", ["text"], "99")],
    [{ type: "removeItem", id: "weekly" }],
    [{ type: "set", target: { kind: "format" }, path: ["width"], value: 1080 }],
  ])
    expect(await nativeChartRequiresPreview(r, edit(commands))).toBe(true);
  const broken = executeVideoProjectCommands(f.document, [
    set("weekly-line", ["shape", "points"], Array(4).fill({ x: 0.5, y: 0.5 })),
  ] as any).document;
  expect(
    await nativeChartRequiresPreview(
      await request(broken),
      edit([set("weekly-bar-w3", ["style", "fill"], "#ffff00")]),
    ),
  ).toBe(true);
});
it("retains direct category/title text or text-color changes and unrelated edits; old flags retain old policy", async () => {
  const f = await source(),
    r = await request(f.document);
  for (const commands of [
    [
      set("weekly-label-w1", ["text"], "Week one"),
      set("weekly-label-w1", ["style", "color"], "#86DAD6"),
    ],
    [set("weekly-title", ["text"], "Signups trend")],
    [
      {
        type: "set",
        target: { kind: "item", itemId: "weekly" },
        path: ["name"],
        value: "Renamed chart",
      },
    ],
  ])
    expect(await nativeChartRequiresPreview(r, edit(commands))).toBe(false);
  expect(
    await nativeChartRequiresPreview(
      await request(f.document, false),
      edit([set("weekly-bar-w3", ["style", "fill"], "#ffff00")]),
    ),
  ).toBe(false);
  const unrelated = await request();
  expect(
    await nativeChartRequiresPreview(
      unrelated,
      edit([
        {
          type: "insertGraphic",
          itemId: "heading",
          trackId: "visual",
          name: "Heading",
          node: {
            id: "heading",
            type: "text",
            from: 0,
            duration: 240,
            text: "Hello",
            style: { fontSize: 32, width: 400, height: 60 },
          },
        },
      ]),
    ),
  ).toBe(false);
});
it("planning rejects visual chart changes with actionable plan-first feedback while preserving frozen requirements", async () => {
  const f = await source(),
    r = await request(f.document),
    s = await session(r, "planning");
  const update = await prepareNativeChartUpdate(r, {
    itemId: "weekly",
    highlightKey: "w3",
    barRevealFrames: 60,
  });
  const requirements = [
    { id: "chart", kind: "item_present", itemId: "weekly" },
  ];
  const result: any = await s.invoke("review_edit", {
    requirements,
    edit: edit(update.commands),
  });
  expect(result.value.completionPreflight.status).toBe("failed");
  expect(JSON.stringify(result)).toMatch(/plan_edit_stages/);
  expect(result.value.completionPreflight.requirements).toEqual(requirements);
  await expect(
    s.invoke("plan_edit_stages", {
      requirements: [
        { id: "replacement", kind: "item_present", itemId: "weekly" },
      ],
      captionPairs: [],
    }),
  ).rejects.toThrow(/preserve every frozen/);
  expect(
    (await s.invoke("plan_edit_stages", { requirements, captionPairs: [] }))
      .kind,
  ).toBe("terminal");
  await expect(s.invoke("propose_edit", { reviewed: true })).rejects.toThrow(
    /review/i,
  );
  expect(s.previews()).toBe(0);
});
it("absent flag preserves direct visual edits, and new policy still allows simple direct label edits", async () => {
  const f = await source();
  for (const [policy, commands] of [
    [false, [set("weekly-bar-w3", ["style", "fill"], "#ffff00")]],
    [true, [set("weekly-label-w1", ["text"], "Week one")]],
  ] as const) {
    const s = await session(await request(f.document, policy), "planning");
    const review: any = await s.invoke("review_edit", {
      requirements: [{ id: "chart", kind: "item_present", itemId: "weekly" }],
      edit: edit([...commands]),
    });
    expect(review.value.completionPreflight.status).toBe("passed");
    expect((await s.invoke("propose_edit", { reviewed: true })).kind).toBe(
      "terminal",
    );
    expect(s.previews()).toBe(0);
  }
});
it("assembly cannot finish a visual chart edit without the exact owned preview report", async () => {
  const f = await source(),
    r = await request(f.document),
    s = await session(r, "assemble");
  const update = await prepareNativeChartUpdate(r, {
    itemId: "weekly",
    highlightKey: "w3",
    barRevealFrames: 60,
  });
  const review: any = await s.invoke("review_edit", {
    requirements: [{ id: "chart", kind: "item_present", itemId: "weekly" }],
    edit: edit(update.commands),
  });
  expect(review.value.completionPreflight.status).toBe("passed");
  await expect(s.invoke("propose_edit", { reviewed: true })).rejects.toThrow(
    /owned previewReport/,
  );
  await expect(
    s.invoke("propose_edit", {
      reviewed: true,
      previewReport: {
        requestId: "invented",
        receiptHash: "b".repeat(64),
        issues: [],
      },
    }),
  ).rejects.toThrow(/Unknown owned/);
  const preview: any = await s.invoke("request_project_preview", {
    reviewed: true,
    frames: [45],
  });
  const requestId = preview.value.requestId;
  await expect(
    s.invoke("propose_edit", {
      reviewed: true,
      previewReport: { requestId, receiptHash: "c".repeat(64), issues: [] },
    }),
  ).rejects.toThrow(/receipt|evidence/i);
  expect(
    (
      await s.invoke("propose_edit", {
        reviewed: true,
        previewReport: { requestId, receiptHash: "b".repeat(64), issues: [] },
      })
    ).kind,
  ).toBe("terminal");
});

it("rejects a preview-policy flag that would not install its chart predicate", () => {
  expect(() =>
    nativeAuthoringSchema.parse({ version: 1, chartPreview: "owned-v1" }),
  ).toThrow(/require shared chart/);
  expect(
    nativeAuthoringSchema.parse({
      version: 1,
      chartAuthoring: "shared-v1",
      chartPreview: "owned-v1",
    }),
  ).toMatchObject({ chartPreview: "owned-v1" });
  expect(
    nativeAuthoringSchema.parse({ version: 1, chartAuthoring: "shared-v1" }),
  ).not.toHaveProperty("chartPreview");
});
