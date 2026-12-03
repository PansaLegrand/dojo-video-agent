import { z } from "zod/v3";
import {
  parseColor,
  resolveObjectFitRect,
  transformLayoutRect,
  type DisplayGroup,
} from "@dojo-video-engine/core";
import type { SceneNodeInput } from "@dojo-video-engine/schema";
import {
  browserInspectionRequestSchema,
  browserInspectionGrantSchema,
  validateBrowserInspectionReceipt,
  browserHostValueHash,
} from "./browser-host-requests";
import {
  parseVideoProjectDocument,
  hashVideoProjectDocument,
  canonicalSerialize,
  type VideoProjectDocument,
} from "./document";
import {
  executeVideoProjectCommands,
  type VideoProjectCommand,
} from "./commands";
import { compileVideoProjectDocument } from "./compilation";
import { diagnosticDisplayList } from "./diagnostic-display-list";
import { sourceWindow } from "./source-clock";

const id = z.string().min(1).max(191);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
export const speechLayoutRectSchema = z
  .object({
    x: z.number().finite().nonnegative(),
    y: z.number().finite().nonnegative(),
    width: z.number().finite().positive(),
    height: z.number().finite().positive(),
  })
  .strict();
type Rect = z.infer<typeof speechLayoutRectSchema>;
export const speechLayoutInputSchema = z
  .object({
    inspectionRequestId: id,
    sourceRevision: id,
    sourceItemIds: z.array(id).min(1).max(8),
    sourceViewport: speechLayoutRectSchema.optional(),
    placements: z
      .array(
        z
          .object({
            itemId: id,
            region: speechLayoutRectSchema,
            fontSize: z.number().finite().min(16).max(96).optional(),
            maxLines: z.number().int().min(1).max(4).optional(),
            paddingPx: z.number().finite().min(0).max(24).optional(),
          })
          .strict(),
      )
      .min(1)
      .max(12),
    protectedRegions: z
      .array(
        z
          .object({
            frameSha256: digest,
            kind: z.enum(["face", "burned-text", "logo", "other"]),
            region: speechLayoutRectSchema,
          })
          .strict(),
      )
      .max(32),
  })
  .strict();
export type SpeechLayoutInput = z.infer<typeof speechLayoutInputSchema>;
export type SpeechLayoutInspection = Readonly<{
  requestId: string;
  receiptHash: string;
  projectId: string;
  runId: string;
  snapshot: { revision: number; documentHash: string };
  source: { sourceId: string; sourceRevision: string; contentHash: string };
  displayWidth: number;
  displayHeight: number;
  frames: ReadonlyArray<{
    sha256: string;
    requestedMs: number;
    actualMs: number;
    durationMs: number;
    width: number;
    height: number;
  }>;
}>;
/** The host must obtain this envelope through its owned receipt reader. A model
 * cannot grant source authority by sending a shape that resembles this object. */
export function speechInspectionEvidence(raw: unknown): SpeechLayoutInspection {
  const envelope = z
    .object({ request: z.unknown(), grant: z.unknown(), receipt: z.unknown() })
    .strict()
    .parse(raw);
  const request = browserInspectionRequestSchema.parse(envelope.request),
    grant = browserInspectionGrantSchema.parse(envelope.grant);
  const receipt = validateBrowserInspectionReceipt(
    request,
    grant,
    envelope.receipt,
  );
  if (
    request.source.type !== "video" ||
    request.contactSheet ||
    receipt.frames.some((f) => f.contactSheet || f.durationMs === null)
  )
    throw Error(
      "Speech layout requires owned individual video frames, not a contact-sheet coordinate system.",
    );
  return {
    requestId: request.id,
    receiptHash: browserHostValueHash(receipt),
    projectId: request.projectId,
    runId: request.runId,
    snapshot: request.snapshot,
    source: {
      sourceId: request.source.sourceId,
      sourceRevision: request.source.sourceRevision,
      contentHash: request.source.contentHash,
    },
    displayWidth: receipt.provenance.displayWidth,
    displayHeight: receipt.provenance.displayHeight,
    frames: receipt.frames.map((f) => ({
      sha256: f.sha256,
      requestedMs: f.requestedMs,
      actualMs: f.actualMs,
      durationMs: f.durationMs!,
      width: f.width,
      height: f.height,
    })),
  };
}
const intersects = (a: Rect, b: Rect) =>
  a.x < b.x + b.width - 1e-6 &&
  b.x < a.x + a.width - 1e-6 &&
  a.y < b.y + b.height - 1e-6 &&
  b.y < a.y + a.height - 1e-6;
