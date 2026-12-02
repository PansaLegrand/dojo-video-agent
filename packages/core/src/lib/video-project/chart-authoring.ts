import { z } from "zod/v3";
import { completionCanonical } from "../../../../agent-kit/src/index";
import {
  expandMacroNodeInput,
  barLineChartRoles,
  resolveBarLineChartTiming,
} from "@dojo-video-engine/presets/macros";
import {
  colorValueSchema,
  parseColorValue,
} from "@dojo-video-engine/schema/values";
import { sceneNodeSchema, type SceneNode } from "@dojo-video-engine/schema";
import {
  compileNativeAgentResult,
  type NativeAgentRequest,
} from "./agent-runtime";
import {
  executeVideoProjectCommands,
  type VideoProjectCommand,
} from "./commands";
import {
  hashVideoProjectDocument,
  parseVideoProjectDocument,
  type VideoProjectDocument,
} from "./document";
import { generatedTrackCommands } from "./agent-tracks";
const id = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .refine(
    (v) => !["__proto__", "constructor", "prototype"].includes(v),
    "Reserved identity.",
  );
const frame = z.number().int().min(0).max(2_592_000);
const chartText = z
  .string()
  .trim()
  .min(1)
  .max(32)
  .regex(/^[^\r\n\u2028\u2029]+$/u);
const palette = z
  .object({
    background: colorValueSchema.optional(),
    text: colorValueSchema.optional(),
    bars: colorValueSchema.optional(),
    line: colorValueSchema.optional(),
    axis: colorValueSchema.optional(),
  })
  .strict();
const prepareSchema = z
  .object({
    itemId: id,
    trackId: z.string().min(1).max(191),
    name: z.string().max(500).optional(),
    title: z.string().min(1).max(72).optional(),
    unit: chartText,
    domain: z
      .object({ min: z.number().finite(), max: z.number().finite() })
      .strict(),
    data: z
      .array(
        z
          .object({
            key: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/),
            label: chartText,
            value: z.number().finite(),
          })
          .strict(),
      )
      .min(2)
      .max(8),
    from: frame,
    duration: frame.min(1),
    fontFamily: z.string().min(1).max(120).optional(),
    palette: palette.optional(),
    barRevealFrames: frame.optional(),
    lineRevealFrames: frame.optional(),
  })
  .strict();
const inspectSchema = z.object({ itemId: id }).strict();
const updateSchema = z
  .object({
    itemId: id,
    highlightKey: z.string().min(1).max(32).optional(),
    highlightColor: colorValueSchema.optional(),
    barRevealFrames: frame.optional(),
  })
  .strict()
  .refine(
    (v) => v.highlightKey !== undefined || v.barRevealFrames !== undefined,
    "Request a key highlight and/or bar reveal timing.",
  )
  .refine(
    (v) => v.highlightColor === undefined || v.highlightKey !== undefined,
    "highlightColor requires highlightKey.",
  );
