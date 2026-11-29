import { expect, it } from "vitest";
import Ajv from "ajv";
import { createVideoToolset } from "../packages/agent/src/tools";
import {
  builtInSkills,
  restoreCompletionStateFromMessages,
} from "../packages/agent-kit/src/index";
import {
  createVideoProjectDocument,
  hashVideoProjectDocument,
} from "../packages/core/src/lib/video-project/document";
const signal = new AbortController().signal;
async function fixture(
  enabled = true,
  phase: "planning" | "caption_batch" | "assemble" = "assemble",
  documentInput?: ReturnType<typeof createVideoProjectDocument>,
) {
  const document =
    documentInput ??
    createVideoProjectDocument({
      width: 640,
      height: 360,
      fps: 30,
      durationInFrames: 90,
    });
  const request = {
    contract: "video-project-commands" as const,
    version: 1 as const,
    baseRevision: 0,
    baseHash: await hashVideoProjectDocument(document),
    document,
    context: { selectedItemIds: [], playheadFrame: 0 },
    authoring: {
      version: 1 as const,
      scope: { kind: "project" as const },
      ...(enabled ? { draftWorkspace: "owned-v1" as const } : {}),
    },
  };
  const unavailable = async (): Promise<never> => {
    throw Error("Unexpected durable host operation");
  };
  const stages = {
    phase,
    generalEditing: true,
    preparedCommands: false,
    planEditStages: unavailable,
    saveCaptionBatch: unavailable,
    readEditArtifact: unavailable,
    recordReview: async () => {},
    resolvePreparedEdit: async (value: unknown) => value,
  };
  const create = () =>
    createVideoToolset(
      request,
      builtInSkills(),
      [
        {
          name: "request_project_preview",
          description: "Owned fixture preview",
          effect: "read",
          parameters: { type: "object", properties: {} },
          execute: unavailable,
        },
      ],
      {
        profile: "local-editor-v14",
        agentKitVersion: "0.2.12",
        previewEvidence: unavailable,
        stages,
      },
    );
  const session = create(),
    messages: any[] = [];
  const invoke = async (name: string, args: unknown) => {
    const id = "call-" + messages.length;
    messages.push({
      role: "assistant",
      content: null,
      tool_calls: [{ id, function: { name, arguments: JSON.stringify(args) } }],
    });
    const result = await session.tools
      .find((t) => t.name === name)!
      .execute(args, signal);
    if (result.kind !== "observation") throw Error("Expected observation");
    messages.push({
      role: "tool",
      tool_call_id: id,
      content: JSON.stringify(result.value),
    });
    return result.value as any;
  };
  return { document, request, session, create, invoke, messages };
}
const graphic = {
  type: "insertGraphic",
  itemId: "box",
  trackId: "visual",
  name: "Editable box",
  node: {
    id: "box",
    type: "shape",
    shape: { kind: "rect" },
    from: 0,
    duration: 90,
    style: {
      position: "absolute",
      left: 20,
      top: 30,
      width: 100,
      height: 60,
      fill: "#123456",
    },
  },
};
it("retains invalid drafts, inspects repaired candidate state, and restores exact references without changing the project", async () => {
  const f = await fixture();
  const original = structuredClone(f.document);
  let state = (
    await f.invoke("create_edit_draft", {
      summary: "Create a box",
      commands: ["invalid command"],
    })
  ).draftWorkspace;
  const invalid = await f.invoke("inspect_edit_draft", { draft: state.draft });
  expect(invalid.inspection.status).toBe("invalid");
  expect(invalid.inspection.commands[0].command).toBe("invalid command");
  const stale = state.draft;
  state = (
    await f.invoke("patch_edit_draft", {
      draft: state.draft,
      changes: [{ index: 0, deleteCount: 1, commands: [graphic] }],
    })
  ).draftWorkspace;
  await expect(
    f.session.tools
      .find((t) => t.name === "patch_edit_draft")!
      .execute(
        { draft: stale, changes: [{ index: 0, deleteCount: 0, commands: [] }] },
        signal,
      ),
  ).rejects.toThrow(/stale/);
  const visible = await f.invoke("inspect_edit_draft", {
    draft: state.draft,
    itemIds: ["box"],
  });
  expect(visible.inspection).toMatchObject({
    status: "compiled",
    entries: [{ id: "box", node: { style: { left: 20 } } }],
    coverage: { complete: true },
  });
  expect(visible.inspection.candidateHash).not.toBe(f.request.baseHash);
  const reviewed = await f.invoke("review_edit", {
    draft: state.draft,
    requirements: [{ id: "box", kind: "item_present", itemId: "box" }],
  });
  expect(reviewed.completionPreflight.status).toBe("passed");
  const restarted = f.create();
  const projected = await (restarted as any).restoreDraftWorkspace(f.messages);
  const restored = await restoreCompletionStateFromMessages(
    projected,
    f.request.baseHash,
    { retainSuccessfulEdit: true },
  );
  restarted.restoreCompletionState(restored);
  expect(restored?.successfulEdit).toMatchObject({ commands: [graphic] });
  const after: any = await restarted.tools
    .find((t) => t.name === "inspect_edit_draft")!
    .execute({ draft: state.draft, nodeIds: ["box"] }, signal);
  expect(after.value.inspection.entries[0].node.style.fill).toBe("#123456");
  expect(f.document).toEqual(original);
});
it("invalidates saved successful review after a patch, including checkpoint recovery", async () => {
  const f = await fixture();
  let state = (
    await f.invoke("create_edit_draft", { summary: "Box", commands: [graphic] })
  ).draftWorkspace;
  await f.invoke("review_edit", {
    draft: state.draft,
    requirements: [{ id: "box", kind: "item_present", itemId: "box" }],
  });
  state = (
    await f.invoke("patch_edit_draft", {
      draft: state.draft,
      changes: [
        {
          index: 1,
          deleteCount: 0,
          commands: [
            {
              type: "set",
              target: { kind: "node", itemId: "box", nodeId: "box" },
              path: ["style", "left"],
              value: 80,
            },
          ],
        },
      ],
    })
  ).draftWorkspace;
  await expect(
    f.session.tools
      .find((t) => t.name === "propose_edit")!
      .execute({ reviewed: true }, signal),
  ).rejects.toThrow(/latest reviewed/);
  const restarted = f.create();
  const projected = await (restarted as any).restoreDraftWorkspace(f.messages);
  const restored = await restoreCompletionStateFromMessages(
    projected,
    f.request.baseHash,
    { retainSuccessfulEdit: true },
  );
  expect(restored?.requirements).toHaveLength(1);
  expect(restored?.successfulReceipt).toBeUndefined();
  expect(restored?.successfulEdit).toBeUndefined();
  const viewed = await f.invoke("inspect_edit_draft", { draft: state.draft });
  expect(viewed.inspection.entries[0].node.style.left).toBe(80);
});
it("preserves ordinary inventories when absent and hides draft tools in caption batches; real review schemas keep valid references", async () => {
  const planning = await fixture(true, "planning"),
    legacy = await fixture(false),
    current = await fixture(),
    batch = await fixture(true, "caption_batch");
  expect(
    planning.session.tools.some((t) => t.name.includes("edit_draft")),
  ).toBe(false);
  expect(legacy.session.tools.some((t) => t.name.includes("edit_draft"))).toBe(
    false,
  );
  expect(batch.session.tools.some((t) => t.name.includes("edit_draft"))).toBe(
    false,
  );
  const review = current.session.tools.find((t) => t.name === "review_edit")!;
  const validate = new Ajv({ strict: false }).compile(review.parameters);
  expect(
    validate({
      edit: { summary: "Box", outcome: "proposal", commands: [graphic] },
    }),
  ).toBe(true);
  expect(
    validate({ draft: { id: "draft", revision: 0, hash: "sha256:x" } }),
  ).toBe(true);
  expect(
    validate({
      edit: { summary: "Box", outcome: "proposal", commands: [graphic] },
      draft: { id: "draft", revision: 0, hash: "sha256:x" },
    }),
  ).toBe(false);
  expect(
    Buffer.byteLength(
      JSON.stringify(
        current.session.tools.map(({ name, description, parameters }) => ({
          name,
          description,
          parameters,
        })),
      ),
    ),
  ).toBeLessThan(80 * 1024);
  expect(
    current.session.inventory.tools
      .filter((t) => t.name.includes("edit_draft"))
      .every((t) => t.owner === "portable"),
  ).toBe(true);
});