const contains = (a: Rect, b: Rect) =>
  b.x >= a.x - 1e-6 &&
  b.y >= a.y - 1e-6 &&
  b.x + b.width <= a.x + a.width + 1e-6 &&
  b.y + b.height <= a.y + a.height + 1e-6;
const same = (a: unknown, b: unknown) =>
  a === undefined || b === undefined
    ? a === b
    : canonicalSerialize(a) === canonicalSerialize(b);
function interval(item: VideoProjectDocument["items"][number]) {
  return {
    from: item.node.from ?? 0,
    to: (item.node.from ?? 0) + (item.node.duration ?? 0),
  };
}
const temporal = (
  a: ReturnType<typeof interval>,
  b: ReturnType<typeof interval>,
) => a.from < b.to && b.from < a.to;
const normalize = (s: string) => s.replace(/\s/gu, "");
function flat(groups: readonly DisplayGroup[], opacity = 1): DisplayGroup[] {
  return groups.flatMap((g) => {
    const effective = g.composite.opacity * opacity;
    return [
      { ...g, composite: { ...g.composite, opacity: effective } },
      ...flat(g.children, effective),
    ];
  });
}
function simpleGeometry(node: SceneNodeInput, what: string) {
  if (
    node.type === "extension" ||
    node.type === "effect" ||
    node.mask ||
    node.clip ||
    node.style?.filter ||
    node.style?.backdropFilter ||
    (node.style?.blendMode && node.style.blendMode !== "source-over") ||
    (node.style?.transform && node.style.transform !== "none")
  )
    throw Error(
      `${what} uses unsupported transform, effect, mask or clip geometry. Normalize it explicitly before preparing this layout.`,
    );
  if (
    node.animations?.some(
      (a) => a.kind !== "keyframes" || a.property !== "opacity",
    )
  )
    throw Error(
      `${what} has animated geometry or paint. This helper handles static geometry and opacity only.`,
    );
}
function isCoveringPaint(g: DisplayGroup) {
  if (
    g.background?.paint.kind === "color" &&
    (parseColor(g.background.paint.source)?.a ?? 0) * g.composite.opacity > 0.15
  )
    return true;
  if (g.content?.kind === "media" || g.content?.kind === "extension")
    return true;
  if (g.content?.kind === "text")
    return (parseColor(g.content.fill)?.a ?? 1) * g.composite.opacity > 0.15;
  if (g.content?.kind === "shape")
    return (
      (parseColor(String(g.node.style.fill ?? ""))?.a ?? 0) *
        g.composite.opacity >
      0.15
    );
  return false;
}
export type SpeechLayoutCheck = {
  code: string;
  passed: boolean;
  severity: "error" | "warning";
  message: string;
  itemId?: string;
  frame?: number;
  cueId?: string;
};
/** Prepare only explicitly chosen layout changes. Cue text, clocks, bindings and
 * other source/style facts are preserved. Region labels are caller observations,
 * never automatic face/OCR detection or continuous-motion acceptance. */