async function currentDocument(
  request: NativeAgentRequest,
  edit: unknown | undefined,
) {
  if (request.authoring?.chartAuthoring !== "shared-v1")
    throw Error("Shared chart authoring is not enabled on this saved request.");
  const base = parseVideoProjectDocument(request.document);
  if ((await hashVideoProjectDocument(base)) !== request.baseHash)
    throw Error("Chart source snapshot hash mismatch.");
  if (edit === undefined) return base;
  const compiled = await compileNativeAgentResult(request, edit);
  if (!compiled.proposal) return base;
  const first = executeVideoProjectCommands(
    base,
    compiled.proposal.commands,
  ).document;
  const placement = generatedTrackCommands(base, first, {
    preserveAuthoredPaintOrder: true,
  });
  return placement.length
    ? executeVideoProjectCommands(base, [
        ...compiled.proposal.commands,
        ...placement,
      ]).document
    : first;
}
type ChartNode = SceneNode & {
  style: NonNullable<SceneNode["style"]>;
  animations: NonNullable<SceneNode["animations"]>;
  children: ChartNode[];
};
function nodes(root: SceneNode) {
  const result = new Map<string, ChartNode>();
  const visit = (node: SceneNode): ChartNode => {
    if (result.has(node.id)) throw Error("Ambiguous chart node identities.");
    const view: ChartNode = {
      ...node,
      style: node.style ?? {},
      animations: node.animations ?? [],
      children: [],
    };
    result.set(node.id, view);
    view.children = (node.children ?? []).map(visit);
    return view;
  };
  visit(root);
  return result;
}
function numeric(v: unknown, label: string): number {
  if (typeof v !== "number" || !Number.isFinite(v))
    throw Error(
      `Unsupported modified chart ${label}; inspect it and use explicit native edits.`,
    );
  return v;
}
function near(a: number, b: number) {
  return Math.abs(a - b) <= 1e-8 * Math.max(1, Math.abs(a), Math.abs(b));
}
function geometryFrame(node: ChartNode, label: string) {
  if (
    node.style.position !== "absolute" ||
    [
      "transform",
      "transformOrigin",
      "padding",
      "paddingLeft",
      "paddingRight",
      "paddingTop",
      "paddingBottom",
      "margin",
      "marginLeft",
      "marginRight",
      "marginTop",
      "marginBottom",
      "border",
      "right",
      "bottom",
      "inset",
      "aspectRatio",
      "minWidth",
      "maxWidth",
      "minHeight",
      "maxHeight",
    ].some((k) => node.style[k as keyof typeof node.style] !== undefined) ||
    node.clip ||
    node.mask ||
    node.effect !== undefined
  )
    throw Error(
      `Unsupported modified chart ${label} coordinate space; no fields were overwritten.`,
    );
  const geometryProperties = new Set([
    "left",
    "right",
    "top",
    "bottom",
    "inset",
    "width",
    "height",
    "transform",
    "transformOrigin",
    "padding",
    "paddingTop",
    "paddingRight",
    "paddingBottom",
    "paddingLeft",
    "margin",
    "marginTop",
    "marginRight",
    "marginBottom",
    "marginLeft",
    "minWidth",
    "maxWidth",
    "minHeight",
    "maxHeight",
    "aspectRatio",
  ]);
  const allowed =
    node.type === "shape" && node.shape?.kind === "rect"
      ? new Set(["height", "top"])
      : new Set<string>();
  if (
    node.animations.some(
      (a) => geometryProperties.has(a.property) && !allowed.has(a.property),
    )
  )
    throw Error(
      `Unsupported animated chart ${label} geometry; no fields were overwritten.`,
    );
}
function rgba(value: unknown) {
  const parsed = typeof value === "string" ? parseColorValue(value) : null;
  return parsed?.kind === "rgba" ? parsed : undefined;
}
/** Internal paint-separation heuristic for an ordinary chart, not a WCAG or
 * universal visibility certificate. Opacity, effects and motion still need the
 * owned rendered preview. */