it("preserves source-clock evidence and paired captions while patching an unrelated graphic draft", async () => {
  const { captionSourceCommands } = await import(
    "../packages/core/src/lib/video-project/semantic"
  );
  const { executeVideoProjectCommands } = await import(
    "../packages/core/src/lib/video-project/commands"
  );
  const { compileNativeAgentResult } = await import(
    "../packages/core/src/lib/video-project/agent-runtime"
  );
  let document = createVideoProjectDocument({
    width: 640,
    height: 360,
    fps: 30,
    durationInFrames: 90,
  });
  document.assets.speech = {
    id: "speech",
    name: "Speech",
    type: "video",
    source: "local",
    durationSeconds: 3,
  };
  document.sources.speech = { assetId: "speech", revision: "owned-source-v1" };
  document.evidence.e = {
    id: "e",
    sourceAssetId: "speech",
    sourceRevision: "owned-source-v1",
    transcriptHash: "trusted-fixture",
    text: "Andrew Ng speaks",
    words: [
      { id: "w1", text: "Andrew", startMs: 100, endMs: 400 },
      { id: "w2", text: "Ng", startMs: 410, endMs: 600 },
      { id: "w3", text: "speaks", startMs: 610, endMs: 900 },
    ],
  };
  document.items = [
    {
      id: "speech",
      trackId: "visual",
      name: "Speech",
      node: {
        id: "speech",
        type: "video",
        assetId: "speech",
        from: 0,
        duration: 90,
        videoStartTime: 0,
        style: { width: 640, height: 360 },
      },
    },
  ];
  for (const itemId of ["en", "es"])
    document = executeVideoProjectCommands(
      document,
      captionSourceCommands(document, {
        sourceItemId: "speech",
        evidenceId: "e",
        itemId,
        trackId: "visual",
        phraseSafe: true,
      }),
    ).document;
  for (const item of document.items.filter((i) => i.caption)) {
    item.caption = {
      ...item.caption!,
      role: item.id === "en" ? "original" : "translation",
      language: item.id === "en" ? "en" : "es",
      pairedItemId: item.id === "en" ? "es" : "en",
    };
  }
  const f = await fixture(true, "assemble", document);
  const before = structuredClone(document);
  let state = (
    await f.invoke("create_edit_draft", {
      summary: "Add a corner graphic",
      commands: [graphic],
    })
  ).draftWorkspace;
  state = (
    await f.invoke("patch_edit_draft", {
      draft: state.draft,
      changes: [
        {
          index: 1,
          deleteCount: 0,
          commands: [
            {
              type: "set",
              target: { kind: "node", itemId: "box", nodeId: "box" },
              path: ["style", "fill"],
              value: "#ff0000",
            },
          ],
        },
      ],
    })
  ).draftWorkspace;
  const result = await f.invoke("inspect_edit_draft", {
    draft: state.draft,
    itemIds: ["speech", "en", "es"],
  });
  expect(result.inspection.status).toBe("compiled");
  expect(result.inspection.entries).toEqual(before.items);
  const reviewed = await f.invoke("review_edit", {
    draft: state.draft,
    requirements: [{ id: "box", kind: "item_present", itemId: "box" }],
  });
  expect(reviewed.completionPreflight.status).toBe("passed");
  const projected = await (f.session as any).restoreDraftWorkspace(f.messages),
    restored = await restoreCompletionStateFromMessages(
      projected,
      f.request.baseHash,
      { retainSuccessfulEdit: true },
    );
  const compiled = await compileNativeAgentResult(
    f.request,
    restored!.successfulEdit,
  );
  const after = executeVideoProjectCommands(
    document,
    compiled.proposal!.commands,
  ).document;
  expect(after.assets).toEqual(before.assets);
  expect(after.sources).toEqual(before.sources);
  expect(after.evidence).toEqual(before.evidence);
  expect(after.bindings).toEqual(before.bindings);
  expect(after.items.filter((i) => i.id !== "box")).toEqual(before.items);
  expect(document).toEqual(before);
});