export async function prepareSpeechLayout(
  inputDocument: VideoProjectDocument,
  raw: unknown,
  inspection: SpeechLayoutInspection,
) {
  const input = speechLayoutInputSchema.parse(raw),
    document = parseVideoProjectDocument(inputDocument),
    beforeHash = await hashVideoProjectDocument(document);
  if (
    input.inspectionRequestId !== inspection.requestId ||
    input.sourceRevision !== inspection.source.sourceRevision
  )
    throw Error("The selected source inspection/revision changed.");
  if (
    new Set(input.sourceItemIds).size !== input.sourceItemIds.length ||
    new Set(input.placements.map((p) => p.itemId)).size !==
      input.placements.length
  )
    throw Error(
      "Source and target item IDs must be distinct within each selection.",
    );
  const source = document.sources[inspection.source.sourceId];
  if (
    !source ||
    source.revision !== inspection.source.sourceRevision ||
    source.contentHash !== inspection.source.contentHash
  )
    throw Error(
      "The owned source pixels no longer match this document's source revision/hash.",
    );
  const canvas = {
      x: 0,
      y: 0,
      width: document.format.width,
      height: document.format.height,
    },
    byId = new Map(document.items.map((i) => [i.id, i])),
    tracks = new Map(document.tracks.map((t) => [t.id, t]));
  const sources = input.sourceItemIds.map((itemId) => {
    const item = byId.get(itemId);
    if (
      !item ||
      item.node.type !== "video" ||
      item.node.assetId !== inspection.source.sourceId ||
      item.caption
    )
      throw Error("Choose video fragments from this exact inspected source.");
    const track = tracks.get(item.trackId);
    if (!track || track.hidden || (input.sourceViewport && track.locked))
      throw Error(
        "The source must be visible and any requested source reframing must be unlocked.",
      );
    simpleGeometry(item.node, `Source ${itemId}`);
    if (
      item.node.animations?.length ||
      item.node.children?.length ||
      Number(item.node.style?.opacity ?? 1) !== 1 ||
      Object.entries(item.node.style ?? {}).some(
        ([k, v]) =>
          k.startsWith("border") &&
          k.toLowerCase().includes("radius") &&
          v !== 0,
      )
    )
      throw Error(
        "Source projection requires a static opaque, unclipped video rectangle.",
      );
    return item;
  });
  const sourceIds = new Set(input.sourceItemIds),
    checks: SpeechLayoutCheck[] = [];
  const add = (c: SpeechLayoutCheck) => {
    if (
      !checks.some(
        (v) =>
          v.code === c.code &&
          v.itemId === c.itemId &&
          v.cueId === c.cueId &&
          v.message === c.message,
      )
    )
      checks.push(c);
  };
  const windows = sources.map((item) => ({
    itemId: item.id,
    ...sourceWindow(item, document.format.fps),
  }));
  const missingWindows = windows.filter(
    (w) =>
      !inspection.frames.some(
        (f) => f.actualMs < w.endMs && f.actualMs + f.durationMs > w.startMs,
      ),
  );
  for (const w of missingWindows)
    add({
      code: "source-frame-coverage",
      passed: false,
      severity: "error",
      itemId: w.itemId,
      message: `No inspected frame intersects source window ${w.startMs}–${w.endMs} ms. Inspect that fragment; prior frames do not prove its visual content.`,
    });
  const protectedInput = input.protectedRegions.map((r) => {
    const f = inspection.frames.find((f) => f.sha256 === r.frameSha256);
    if (
      !f ||
      !contains({ x: 0, y: 0, width: f.width, height: f.height }, r.region)
    )
      throw Error(
        "Protected regions must reference an owned individual frame and fit its displayed pixels.",
      );
    return { ...r, frame: f };
  });
  const targets = input.placements.map((p) => {
    const item = byId.get(p.itemId);
    if (!item || sourceIds.has(item.id))
      throw Error(
        "Choose existing caption or source-bound callout items, not source clips.",
      );
    const t = tracks.get(item.trackId);
    if (!t || t.hidden || t.locked)
      throw Error("Layout targets must be visible unlocked visual items.");
    const binding = Object.values(document.bindings).find(
      (b) => b.itemId === item.id && b.status === "active",
    );
    const linked = item.caption?.sourceItemId ?? binding?.sourceItemId;
    if (!linked || !sourceIds.has(linked))
      throw Error(
        `Layout target ${item.id} is not linked to one of the selected source fragments.`,
      );
    const sourceItem = byId.get(linked)!;
    if (!containsTime(interval(sourceItem), interval(item)))
      throw Error(
        `Layout target ${item.id} extends outside its source fragment.`,
      );
    simpleGeometry(item.node, `Target ${item.id}`);
    if (item.caption?.motion)
      throw Error(
        "Animated caption geometry needs explicit preview-based review; this helper only prepares static caption layout.",
      );
    let textNode = item.node;
    if (!item.caption && item.node.type !== "text") {
      if (
        item.node.type !== "div" ||
        item.node.children?.length !== 1 ||
        item.node.children[0]?.type !== "text"
      )
        throw Error(
          "Callout layout supports a text node or one-text-child plate; complex graphics need an explicit native edit.",
        );
      textNode = item.node.children[0]!;
      simpleGeometry(textNode, `Callout text ${textNode.id}`);
      if (textNode.children?.length)
        throw Error("Nested callout text geometry is unsupported.");
    }
    if (!contains(canvas, p.region))
      throw Error(`Chosen region for ${item.id} is outside the canvas.`);
    return { placement: p, item, sourceItem, textNode };
  });
  const commands: VideoProjectCommand[] = [];
  const style = (
    itemId: string,
    node: SceneNodeInput,
    key: string,
    value: unknown,
  ) => {
    if (
      !same(
        node.style?.[key as keyof NonNullable<SceneNodeInput["style"]>],
        value,
      )
    )
      commands.push({
        type: "set",
        target: { kind: "node", itemId, nodeId: node.id },
        path: ["style", key],
        value: value as never,
      });
  };
  const clear = (itemId: string, node: SceneNodeInput, key: string) => {
    if (Object.hasOwn(node.style ?? {}, key))
      commands.push({
        type: "clear",
        target: { kind: "node", itemId, nodeId: node.id },
        path: ["style", key],
      });
  };
  const place = (itemId: string, node: SceneNodeInput, r: Rect) => {
    for (const k of ["right", "bottom", "inset"]) clear(itemId, node, k);
    for (const [k, v] of Object.entries({
      position: "absolute",
      left: r.x,
      top: r.y,
      width: r.width,
      height: r.height,
    }))
      style(itemId, node, k, v);
  };
  if (input.sourceViewport) {
    if (!contains(canvas, input.sourceViewport))
      throw Error("The contained source viewport must fit the canvas.");
    for (const s of sources) {
      place(s.id, s.node, input.sourceViewport);
      style(s.id, s.node, "objectFit", "contain");
    }
  }
  for (const { placement: p, item, textNode } of targets) {
    place(item.id, item.node, p.region);
    const text = item.caption ? item.node : textNode;
    if (text !== item.node) {
      const padding = p.paddingPx ?? 8;
      if (p.region.width <= padding * 2 || p.region.height <= padding * 2)
        throw Error("Callout region has no inner text area.");
      place(item.id, text, {
        x: padding,
        y: padding,
        width: p.region.width - padding * 2,
        height: p.region.height - padding * 2,
      });
    }
    if (p.fontSize !== undefined) style(item.id, text, "fontSize", p.fontSize);
    style(item.id, text, "textFit", "shrink");
    style(
      item.id,
      text,
      "minFontSize",
      Math.max(16, Number(text.style?.minFontSize ?? 16)),
    );
    style(
      item.id,
      text,
      "maxLines",
      p.maxLines ?? Number(text.style?.maxLines ?? 2),
    );
  }
  if (commands.length > 100)
    throw Error(
      "Layout exceeds 100 native property changes; prepare fewer source fragments/targets per call.",
    );
  const candidate = commands.length
    ? executeVideoProjectCommands(document, commands).document
    : document;
  const compiled = compileVideoProjectDocument(
    candidate,
    Object.fromEntries(
      Object.keys(candidate.assets).map((k) => [k, "asset:" + k]),
    ),
    { sourceMap: true },
  );
  const owners = new Map(
    Object.entries(compiled.sourceMap ?? {}).map(([nodeId, v]) => [
      nodeId,
      v.itemId,
    ]),
  );
  const frames = new Set<number>();
  for (const { item } of targets) {
    const win = interval(item);
    frames.add(win.from);
    frames.add(win.to - 1);
    for (
      let f = win.from;
      f < win.to;
      f += Math.max(1, Math.floor(document.format.fps / 4))
    ) {
      frames.add(f);
      if (frames.size > 192) break;
    }
    for (const cue of item.caption?.cues ?? []) {
      const from =
          win.from + Math.round((cue.startMs * document.format.fps) / 1000),
        to = win.from + Math.round((cue.endMs * document.format.fps) / 1000);
      if (to > from) {
        frames.add(from);
        frames.add(to - 1);
        frames.add(Math.floor((from + to - 1) / 2));
      } else
        add({
          code: "cue-frame-coverage",
          passed: false,
          severity: "error",
          itemId: item.id,
          cueId: cue.id,
          message:
            "This cue has no visible output frame; repair the host cue plan without inventing evidence timing.",
        });
      const ms = cue.endMs - cue.startMs,
        rate = Array.from(cue.text.replace(/\s/gu, "")).length / (ms / 1000);
      if (ms < 200 || rate > 24)
        add({
          code: "caption-reading-duration",
          passed: false,
          severity: "warning",
          itemId: item.id,
          cueId: cue.id,
          message: `Source-bound cue is ${Math.round(ms)} ms (${rate.toFixed(1)} characters/s). Timing is preserved; inspect real playback or improve the trusted cue plan.`,
        });
    }
    if (!item.caption) {
      const copy = texts(item.node).join(" "),
        needed = Math.min(
          8000,
          Math.max(900, (Array.from(copy).length / 18) * 1000),
        );
      if (((win.to - win.from) / document.format.fps) * 1000 < needed)
        add({
          code: "callout-reading-duration",
          passed: false,
          severity: "error",
          itemId: item.id,
          message: `Callout needs about ${Math.ceil(needed)} ms of readable hold. Use source-bound anchorSpeech.holdMs; layout never changes its timing.`,
        });
    }
  }
  if (frames.size > 192)
    add({
      code: "layout-coverage",
      passed: false,
      severity: "error",
      message:
        "More than 192 event/interval frames are needed. Split this bounded layout request; no complete layout pass is claimed.",
    });
  const projections: Array<{
    itemId: string;
    imageBounds: Rect;
    viewportBounds: Rect;
    protectedRegions: Array<{
      kind: SpeechLayoutInput["protectedRegions"][number]["kind"];
      frameSha256: string;
      rect: Rect;
    }>;
  }> = [];
  const observed = new Set<string>();
  for (const frame of [...frames]
    .filter((f) => f >= 0 && f < document.format.durationInFrames)
    .sort((a, b) => a - b)
    .slice(0, 192)) {
    let groups: DisplayGroup[];
    try {
      groups = flat(diagnosticDisplayList(compiled.scene, frame).groups);
    } catch (e) {
      add({
        code: "text-fit",
        passed: false,
        severity: "error",
        frame,
        message: e instanceof Error ? e.message : String(e),
      });
      continue;
    }
    const map = new Map(groups.map((g) => [g.nodeId, g]));
    for (const sourceItem of sources) {
      const window = interval(sourceItem);
      if (frame < window.from || frame >= window.to) continue;
      const g = map.get(sourceItem.node.id);
      if (!g || g.content?.kind !== "media") {
        add({
          code: "source-layout",
          passed: false,
          severity: "error",
          frame,
          itemId: sourceItem.id,
          message:
            "Source media is not present in this sampled candidate frame.",
        });
        continue;
      }
      const m = g.worldTransform;
      if (
        m.b !== 0 ||
        m.c !== 0 ||
        m.a <= 0 ||
        m.d <= 0 ||
        g.clip ||
        g.mask ||
        g.composite.opacity !== 1
      ) {
        add({
          code: "source-layout",
          passed: false,
          severity: "error",
          itemId: sourceItem.id,
          message:
            "Source framing is not a supported positive axis-aligned rectangle.",
        });
        continue;
      }
      const box = g.content.bounds,
        fit = resolveObjectFitRect(
          g.content.objectFit,
          g.content.objectPosition,
          box,
          { width: inspection.displayWidth, height: inspection.displayHeight },
        );
      const image = transformLayoutRect(m, {
          x: box.x + fit.x,
          y: box.y + fit.y,
          width: fit.width,
          height: fit.height,
        }),
        mediaBox = transformLayoutRect(m, box);
      if (!contains(mediaBox, image) || !contains(canvas, image))
        add({
          code: "source-cropping",
          passed: false,
          severity: "error",
          itemId: sourceItem.id,
          message:
            "Current source framing crops original pixels. Choose an explicit contained sourceViewport before claiming preserved source content.",
        });
      const regions = protectedInput.map((r) => ({
        kind: r.kind,
        frameSha256: r.frameSha256,
        rect: {
          x: image.x + (r.region.x / r.frame.width) * image.width,
          y: image.y + (r.region.y / r.frame.height) * image.height,
          width: (r.region.width / r.frame.width) * image.width,
          height: (r.region.height / r.frame.height) * image.height,
        },
      }));
      if (!projections.some((p) => p.itemId === sourceItem.id))
        projections.push({
          itemId: sourceItem.id,
          imageBounds: image,
          viewportBounds: mediaBox,
          protectedRegions: regions,
        });
      // Existing, unrelated paint is preserved, but cannot be omitted from a
      // claim that the declared source regions remain visible.
      for (const other of groups) {
        if (
          other.paintOrder <= g.paintOrder ||
          other.composite.opacity <= 0.15 ||
          owners.get(other.nodeId) === sourceItem.id ||
          !isCoveringPaint(other)
        )
          continue;
        for (const region of regions)
          if (intersects(other.transformedBounds, region.rect))
            add({
              code: "protected-source-paint",
              passed: false,
              severity: "error",
              itemId: sourceItem.id,
              frame,
              message: `Later painted node ${other.nodeId} may cover caller-declared ${region.kind}. Move only the intended overlay explicitly or choose another contained source viewport; unrelated content is preserved.`,
            });
      }
      for (const { item, placement: p } of targets) {
        if (!temporal(interval(item), window)) continue;
        for (const r of regions)
          if (intersects(p.region, r.rect))
            add({
              code: "protected-region-overlap",
              passed: false,
              severity: "error",
              itemId: item.id,
              message: `Chosen caption/callout region overlaps caller-declared ${r.kind} in source ${sourceItem.id} (frame ${r.frameSha256.slice(0, 12)}). Choose clear space or a contained-source gutter.`,
            });
      }
    }
    for (const target of targets) {
      const win = interval(target.item);
      if (frame < win.from || frame >= win.to) continue;
      const root = map.get(target.item.node.id);
      if (root && !contains(target.placement.region, root.transformedBounds))
        add({
          code: "target-geometry",
          passed: false,
          severity: "error",
          frame,
          itemId: target.item.id,
          message:
            "Existing style constraints prevent the chosen region; unsupported geometry is not silently discarded.",
        });
      const ink = groups.filter(
        (g) =>
          owners.get(g.nodeId) === target.item.id && g.content?.kind === "text",
      );
      for (const g of ink) {
        const t = g.content;
        if (t?.kind !== "text" || !t.value.trim()) continue;
        observed.add(target.item.id);
        const fitted =
          t.font.size *
          Math.min(
            Math.hypot(g.worldTransform.a, g.worldTransform.b),
            Math.hypot(g.worldTransform.c, g.worldTransform.d),
          );
        if (
          fitted < 16 - 0.01 ||
          !contains(canvas, g.transformedBounds) ||
          !contains(target.placement.region, g.transformedBounds) ||
          normalize(t.lines.map((l) => l.text).join("")) !==
            normalize(t.value) ||
          t.lines.length * t.lineHeight > g.contentBox.height + 1
        )
          add({
            code: "text-fit",
            passed: false,
            severity: "error",
            frame,
            itemId: target.item.id,
            message: `Text ${g.nodeId} is clipped, truncated, outside its chosen region or below 16px.`,
          });
        if (g.composite.opacity * (parseColor(t.fill)?.a ?? 1) <= 0.15)
          add({
            code: "text-visibility",
            passed: false,
            severity: "error",
            frame,
            itemId: target.item.id,
            message: `Text ${g.nodeId} is not visibly painted at this active sample.`,
          });
        for (const other of groups)
          if (
            other.paintOrder > g.paintOrder &&
            owners.get(other.nodeId) !== target.item.id &&
            other.composite.opacity > 0.15 &&
            isCoveringPaint(other) &&
            intersects(g.transformedBounds, other.transformedBounds)
          )
            add({
              code: "later-paint-overlap",
              passed: false,
              severity: "error",
              frame,
              itemId: target.item.id,
              message: `Later painted node ${other.nodeId} may occlude the caption/callout. Choose another region; unrelated content is preserved.`,
            });
      }
    }
  }
  for (let i = 0; i < targets.length; i++)
    for (let j = i + 1; j < targets.length; j++)
      if (
        temporal(interval(targets[i]!.item), interval(targets[j]!.item)) &&
        intersects(targets[i]!.placement.region, targets[j]!.placement.region)
      )
        add({
          code: "caption-callout-overlap",
          passed: false,
          severity: "error",
          itemId: targets[i]!.item.id,
          message: `Chosen region overlaps simultaneous target ${targets[j]!.item.id}.`,
        });
  for (const { item } of targets)
    if (!observed.has(item.id))
      add({
        code: "target-coverage",
        passed: false,
        severity: "error",
        itemId: item.id,
        message:
          "No active text was assessed for this target; no readability pass is claimed.",
      });
  const blocked = checks.some((c) => !c.passed && c.severity === "error");
  return {
    version: 1,
    kind: "prepared-speech-layout",
    status: blocked ? "blocked" : "prepared",
    snapshotHash: beforeHash,
    candidateHash: await hashVideoProjectDocument(candidate),
    commands: blocked ? [] : commands,
    checks: checks.slice(0, 32),
    omittedChecks: Math.max(0, checks.length - 32),
    source: {
      sourceId: inspection.source.sourceId,
      sourceRevision: source.revision,
      inspectionRequestId: inspection.requestId,
      receiptHash: inspection.receiptHash,
    },
    projections,
    coverage: {
      sourceWindows: windows.map((w) => ({
        itemId: w.itemId,
        startMs: w.startMs,
        endMs: w.endMs,
        inspected: !missingWindows.includes(w),
      })),
      sampledFrames: Math.min(192, frames.size),
      complete: false,
      layoutChecksComplete: !blocked,
      regionAuthority:
        "caller-declared regions on owned individual source frames",
      sourceVisualCoverage:
        "sampled source moments only; no automatic face/OCR detection or unsampled-motion guarantee",
      textMeasurement: "engine metrics; actual owned preview still required",
      audio: "not-assessed",
    },
    next: blocked
      ? "Correct the reported regions/geometry or inspect missing source moments. No layout commands are prepared."
      : "Append the prepared layout commands to the exact draft, review it and inspect actual candidate pixels before completion.",
  };
}
function containsTime(
  a: ReturnType<typeof interval>,
  b: ReturnType<typeof interval>,
) {
  return b.from >= a.from && b.to <= a.to;
}
function texts(node: SceneNodeInput): string[] {
  return [
    node.text ?? node.runs?.map((r) => r.text).join("") ?? "",
    ...(node.children ?? []).flatMap(texts),
  ];
}