const highlightPolicy = {
  minLineContrast: 2,
  minBackgroundContrast: 2,
  minMarkDistance: 64,
} as const;
type OpaqueRgb = { red: number; green: number; blue: number; alpha: number };
function opaquePaint(value: unknown, role: string): OpaqueRgb {
  const parsed = rgba(value);
  if (!parsed)
    throw Error(
      `Chart highlight needs an opaque numeric ${role} color. A named paint may be expressed in equivalent hex/rgb/hsl notation without changing its appearance; otherwise use explicit reviewed native styling. Timing-only updates remain available.`,
    );
  if (parsed.alpha !== 1)
    throw Error(
      `Checked chart highlight does not support a translucent ${role} paint. Preserve its alpha; do not make manual paint opaque just to use this helper. Use explicit reviewed native styling instead. Timing-only updates remain available.`,
    );
  return parsed;
}
function luminance(color: OpaqueRgb) {
  const channel = (value: number) => {
    const s = value / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return (
    0.2126 * channel(color.red) +
    0.7152 * channel(color.green) +
    0.0722 * channel(color.blue)
  );
}
function contrast(a: OpaqueRgb, b: OpaqueRgb) {
  const x = luminance(a),
    y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
function distance(a: OpaqueRgb, b: OpaqueRgb) {
  return Math.hypot(
    Math.round(a.red) - Math.round(b.red),
    Math.round(a.green) - Math.round(b.green),
    Math.round(a.blue) - Math.round(b.blue),
  );
}
function tint(color: OpaqueRgb, amount: number, toward: 0 | 255) {
  return (
    "#" +
    [color.red, color.green, color.blue]
      .map((channel) =>
        Math.round(channel + (toward - channel) * amount)
          .toString(16)
          .padStart(2, "0"),
      )
      .join("")
  );
}
function chooseHighlight(input: {
  requested?: string;
  current: unknown;
  bar: unknown;
  line: unknown;
  background: unknown;
  brand: unknown[];
}) {
  // Validate all paints even for a zero-valued bar: unrecognized composition is
  // not a reason to guess a highlight and silently hide another mark.
  opaquePaint(input.bar, "current bar");
  const current = opaquePaint(input.current, "current mark"),
    line = opaquePaint(input.line, "connecting line"),
    background = opaquePaint(input.background, "chart background");
  const acceptable = (color: OpaqueRgb) =>
    distance(color, current) >= highlightPolicy.minMarkDistance &&
    contrast(color, line) >= highlightPolicy.minLineContrast &&
    contrast(color, background) >= highlightPolicy.minBackgroundContrast;
  if (input.requested !== undefined) {
    const color = opaquePaint(input.requested, "highlight");
    if (!acceptable(color))
      throw Error(
        "The requested highlight would be indistinct or obscure the connecting line/background. Choose an opaque numeric accent with paint contrast >=2 against both line and background and RGB distance >=64 from the current mark, or omit highlightColor for a checked default.",
      );
    return input.requested;
  }
  // Prefer approved palette colors, then same-hue shades/tints. A bounded set
  // of fallback accents covers palettes where neither black nor white works.
  const candidates = [
    ...input.brand,
    ...[0.2, 0.35, 0.55, 0.75].map((amount) => tint(current, amount, 0)),
    ...[0.2, 0.35, 0.55, 0.75].map((amount) => tint(current, amount, 255)),
    "#1d4ed8",
    "#7c3aed",
    "#b91c1c",
    "#14532d",
    "#facc15",
    "#f8fafc",
    "#101820",
    "#ffffff",
    "#000000",
  ];
  for (const value of candidates) {
    const color = rgba(value);
    if (typeof value === "string" && color?.alpha === 1 && acceptable(color))
      return value;
  }
  throw Error(
    "No safe single-fill highlight exists in the checked palette. Use an explicit reviewed native styling change; the line, background and existing mark must remain distinguishable.",
  );
}
function reveal(node: ChartNode, property: string, start: number, end: number) {
  const tracks = node.animations.filter((t) => t.property === property);
  if (!tracks.length) return 0;
  if (tracks.length !== 1) throw Error("Ambiguous chart reveal tracks.");
  const t = tracks[0];
  if (
    t.kind !== "keyframes" ||
    t.repeat ||
    t.yoyo ||
    t.frames.length !== 2 ||
    t.frames[0].frame !== 0 ||
    !near(Number(t.frames[0].value), start) ||
    !near(Number(t.frames[1].value), end) ||
    t.frames[1].frame < 1
  )
    throw Error(
      "Unsupported modified chart reveal; no animations were overwritten.",
    );
  return t.frames[1].frame;
}
function recognized(document: VideoProjectDocument, itemId: string) {
  const item = document.items.find((i) => i.id === itemId);
  if (!item) throw Error("Chart item not found in this snapshot.");
  const map = nodes(item.node),
    root = map.get(item.node.id)!;
  if (root.id !== itemId || root.type !== "div")
    throw Error("This is not a recognized barLineChart root.");
  const bars = map.get(root.id + "-bars");
  if (
    !bars ||
    bars.type !== "div" ||
    bars.children.length < 2 ||
    bars.children.length > 8
  )
    throw Error("This is not a supported shared bar/line chart.");
  const prefix = root.id + "-bar-",
    keys = bars.children.map((n) =>
      n.id.startsWith(prefix) ? n.id.slice(prefix.length) : "",
    );
  const roles = barLineChartRoles(root.id, keys);
  const rootWidth = numeric(root.style.width, "root width"),
    rootHeight = numeric(root.style.height, "root height");
  if (
    rootWidth <= 0 ||
    rootHeight <= 0 ||
    !Number.isInteger(root.duration) ||
    !root.duration
  )
    throw Error("Chart dimensions or window are invalid.");
  geometryFrame(bars, "bar group");
  if (
    bars.from !== 0 ||
    bars.duration !== undefined ||
    !near(numeric(bars.style.left, "bar group left"), 0) ||
    !near(numeric(bars.style.top, "bar group top"), 0) ||
    !near(numeric(bars.style.width, "bar group width"), rootWidth) ||
    !near(numeric(bars.style.height, "bar group height"), rootHeight)
  )
    throw Error("Chart bar group coordinate space is modified.");
  const get = (name: string, type: string) => {
    const n = map.get(name);
    if (!n || n.type !== type)
      throw Error("Chart roles are missing or modified: " + name);
    return n;
  };
  const line = get(roles.line, "shape"),
    lineMarks = get(roles.lineMarks, "div"),
    axis = get(roles.axis, "div"),
    domain = get(roles.domain, "text");
  geometryFrame(axis, "axis");
  geometryFrame(line, "line");
  if (
    lineMarks.style.position !== "absolute" ||
    [
      "transform",
      "transformOrigin",
      "padding",
      "paddingLeft",
      "paddingRight",
      "paddingTop",
      "paddingBottom",
      "margin",
      "marginLeft",
      "marginRight",
      "marginTop",
      "marginBottom",
      "border",
    ].some(
      (k) => lineMarks.style[k as keyof typeof lineMarks.style] !== undefined,
    ) ||
    lineMarks.clip ||
    lineMarks.mask ||
    lineMarks.effect !== undefined ||
    !near(numeric(lineMarks.style.left, "line group left"), 0) ||
    !near(numeric(lineMarks.style.top, "line group top"), 0) ||
    !near(numeric(lineMarks.style.width, "line group width"), rootWidth) ||
    !near(numeric(lineMarks.style.height, "line group height"), rootHeight)
  )
    throw Error("Chart line group coordinate space is modified.");
  if (
    lineMarks.animations.some((a) =>
      [
        "left",
        "right",
        "top",
        "bottom",
        "inset",
        "height",
        "transform",
        "transformOrigin",
      ].includes(a.property),
    )
  )
    throw Error("Unsupported animated line group geometry.");
  if (
    line.shape?.kind !== "polyline" ||
    line.shape.points.length !== keys.length ||
    lineMarks.style.overflow !== "hidden"
  )
    throw Error("Shared chart line/clip structure is unsupported.");
  const domainMatch = /^(\S+) – (\S+) \((.*)\)$/.exec(domain.text ?? "");
  if (!domainMatch)
    throw Error("Chart domain label is not a recognized source scale.");
  const domainMin = Number(domainMatch[1]),
    domainMax = Number(domainMatch[2]);
  if (
    !Number.isFinite(domainMin) ||
    !Number.isFinite(domainMax) ||
    domainMin >= domainMax ||
    domainMin > 0 ||
    domainMax < 0
  )
    throw Error("Chart domain is invalid.");
  const points = line.shape.points,
    baseline = numeric(axis.style.top, "baseline"),
    lx = numeric(line.style.left, "line left"),
    ly = numeric(line.style.top, "line top"),
    lw = numeric(line.style.width, "line width"),
    lh = numeric(line.style.height, "line height");
  if (
    lw <= 0 ||
    lh <= 0 ||
    !near(numeric(axis.style.left, "axis left"), lx) ||
    !near(numeric(axis.style.width, "axis width"), lw) ||
    !near(baseline, ly + lh * (domainMax / (domainMax - domainMin)))
  )
    throw Error("Chart zero baseline and plot differ.");
  const rows = roles.points.map((role, index) => {
    const bar = get(role.bar, "shape"),
      marker = get(role.marker, "shape"),
      label = get(role.label, "text"),
      value = get(role.value, "text");
    if (
      bar.shape?.kind !== "rect" ||
      marker.shape?.kind !== "ellipse" ||
      !value.text?.trim() ||
      !Number.isFinite(Number(value.text))
    )
      throw Error("Chart values or mark types are unsupported.");
    geometryFrame(bar, "bar");
    geometryFrame(marker, "marker");
    if (
      bar.from !== 0 ||
      marker.from !== 0 ||
      line.from !== 0 ||
      bar.duration !== undefined ||
      marker.duration !== undefined ||
      line.duration !== undefined
    )
      throw Error("Chart mark windows are modified.");
    const number = Number(value.text),
      x = numeric(bar.style.left, "bar left"),
      y = numeric(bar.style.top, "bar top"),
      w = numeric(bar.style.width, "bar width"),
      h = numeric(bar.style.height, "bar height"),
      point = points[index];
    const px = lx + numeric(point.x, "point x") * lw,
      py = ly + numeric(point.y, "point y") * lh;
    if (
      number < domainMin ||
      number > domainMax ||
      String(number) !== value.text ||
      !near(point.x, (index + 0.5) / keys.length) ||
      !near(point.y, (domainMax - number) / (domainMax - domainMin)) ||
      w <= 0 ||
      h < 0 ||
      !near(x + w / 2, px) ||
      !near(number < 0 ? y + h : y, py) ||
      !near(number < 0 ? y : y + h, baseline) ||
      !near(
        numeric(marker.style.left, "marker left") +
          numeric(marker.style.width, "marker width") / 2,
        px,
      ) ||
      !near(
        numeric(marker.style.top, "marker top") +
          numeric(marker.style.height, "marker height") / 2,
        py,
      )
    )
      throw Error(
        "Chart bar/line/marker geometry has drifted; targeted update would be ambiguous.",
      );
    const heightReveal = reveal(bar, "height", 0, h),
      topReveal = reveal(bar, "top", baseline, y);
    if (heightReveal !== topReveal)
      throw Error("Chart entrance tracks no longer share a timing.");
    return {
      key: role.key,
      displayLabel: label.text ?? "",
      value: number,
      nodes: role,
      labelColor: label.style.color,
      barColor: bar.style.fill,
      markerColor: marker.style.fill,
      barRevealFrames: heightReveal,
      bar,
      marker,
    };
  });
  const barRevealFrames = rows[0].barRevealFrames;
  if (
    rows.some((r) => r.barRevealFrames !== barRevealFrames) ||
    lineMarks.from !== barRevealFrames ||
    lineMarks.duration !== (root.duration ?? 0) - barRevealFrames
  )
    throw Error("Chart group timing is inconsistent.");
  const firstMarker = rows[0].marker,
    lastMarker = rows.at(-1)!.marker;
  const clipStart = numeric(firstMarker.style.left, "first marker left") - 1,
    clipEnd =
      numeric(lastMarker.style.left, "last marker left") +
      numeric(lastMarker.style.width, "last marker width") +
      1;
  const lineRevealFrames = reveal(lineMarks, "width", clipStart, clipEnd);
  resolveBarLineChartTiming({
    duration: root.duration!,
    fps: document.format.fps,
    barRevealFrames,
    lineRevealFrames,
  });
  return {
    item,
    root,
    map,
    roles,
    rows,
    lineMarks,
    barRevealFrames,
    lineRevealFrames,
    baseline,
    domain: domain.text,
  };
}
/** Only the registered chart's ordinary opaque ancestor stack is covered by
 * the static paint calculation. Richer layering is preserved, never flattened. */
function assertHighlightPaintContext(
  chart: ReturnType<typeof recognized>,
  changed: ChartNode,
) {
  const bars = chart.map.get(chart.roles.bars)!;
  const line = chart.map.get(chart.roles.line)!;
  if (
    !chart.root.children.includes(bars) ||
    !chart.root.children.includes(chart.lineMarks) ||
    !chart.lineMarks.children.includes(line)
  )
    throw Error(
      "Checked highlight requires the original chart ancestor structure. Preserve custom wrappers and use explicit reviewed native styling instead.",
    );
  for (const row of chart.rows)
    if (
      !bars.children.includes(row.bar) ||
      !chart.lineMarks.children.includes(row.marker)
    )
      throw Error(
        "Checked highlight cannot infer paint through custom mark wrappers. Preserve them and use explicit reviewed native styling.",
      );
  for (const group of [chart.root, bars, chart.lineMarks])
    if (
      group.animations.some((animation) =>
        ["background", "backgroundColor"].includes(animation.property),
      )
    )
      throw Error(
        "Checked highlight does not infer animated ancestor backgrounds. Preserve that paint animation and use explicit reviewed native styling.",
      );
  for (const group of [bars, chart.lineMarks]) {
    const paint = group.style.background ?? group.style.backgroundColor;
    const parsed =
      typeof paint === "string" ? parseColorValue(paint) : undefined;
    const transparent =
      (parsed?.kind === "named" && parsed.name === "transparent") ||
      (parsed?.kind === "rgba" && parsed.alpha === 0);
    if (paint !== undefined && !transparent)
      throw Error(
        "Checked highlight does not support extra bar/line-group background paint. Preserve the manual background and use explicit reviewed native styling; timing-only updates remain available.",
      );
  }
  for (const node of [chart.root, bars, chart.lineMarks, line, changed]) {
    if (
      (node.style.opacity !== undefined && node.style.opacity !== 1) ||
      node.animations.some((animation) => animation.property === "opacity") ||
      (node.style.blendMode !== undefined &&
        node.style.blendMode !== "source-over") ||
      (node.style.filter !== undefined && node.style.filter !== "none") ||
      (node.style.backdropFilter !== undefined &&
        node.style.backdropFilter !== "none") ||
      node.clip ||
      node.mask ||
      node.effect
    )
      throw Error(
        "Checked highlight cannot infer effective paint through opacity, blending, filters, clipping or masks on its mark/ancestors. Preserve that compositing and use explicit reviewed native styling; timing-only updates remain available.",
      );
  }
}

async function descriptor(
  request: NativeAgentRequest,
  document: VideoProjectDocument,
  chart: ReturnType<typeof recognized>,
) {
  return {
    snapshotHash: request.baseHash,
    candidateHash: await hashVideoProjectDocument(document),
    itemId: chart.item.id,
    rootId: chart.root.id,
    from: chart.root.from,
    duration: chart.root.duration,
    domainLabel: chart.domain,
    barRevealFrames: chart.barRevealFrames,
    lineRevealFrames: chart.lineRevealFrames,
    data: chart.rows.map(({ bar, marker, ...row }) => row),
    coverage: {
      complete: true,
      total: chart.rows.length,
      returned: chart.rows.length,
    },
    note: "Recognized editable native chart structure, not hidden metadata. Manual display labels/colors are read as they exist now.",
  };
}
export async function prepareNativeChart(
  request: NativeAgentRequest,
  input: unknown,
  edit?: unknown,
) {
  const p = prepareSchema.parse(input),
    document = await currentDocument(request, edit);
  if (document.items.some((i) => i.id === p.itemId))
    throw Error(
      "Chart item already exists; inspect/update it instead of recreating it.",
    );
  if (!document.tracks.some((t) => t.id === p.trackId && t.kind === "visual"))
    throw Error("Choose an existing visual track.");
  if (p.from + p.duration > document.format.durationInFrames)
    throw Error(
      "Chart exceeds the current composition; set the requested format in the draft first.",
    );
  const desiredRoles = barLineChartRoles(
    p.itemId,
    p.data.map((point) => point.key),
  );
  const desiredIds = [
    desiredRoles.root,
    desiredRoles.axis,
    desiredRoles.domain,
    desiredRoles.bars,
    desiredRoles.lineMarks,
    desiredRoles.line,
    ...(p.title ? [desiredRoles.title] : []),
    ...desiredRoles.points.flatMap((point) => [
      point.bar,
      point.marker,
      point.label,
      point.value,
    ]),
  ];
  const existingIds = document.items.flatMap((item) => [
    ...nodes(item.node).keys(),
  ]);
  const collisions = desiredIds.filter((id) => existingIds.includes(id));
  if (collisions.length)
    throw Error(
      "Chart node identities already exist. Choose a unique itemId; no IDs were renamed: " +
        collisions.slice(0, 8).join(", "),
    );
  const brand = document.creativeContext.brandKit,
    colors = brand?.colors;
  const defaults = {
    background: colors?.background,
    text: colors?.foreground,
    bars: colors?.primary,
    line: colors?.accent,
    axis: colors?.foreground,
  };
  const { itemId, trackId, name, ...params } = p;
  const expanded = expandMacroNodeInput(
    {
      macro: "barLineChart",
      ...params,
      id: itemId,
      fontFamily: p.fontFamily ?? brand?.typography?.bodyFont,
      palette: { ...defaults, ...p.palette },
    },
    {
      width: document.format.width,
      height: document.format.height,
      fps: document.format.fps,
      duration: document.format.durationInFrames,
      existingIds,
    },
  );
  if (!expanded.ok) throw Error(expanded.errors.join(" "));
  const node = sceneNodeSchema.parse(expanded.nodes[0]);
  if (expanded.nodes.length !== 1 || node.id !== p.itemId)
    throw Error("Prepared chart identities changed; choose a unique itemId.");
  const generatedIds = new Set(nodes(node).keys());
  if (desiredIds.some((id) => !generatedIds.has(id)))
    throw Error("Prepared chart role identities are incomplete.");
  const command = {
    type: "insertGraphic" as const,
    itemId: p.itemId,
    trackId: p.trackId,
    name: p.name ?? p.title ?? "Data chart",
    node,
  };
  return {
    snapshotHash: request.baseHash,
    candidateHash: await hashVideoProjectDocument(document),
    commands: [command],
    roles: desiredRoles,
    timing: resolveBarLineChartTiming({
      duration: p.duration,
      fps: document.format.fps,
      barRevealFrames: p.barRevealFrames,
      lineRevealFrames: p.lineRevealFrames,
    }),
    note: "Put every returned command directly in your draft. The helper computes all chart geometry; do not replace its line points or duplicate its labels.",
  };
}
export async function inspectNativeChart(
  request: NativeAgentRequest,
  input: unknown,
  edit?: unknown,
) {
  const p = inspectSchema.parse(input),
    document = await currentDocument(request, edit);
  return descriptor(request, document, recognized(document, p.itemId));
}
export async function prepareNativeChartUpdate(
  request: NativeAgentRequest,
  input: unknown,
  edit?: unknown,
) {
  const p = updateSchema.parse(input),
    document = await currentDocument(request, edit),
    chart = recognized(document, p.itemId),
    commands: VideoProjectCommand[] = [];
  let highlight:
    | undefined
    | {
        key: string;
        target: "bar" | "marker";
        color: string;
        lineContrast: number;
        backgroundContrast: number;
        policy: typeof highlightPolicy;
        coverage: string;
      };
  const set = (nodeId: string, path: string[], value: any) =>
    commands.push({
      type: "set",
      target: { kind: "node", itemId: p.itemId, nodeId },
      path,
      value,
    });
  if (p.highlightKey !== undefined) {
    const row = chart.rows.find((r) => r.key === p.highlightKey);
    if (!row)
      throw Error(
        "Unknown chart key. Inspect current stable keys: " +
          chart.rows.map((r) => r.key).join(", "),
      );
    const changedMark = row.value === 0 ? row.marker : row.bar;
    if (changedMark.animations.some((a) => a.property === "fill"))
      throw Error(
        "The selected chart mark has an animated fill. Use an explicit native edit to preserve or revise that manual animation.",
      );
    assertHighlightPaintContext(chart, changedMark);
    const line = chart.map.get(chart.roles.line)!;
    if (
      line.animations.some((animation) => animation.property === "stroke") ||
      chart.root.animations.some((animation) =>
        ["background", "backgroundColor"].includes(animation.property),
      )
    )
      throw Error(
        "An animated line/background paint needs an explicit native styling edit and preview; no highlight colors were guessed.",
      );
    const brand = document.creativeContext.brandKit?.colors;
    const background =
      chart.root.style.background ??
      chart.root.style.backgroundColor ??
      document.format.backgroundColor;
    const color = chooseHighlight({
      requested: p.highlightColor,
      current: row.value === 0 ? row.marker.style.fill : row.bar.style.fill,
      bar: row.bar.style.fill,
      line: line.style.stroke,
      background,
      brand: [
        brand?.accent,
        brand?.primary,
        brand?.foreground,
        brand?.background,
      ],
    });
    // Preserve the line and marker paints on nonzero bars. Reusing the bar's
    // highlight for the marker would cover the connecting line at the vertex.
    if (row.value === 0) set(row.nodes.marker, ["style", "fill"], color);
    else set(row.nodes.bar, ["style", "fill"], color);
    highlight = {
      key: row.key,
      target: row.value === 0 ? "marker" : "bar",
      color,
      lineContrast: contrast(
        opaquePaint(color, "highlight"),
        opaquePaint(line.style.stroke, "connecting line"),
      ),
      backgroundContrast: contrast(
        opaquePaint(color, "highlight"),
        opaquePaint(background, "chart background"),
      ),
      policy: highlightPolicy,
      coverage:
        "Opaque registered-chart paint separation only; other overlays, effects and motion still require the owned preview. Not an accessibility certificate.",
    };
  }
  if (p.barRevealFrames !== undefined) {
    if (
      p.barRevealFrames !== chart.barRevealFrames &&
      (chart.lineMarks.animations.some((a) => a.property !== "width") ||
        chart.map.get(chart.roles.line)!.animations.length ||
        chart.rows.some((row) => row.marker.animations.length))
    )
      throw Error(
        "Retiming would change the phase of a manual line/marker animation. Use explicit native edits; no animations were overwritten.",
      );
    const timing = resolveBarLineChartTiming({
      duration: chart.root.duration!,
      fps: document.format.fps,
      barRevealFrames: p.barRevealFrames,
      lineRevealFrames: chart.lineRevealFrames,
    });
    for (const row of chart.rows) {
      const controlled = ["height", "top"];
      const updates: ChartNode["animations"] = row.bar.animations.flatMap(
        (a) =>
          controlled.includes(a.property)
            ? timing.barRevealFrames
              ? [
                  {
                    ...structuredClone(a),
                    frames: [
                      { ...a.frames[0], frame: 0 },
                      { ...a.frames[1], frame: timing.barRevealFrames },
                    ],
                  },
                ]
              : []
            : [structuredClone(a)],
      );
      if (timing.barRevealFrames)
        for (const [property, start, end] of [
          ["height", 0, numeric(row.bar.style.height, "bar height")],
          ["top", chart.baseline, numeric(row.bar.style.top, "bar top")],
        ] as const) {
          if (!row.bar.animations.some((a) => a.property === property))
            updates.push({
              kind: "keyframes",
              property,
              frames: [
                { frame: 0, value: start },
                { frame: timing.barRevealFrames, value: end },
              ],
            });
        }
      set(row.nodes.bar, ["animations"], updates);
    }
    set(chart.roles.lineMarks, ["from"], timing.lineFrom);
    set(chart.roles.lineMarks, ["duration"], timing.lineDuration);
  }
  return {
    ...(await descriptor(request, document, chart)),
    ...(highlight ? { highlight } : {}),
    commands,
    note: "Apply only these targeted commands to the existing chart. All label text/colors, values, static geometry, IDs and unrelated properties remain unchanged.",
  };
}

/** Classify visual chart changes from native document content, not model tool
 * choices or declarations. Damaged role geometry still requires inspection. */
export async function nativeChartRequiresPreview(
  request: NativeAgentRequest,
  edit: unknown,
): Promise<boolean> {
  if (request.authoring?.chartPreview !== "owned-v1") return false;
  const before = parseVideoProjectDocument(request.document),
    after = await currentDocument(request, edit);
  const charts = (document: VideoProjectDocument) => {
    const found = new Map<string, unknown>();
    for (const item of document.items) {
      const map = nodes(item.node);
      for (const group of map.values()) {
        if (!group.id.endsWith("-bars")) continue;
        const prefix = group.id.slice(0, -5);
        if (
          !map.has(prefix + "-line-marks") &&
          !map.has(prefix + "-line") &&
          !map.has(prefix + "-domain")
        )
          continue;
        const root = map.get(prefix) ?? map.get(item.node.id)!;
        const value = structuredClone(root);
        const strip = (node: ChartNode) => {
          if (
            node.type === "text" &&
            (node.id === prefix + "-title" ||
              node.id.startsWith(prefix + "-label-"))
          ) {
            delete node.text;
            delete node.style.color;
          }
          node.children.forEach(strip);
        };
        strip(value);
        found.set(item.id + "\0" + prefix, {
          node: value,
          trackId: item.trackId,
        });
      }
    }
    return found;
  };
  const previous = charts(before),
    next = charts(after);
  if (!previous.size && !next.size) return false;
  if (completionCanonical(before.format) !== completionCanonical(after.format))
    return true;
  const fontAssets = (document: VideoProjectDocument) =>
    Object.fromEntries(
      Object.entries(document.assets).filter(
        ([, asset]) => asset.type === "font",
      ),
    );
  if (
    completionCanonical(fontAssets(before)) !==
    completionCanonical(fontAssets(after))
  )
    return true;
  if (previous.size !== next.size) return true;
  for (const [key, value] of previous)
    if (
      !next.has(key) ||
      completionCanonical(value) !== completionCanonical(next.get(key))
    )
      return true;
  return false;
}
