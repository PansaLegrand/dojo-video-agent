import { it, expect } from "vitest";
import {
  prepareNativeChart,
  inspectNativeChart,
  prepareNativeChartUpdate,
} from "../packages/core/src/lib/video-project/chart-authoring";
import { compileNativeAgentResult } from "../packages/core/src/lib/video-project/agent-runtime";
import { executeVideoProjectCommands } from "../packages/core/src/lib/video-project/commands";
import {
  createVideoProjectDocument,
  hashVideoProjectDocument,
} from "../packages/core/src/lib/video-project/document";
import { createVideoToolset } from "../packages/agent/src/tools";
import { builtInSkills } from "../packages/agent-kit/src/index";
const signal = new AbortController().signal;
async function request(
  document = createVideoProjectDocument({
    width: 960,
    height: 540,
    fps: 30,
    durationInFrames: 240,
  }),
  enabled = true,
) {
  return {
    contract: "video-project-commands" as const,
    version: 1 as const,
    baseRevision: 0,
    baseHash: await hashVideoProjectDocument(document),
    document,
    context: { selectedItemIds: [], playheadFrame: 0 },
    authoring: {
      version: 1 as const,
      scope: { kind: "project" as const },
      draftWorkspace: "owned-v1" as const,
      ...(enabled ? { chartAuthoring: "shared-v1" as const } : {}),
    },
  };
}
const input = {
  itemId: "signups",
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
async function compile(
  r: Awaited<ReturnType<typeof request>>,
  commands: unknown[],
) {
  const result = await compileNativeAgentResult(r, {
    outcome: "proposal",
    summary: "Chart",
    commands,
  });
  expect(result.proposal).not.toBeNull();
  return executeVideoProjectCommands(r.document, result.proposal!.commands)
    .document;
}
function all(node: any): any[] {
  return [node, ...node.children.flatMap(all)];
}
it("prepares engine-owned shared geometry for varied data, keys and formats", async () => {
  for (const data of [
    input.data,
    [
      { key: "first", label: "A", value: -7 },
      { key: "second", label: "B", value: 3 },
      { key: "third", label: "C", value: 0 },
    ],
  ]) {
    const r = await request();
    const prepared = await prepareNativeChart(r, {
      ...input,
      data,
      domain: data === input.data ? input.domain : { min: -10, max: 10 },
    });
    const doc = await compile(r, prepared.commands);
    const view = await inspectNativeChart(await request(doc), {
      itemId: input.itemId,
    });
    expect(view.data.map((d) => d.value)).toEqual(data.map((d) => d.value));
    expect(view.data.map((d) => d.key)).toEqual(data.map((d) => d.key));
    expect(view.coverage.complete).toBe(true);
    const plot = all(doc.items[0].node).find((n) => n.id === "signups-line");
    expect(new Set(plot.shape.points.map((p: any) => p.x)).size).toBe(
      data.length,
    );
  }
});
it("highlights and slows the actual chart without resetting manual text/color or unrelated animations", async () => {
  let r = await request();
  let doc = await compile(r, (await prepareNativeChart(r, input)).commands);
  const manual: any[] = [
    {
      type: "set",
      target: { kind: "node", itemId: "signups", nodeId: "signups-label-w1" },
      path: ["text"],
      value: "Week one",
    },
    {
      type: "set",
      target: { kind: "node", itemId: "signups", nodeId: "signups-label-w1" },
      path: ["style", "color"],
      value: "#86DAD6",
    },
  ];
  doc = executeVideoProjectCommands(doc, manual).document;
  const opacity = {
    kind: "keyframes",
    property: "opacity",
    frames: [
      { frame: 0, value: 0.8 },
      { frame: 20, value: 1 },
    ],
  };
  const bar = all(doc.items[0].node).find((n) => n.id === "signups-bar-w1");
  doc = executeVideoProjectCommands(doc, [
    {
      type: "set",
      target: { kind: "node", itemId: "signups", nodeId: bar.id },
      path: ["animations"],
      value: [...bar.animations, opacity],
    },
  ] as any).document;
  r = await request(doc);
  const before = structuredClone(doc),
    update = await prepareNativeChartUpdate(r, {
      itemId: "signups",
      highlightKey: "w3",
      barRevealFrames: 60,
    });
  expect(update.commands.every((c) => c.type === "set")).toBe(true);
  const after = executeVideoProjectCommands(doc, update.commands).document,
    old = all(before.items[0].node),
    next = all(after.items[0].node);
  expect(next.map((n) => n.id)).toEqual(old.map((n) => n.id));
  expect(after.format).toEqual(before.format);
  for (const n of old.filter((n) => n.type === "text"))
    expect(next.find((x) => x.id === n.id)).toEqual(n);
  for (const n of old.filter((n) => n.id.includes("-bar-"))) {
    const x = next.find((x) => x.id === n.id);
    expect(x.shape).toEqual(n.shape);
    expect({ ...x.style, fill: n.style.fill }).toEqual(n.style);
    expect(
      x.animations.find((a: any) => a.property === "height").frames[1].frame,
    ).toBe(60);
  }
  expect(next.find((n) => n.id === bar.id).animations.at(-1)).toEqual(opacity);
  expect(next.find((n) => n.id === "signups-line").shape).toEqual(
    old.find((n) => n.id === "signups-line").shape,
  );
  expect(next.find((n) => n.id === "signups-bar-w3").style.fill).not.toBe(
    old.find((n) => n.id === "signups-bar-w3").style.fill,
  );
  expect(
    (await inspectNativeChart(await request(after), { itemId: "signups" }))
      .data[0].displayLabel,
  ).toBe("Week one");
  expect(doc).toEqual(before);
});
it("rejects ambiguous/corrupted geometry, unknown keys, out-of-window timing and disabled policy", async () => {
  const r = await request();
  const doc = await compile(r, (await prepareNativeChart(r, input)).commands),
    current = await request(doc);
  await expect(
    prepareNativeChartUpdate(current, {
      itemId: "signups",
      highlightKey: "absent",
    }),
  ).rejects.toThrow(/Unknown chart key/);
  await expect(
    prepareNativeChartUpdate(current, {
      itemId: "signups",
      barRevealFrames: 239,
    }),
  ).rejects.toThrow(/fit before/);
  await expect(
    prepareNativeChart(await request(undefined, false), input),
  ).rejects.toThrow(/not enabled/);
  const drift = executeVideoProjectCommands(doc, [
    {
      type: "set",
      target: { kind: "node", itemId: "signups", nodeId: "signups-line" },
      path: ["shape", "points"],
      value: Array(4).fill({ x: 0.5, y: 0.5 }),
    },
  ]).document;
  await expect(
    prepareNativeChartUpdate(await request(drift), {
      itemId: "signups",
      highlightKey: "w3",
    }),
  ).rejects.toThrow(/drifted/);
  await expect(prepareNativeChart(current, input)).rejects.toThrow(
    /already exists/,
  );
});
it("resolves current owned draft geometry and edits without changing the original project", async () => {
  const r = await request(),
    unavailable = async (): Promise<never> => {
      throw Error("Not used");
    };
  const stages = {
    phase: "assemble" as const,
    generalEditing: true,
    preparedCommands: false,
    planEditStages: unavailable,
    saveCaptionBatch: unavailable,
    readEditArtifact: unavailable,
    recordReview: async () => {},
    resolvePreparedEdit: async (v: unknown) => v,
  };
  const tools = createVideoToolset(
    r,
    builtInSkills(),
    [
      {
        name: "request_project_preview",
        description: "Owned test port",
        effect: "read",
        parameters: { type: "object", properties: {} },
        execute: unavailable,
      },
    ],
    {
      profile: "local-editor-v14",
      agentKitVersion: "0.2.12",
      stages,
      previewEvidence: unavailable,
    },
  ).tools;
  const invoke = async (name: string, args: unknown) => {
    const result = await tools
      .find((t) => t.name === name)!
      .execute(args, signal);
    if (result.kind !== "observation") throw Error("Expected observation");
    return result.value as any;
  };
  const prepared = await invoke("prepare_chart", input);
  let state = (
    await invoke("create_edit_draft", {
      summary: "Chart",
      commands: prepared.commands,
    })
  ).draftWorkspace;
  expect(
    (await invoke("inspect_chart", { draft: state.draft, itemId: "signups" }))
      .data,
  ).toHaveLength(4);
  await expect(invoke("inspect_chart", { itemId: "signups" })).rejects.toThrow(
    /not found/,
  );
  const update = await invoke("prepare_chart_update", {
    draft: state.draft,
    itemId: "signups",
    highlightKey: "w3",
    barRevealFrames: 45,
  });
  state = (
    await invoke("patch_edit_draft", {
      draft: state.draft,
      changes: [
        {
          index: state.commandCount,
          deleteCount: 0,
          commands: update.commands,
        },
      ],
    })
  ).draftWorkspace;
  expect(
    (await invoke("inspect_chart", { draft: state.draft, itemId: "signups" }))
      .barRevealFrames,
  ).toBe(45);
  expect(r.document.items).toHaveLength(0);
});

it("rejects manually changed child coordinate spaces or reveal geometry without mutating them", async () => {
  const r = await request();
  const base = await compile(r, (await prepareNativeChart(r, input)).commands);
  const lineMarks = all(base.items[0].node).find(
    (n) => n.id === "signups-line-marks",
  );
  const changedClip = structuredClone(lineMarks.animations);
  changedClip[0].frames[1].value = 20;
  const badChanges: Array<{ nodeId: string; path: string[]; value: unknown }> =
    [
      {
        nodeId: "signups-bars",
        path: ["style", "transform"],
        value: "translate(30px, 0px)",
      },
      { nodeId: "signups-line-marks", path: ["style", "left"], value: 10 },
      {
        nodeId: "signups-line",
        path: ["style", "transform"],
        value: "translate(30px, 0px)",
      },
      {
        nodeId: "signups-marker-w2",
        path: ["style", "transform"],
        value: "translate(0px, 10px)",
      },
      {
        nodeId: "signups-line-marks",
        path: ["animations"],
        value: changedClip,
      },
      {
        nodeId: "signups-bars",
        path: ["animations"],
        value: [
          {
            kind: "keyframes",
            property: "paddingLeft",
            frames: [
              { frame: 0, value: 0 },
              { frame: 20, value: 15 },
            ],
          },
        ],
      },
    ];
  for (const change of badChanges) {
    const doc = executeVideoProjectCommands(base, [
      {
        type: "set",
        target: { kind: "node", itemId: "signups", nodeId: change.nodeId },
        path: change.path,
        value: change.value,
      } as any,
    ]).document;
    const saved = structuredClone(doc);
    await expect(
      prepareNativeChartUpdate(await request(doc), {
        itemId: "signups",
        barRevealFrames: 50,
      }),
    ).rejects.toThrow(/modified|geometry|coordinate|reveal/);
    expect(doc).toEqual(saved);
  }
});
it("compares actual numeric highlight colors and rejects invisible or equivalent accents", async () => {
  const r = await request();
  const base = await compile(
    r,
    (
      await prepareNativeChart(r, {
        ...input,
        palette: { bars: "#ff0000", line: "#00ff00" },
      })
    ).commands,
  );
  for (const highlightColor of [
    "#f00",
    "rgb(255 0 0)",
    "hsl(0 100% 50%)",
    "rgba(255,0,0,0)",
  ])
    await expect(
      prepareNativeChartUpdate(await request(base), {
        itemId: "signups",
        highlightKey: "w3",
        highlightColor,
      }),
    ).rejects.toThrow(/indistinct|opaque numeric|translucent/);
  const prepared = await prepareNativeChartUpdate(await request(base), {
    itemId: "signups",
    highlightKey: "w3",
  });
  expect((prepared.commands[0] as any).value).not.toBe("#00ff00");
  expect((prepared.commands[0] as any).value).not.toBe("#ff0000");
});
it("highlights a zero value through its marker and refuses to silently reinterpret a named current bar color", async () => {
  const r = await request();
  const zero = await compile(
    r,
    (
      await prepareNativeChart(r, {
        ...input,
        data: [
          { key: "zero", label: "Zero", value: 0 },
          { key: "peak", label: "Peak", value: 10 },
        ],
      })
    ).commands,
  );
  const oldMarker = all(zero.items[0].node).find(
    (n) => n.id === "signups-marker-zero",
  );
  const update = await prepareNativeChartUpdate(await request(zero), {
    itemId: "signups",
    highlightKey: "zero",
  });
  expect(update.commands).toHaveLength(1);
  expect((update.commands[0] as any).target.nodeId).toBe("signups-marker-zero");
  expect((update.commands[0] as any).value).not.toBe(oldMarker.style.fill);
  const named = executeVideoProjectCommands(zero, [
    {
      type: "set",
      target: { kind: "node", itemId: "signups", nodeId: "signups-bar-zero" },
      path: ["style", "fill"],
      value: "red",
    },
  ]).document;
  await expect(
    prepareNativeChartUpdate(await request(named), {
      itemId: "signups",
      highlightKey: "zero",
      highlightColor: "#ff0000",
    }),
  ).rejects.toThrow(/numeric current bar color/);
  await expect(
    prepareNativeChartUpdate(await request(named), {
      itemId: "signups",
      barRevealFrames: 60,
    }),
  ).resolves.toHaveProperty("commands");
});

it("preserves manual animation authority instead of guessing when highlight or retiming conflicts", async () => {
  const r = await request();
  const base = await compile(r, (await prepareNativeChart(r, input)).commands);
  const line = all(base.items[0].node).find(
    (n) => n.id === "signups-line-marks",
  );
  const fade = {
    kind: "keyframes",
    property: "opacity",
    frames: [
      { frame: 0, value: 0.3 },
      { frame: 20, value: 1 },
    ],
  };
  const extra = executeVideoProjectCommands(base, [
    {
      type: "set",
      target: { kind: "node", itemId: "signups", nodeId: line.id },
      path: ["animations"],
      value: [...line.animations, fade],
    },
  ] as any).document;
  await expect(
    prepareNativeChartUpdate(await request(extra), {
      itemId: "signups",
      barRevealFrames: 60,
    }),
  ).rejects.toThrow(/phase of a manual/);
  await expect(
    prepareNativeChartUpdate(await request(extra), {
      itemId: "signups",
      highlightKey: "w3",
    }),
  ).rejects.toThrow(/compositing|opacity/);
  const bar = all(base.items[0].node).find((n) => n.id === "signups-bar-w3");
  const fill = {
    kind: "keyframes",
    property: "fill",
    frames: [
      { frame: 0, value: "#123456" },
      { frame: 20, value: "#654321" },
    ],
  };
  const recolored = executeVideoProjectCommands(base, [
    {
      type: "set",
      target: { kind: "node", itemId: "signups", nodeId: bar.id },
      path: ["animations"],
      value: [...bar.animations, fill],
    },
  ] as any).document;
  await expect(
    prepareNativeChartUpdate(await request(recolored), {
      itemId: "signups",
      highlightKey: "w3",
    }),
  ).rejects.toThrow(/animated fill/);
  await expect(
    prepareNativeChartUpdate(await request(recolored), {
      itemId: "signups",
      barRevealFrames: 60,
    }),
  ).resolves.toHaveProperty("commands");
});

it("rejects root and generated child identity collisions instead of silently renaming a stable chart", async () => {
  for (const nodeId of ["signups", "signups-label-w1"]) {
    const base = createVideoProjectDocument({
      width: 960,
      height: 540,
      fps: 30,
      durationInFrames: 240,
    });
    const existing = executeVideoProjectCommands(base, [
      {
        type: "addItem",
        item: {
          id: "unrelated",
          trackId: "visual",
          name: "Unrelated",
          node: {
            id: "unrelated",
            type: "div",
            from: 0,
            duration: 240,
            style: { width: 100, height: 40 },
            children: [
              {
                id: nodeId,
                type: "text",
                text: "Keep this",
                style: { fontSize: 20 },
              },
            ],
          },
        },
      },
    ]).document;
    await expect(
      prepareNativeChart(await request(existing), input),
    ).rejects.toThrow(/identities already exist/);
  }
});

it("keeps phase and saved-policy gates and prepares against the checked draft format", async () => {
  const unavailable = async (): Promise<never> => {
    throw Error("Not used");
  };
  const r = await request(
    createVideoProjectDocument({
      width: 640,
      height: 360,
      fps: 30,
      durationInFrames: 90,
    }),
  );
  const factory = (
    phase: "planning" | "caption_batch" | "assemble",
    req = r,
    preview = true,
  ) =>
    createVideoToolset(
      req,
      builtInSkills(),
      preview
        ? [
            {
              name: "request_project_preview",
              description: "Owned test port",
              effect: "read",
              parameters: { type: "object", properties: {} },
              execute: unavailable,
            },
          ]
        : [],
      {
        profile: "local-editor-v14",
        agentKitVersion: "0.2.12",
        stages: {
          phase,
          generalEditing: true,
          preparedCommands: false,
          planEditStages: unavailable,
          saveCaptionBatch: unavailable,
          readEditArtifact: unavailable,
          recordReview: async () => {},
          resolvePreparedEdit: async (v: unknown) => v,
        },
        ...(preview ? { previewEvidence: unavailable } : {}),
      },
    );
  const chartNames = (session: ReturnType<typeof factory>) =>
    session.tools
      .filter((t) =>
        ["prepare_chart", "inspect_chart", "prepare_chart_update"].includes(
          t.name,
        ),
      )
      .map((t) => t.name);
  expect(chartNames(factory("planning"))).toEqual(["inspect_chart"]);
  expect(chartNames(factory("caption_batch"))).toEqual([]);
  expect(chartNames(factory("assemble", r, false))).toEqual(["inspect_chart"]);
  expect(
    chartNames(factory("assemble", await request(r.document, false))),
  ).toEqual([]);
  const session = factory("assemble");
  expect(chartNames(session)).toEqual([
    "inspect_chart",
    "prepare_chart",
    "prepare_chart_update",
  ]);
  const invoke = async (name: string, args: unknown) => {
    const result = await session.tools
      .find((t) => t.name === name)!
      .execute(args, signal);
    if (result.kind !== "observation") throw Error("Expected observation");
    return result.value as any;
  };
  const state = (
    await invoke("create_edit_draft", {
      summary: "Set chart format",
      commands: [
        {
          type: "set",
          target: { kind: "format" },
          path: ["width"],
          value: 960,
        },
        {
          type: "set",
          target: { kind: "format" },
          path: ["height"],
          value: 540,
        },
        {
          type: "set",
          target: { kind: "format" },
          path: ["durationInFrames"],
          value: 240,
        },
      ],
    })
  ).draftWorkspace;
  const prepared = await invoke("prepare_chart", {
    ...input,
    draft: state.draft,
  });
  expect(prepared.commands[0].node.style).toMatchObject({
    width: 960,
    height: 540,
  });
  const next = (
    await invoke("patch_edit_draft", {
      draft: state.draft,
      changes: [
        {
          index: state.commandCount,
          deleteCount: 0,
          commands: prepared.commands,
        },
      ],
    })
  ).draftWorkspace;
  await expect(
    invoke("inspect_chart", { itemId: "signups", draft: state.draft }),
  ).rejects.toThrow(/stale/);
  expect(
    (await invoke("inspect_chart", { itemId: "signups", draft: next.draft }))
      .data,
  ).toHaveLength(4);
  expect(r.document.format).toMatchObject({
    width: 640,
    height: 360,
    durationInFrames: 90,
  });
});

it("keeps the connecting line and plot background distinguishable in light and dark highlight palettes", async () => {
  const { parseColorValue } = await import("@dojo-video-engine/schema/values");
  const luminance = (value: string) => {
    const c = parseColorValue(value);
    if (!c || c.kind !== "rgba") throw Error("Expected numeric color");
    const channel = (n: number) => {
      const s = n / 255;
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    };
    return (
      0.2126 * channel(c.red) +
      0.7152 * channel(c.green) +
      0.0722 * channel(c.blue)
    );
  };
  const contrast = (a: string, b: string) => {
    const x = luminance(a),
      y = luminance(b);
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  };
  for (const palette of [
    {
      background: "#f4efe5",
      text: "#173f32",
      bars: "#297565",
      line: "#d86b45",
      axis: "#879b8d",
    },
    {
      background: "#101820",
      text: "#f1f5f9",
      bars: "#f4a58a",
      line: "#7de0d3",
      axis: "#94a3b8",
    },
  ]) {
    const r = await request(),
      before = await compile(
        r,
        (await prepareNativeChart(r, { ...input, palette })).commands,
      );
    const prepared = await prepareNativeChartUpdate(await request(before), {
      itemId: "signups",
      highlightKey: "w3",
    });
    expect(prepared.commands).toHaveLength(1);
    expect((prepared.commands[0] as any).target.nodeId).toBe("signups-bar-w3");
    const chosen = (prepared.commands[0] as any).value;
    expect(contrast(chosen, palette.line)).toBeGreaterThanOrEqual(2);
    expect(contrast(chosen, palette.background)).toBeGreaterThanOrEqual(2);
    expect(chosen).not.toBe(palette.bars);
    expect(chosen).not.toBe(palette.line);
    expect(chosen).not.toBe(palette.background);
    const after = executeVideoProjectCommands(
      before,
      prepared.commands,
    ).document;
    const original = structuredClone(before),
      actual = structuredClone(after);
    all(original.items[0].node).find(
      (n) => n.id === "signups-bar-w3",
    ).style.fill = chosen;
    expect(actual).toEqual(original);
  }
});
it("rejects explicit highlights that blend into the line/background or use unsupported transparency", async () => {
  const r = await request(),
    palette = { background: "#f4efe5", bars: "#297565", line: "#d86b45" };
  const base = await compile(
      r,
      (await prepareNativeChart(r, { ...input, palette })).commands,
    ),
    current = await request(base);
  for (const highlightColor of [
    "#d86b45",
    "rgb(216 107 69)",
    "#d96c46",
    "#f4efe5",
    "#f3eee4",
    "#2a7666",
    "rgba(200,0,0,0.5)",
    "transparent",
    "orange",
  ])
    await expect(
      prepareNativeChartUpdate(current, {
        itemId: "signups",
        highlightKey: "w3",
        highlightColor,
      }),
    ).rejects.toThrow(/indistinct|opaque numeric|translucent/);
  for (const [nodeId, path, value] of [
    ["signups-line", ["style", "stroke"], "orange"],
    ["signups", ["style", "backgroundColor"], "rgba(250,240,230,.5)"],
  ] as const) {
    const altered = executeVideoProjectCommands(base, [
      {
        type: "set",
        target: { kind: "node", itemId: "signups", nodeId },
        path: [...path],
        value,
      },
    ]).document;
    await expect(
      prepareNativeChartUpdate(await request(altered), {
        itemId: "signups",
        highlightKey: "w3",
      }),
    ).rejects.toThrow(/opaque numeric|translucent/);
    await expect(
      prepareNativeChartUpdate(await request(altered), {
        itemId: "signups",
        barRevealFrames: 60,
      }),
    ).resolves.toHaveProperty("commands");
  }
});

it("preserves layered ancestor backgrounds/opacity rather than claiming root-only highlight contrast", async () => {
  const r = await request(),
    base = await compile(
      r,
      (
        await prepareNativeChart(r, {
          ...input,
          palette: { background: "#f4efe5", bars: "#297565", line: "#d86b45" },
        })
      ).commands,
    );
  for (const [nodeId, path, value] of [
    ["signups-bars", ["style", "backgroundColor"], "#000000"],
    ["signups-line-marks", ["style", "backgroundColor"], "#000000"],
    ["signups", ["style", "opacity"], 0.5],
    ["signups-bars", ["style", "opacity"], 0.5],
    ["signups-line-marks", ["style", "blendMode"], "multiply"],
    [
      "signups-bars",
      ["animations"],
      [
        {
          kind: "keyframes",
          property: "backgroundColor",
          frames: [
            { frame: 0, value: "#000000" },
            { frame: 30, value: "#ffffff" },
          ],
        },
      ],
    ],
  ] as Array<[string, string[], any]>) {
    const doc = executeVideoProjectCommands(base, [
        {
          type: "set",
          target: { kind: "node", itemId: "signups", nodeId },
          path,
          value,
        },
      ]).document,
      saved = structuredClone(doc);
    await expect(
      prepareNativeChartUpdate(await request(doc), {
        itemId: "signups",
        highlightKey: "w3",
      }),
    ).rejects.toThrow(/background|opacity|compositing/);
    expect(doc).toEqual(saved);
    await expect(
      prepareNativeChartUpdate(await request(doc), {
        itemId: "signups",
        barRevealFrames: 60,
      }),
    ).resolves.toHaveProperty("commands");
  }
  const bars = all(base.items[0].node).find((n) => n.id === "signups-bars");
  const wrapped = executeVideoProjectCommands(base, [
    { type: "removeNode", itemId: "signups", nodeId: "signups-bars" },
    {
      type: "addNode",
      itemId: "signups",
      parentNodeId: "signups",
      node: {
        id: "manual-wrapper",
        type: "div",
        style: {
          position: "absolute",
          left: 0,
          top: 0,
          width: 960,
          height: 540,
          opacity: 0.5,
        },
        children: [bars],
      },
    },
  ] as any).document;
  await expect(
    prepareNativeChartUpdate(await request(wrapped), {
      itemId: "signups",
      highlightKey: "w3",
    }),
  ).rejects.toThrow(/ancestor|wrappers/);
});
it("highlight-only edits preserve animation on a mark they do not change", async () => {
  const r = await request(),
    base = await compile(r, (await prepareNativeChart(r, input)).commands);
  const fill = {
    kind: "keyframes",
    property: "fill",
    frames: [
      { frame: 0, value: "#224466" },
      { frame: 30, value: "#446688" },
    ],
  };
  const nonzero = executeVideoProjectCommands(base, [
    {
      type: "set",
      target: { kind: "node", itemId: "signups", nodeId: "signups-marker-w3" },
      path: ["animations"],
      value: [fill],
    },
  ] as any).document;
  const update = await prepareNativeChartUpdate(await request(nonzero), {
    itemId: "signups",
    highlightKey: "w3",
  });
  expect(update.commands).toHaveLength(1);
  expect((update.commands[0] as any).target.nodeId).toBe("signups-bar-w3");
  const after = executeVideoProjectCommands(nonzero, update.commands).document;
  expect(
    all(after.items[0].node).find((n) => n.id === "signups-marker-w3"),
  ).toEqual(
    all(nonzero.items[0].node).find((n) => n.id === "signups-marker-w3"),
  );
  await expect(
    prepareNativeChartUpdate(await request(nonzero), {
      itemId: "signups",
      barRevealFrames: 60,
    }),
  ).rejects.toThrow(/phase of a manual/);
});

it("allows neutral ancestor compositing while preserving its explicit manual values", async () => {
  const r = await request(),
    base = await compile(r, (await prepareNativeChart(r, input)).commands);
  const doc = executeVideoProjectCommands(base, [
    {
      type: "set",
      target: { kind: "node", itemId: "signups", nodeId: "signups-bars" },
      path: ["style", "backgroundColor"],
      value: "transparent",
    },
    {
      type: "set",
      target: { kind: "node", itemId: "signups", nodeId: "signups" },
      path: ["style", "blendMode"],
      value: "source-over",
    },
    {
      type: "set",
      target: { kind: "node", itemId: "signups", nodeId: "signups-line-marks" },
      path: ["style", "opacity"],
      value: 1,
    },
  ]).document;
  const result = await prepareNativeChartUpdate(await request(doc), {
    itemId: "signups",
    highlightKey: "w3",
  });
  expect(result.commands).toHaveLength(1);
  expect((result.commands[0] as any).target.nodeId).toBe("signups-bar-w3");
  const after = executeVideoProjectCommands(doc, result.commands).document;
  for (const id of ["signups-bars", "signups-line-marks"])
    expect(all(after.items[0].node).find((n) => n.id === id).style).toEqual(
      all(doc.items[0].node).find((n) => n.id === id).style,
    );
  expect(after.items[0].node.style!.blendMode).toBe("source-over");
});
