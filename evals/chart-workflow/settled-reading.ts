import {
  compileDisplayList,
  evaluateScene,
  layoutScene,
  type DisplayGroup,
} from "@dojo-video-engine/core";
import { parseColorValue } from "@dojo-video-engine/schema/values";
import { compileVideoProjectDocument } from "../../packages/core/src/lib/video-project/compilation";

const LIMITS = { frames: 240, groupsPerFrame: 4096 } as const;
const OMIT = new Set([
  "engineId",
  "nodeId",
  "paintOrder",
  "measurement",
  "reason",
]);
function paintColor(value: string): unknown {
  const color = parseColorValue(value);
  return color?.kind === "rgba"
    ? [color.red, color.green, color.blue, color.alpha]
    : color?.kind === "named"
      ? color.name
      : value;
}
function normalized(value: unknown, key = ""): unknown {
  if (typeof value === "number")
    return Number.isFinite(value) ? Math.round(value * 1e6) / 1e6 : value;
  if (
    typeof value === "string" &&
    ["fill", "color", "backgroundColor"].includes(key)
  )
    return normalized(paintColor(value));
  if (Array.isArray(value)) return value.map((child) => normalized(child));
  if (value && typeof value === "object") {
    const row = value as Record<string, unknown>;
    if (row.kind === "color" && typeof row.source === "string")
      return { kind: "color", value: normalized(paintColor(row.source)) };
    return Object.fromEntries(
      Object.entries(row)
        .filter(([name]) => !OMIT.has(name))
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([name, child]) => [name, normalized(child, name)]),
    );
  }
  return value;
}
function frameState(
  groups: DisplayGroup[],
  unsupported: Set<string>,
  opacity = 1,
): unknown[] {
  const result: unknown[] = [];
  for (const group of groups) {
    const effectiveOpacity = opacity * group.composite.opacity;
    if (effectiveOpacity <= 1e-6) continue;
    const content = group.content;
    if (
      content?.kind === "effect" ||
      content?.kind === "extension" ||
      (content?.kind === "media" && content.resource.kind !== "image")
    )
      unsupported.add(content.kind);
    const children = frameState(group.children, unsupported, effectiveOpacity);
    if (!group.background && !content && !group.border && !children.length)
      continue;
    result.push(
      normalized({
        worldTransform: group.worldTransform,
        composite: group.composite,
        clip: group.clip,
        overflowClip: group.overflowClip,
        mask: group.mask,
        background: group.background,
        content,
        border: group.border,
        children,
      }),
    );
  }
  return result;
}
/** Supplemental temporal gate: every frame in the final reading interval must
 * retain the complete final evaluated drawing, including line trims/clips and
 * text/paint. No helper roles, macro parameters, or bar-only settle clocks are used.
 * This is a bounded display-state audit, not pixel equality or audiovisual QA. */
export function auditSettledChartReading(
  document: any,
  minimumSeconds = 2,
): { id: string; passed: boolean; detail: Record<string, unknown> } {
  const id = "complete-chart-settled-reading-hold";
  const frames = document.format?.durationInFrames,
    fps = document.format?.fps,
    required = Math.ceil(minimumSeconds * fps);
  if (
    !Number.isSafeInteger(frames) ||
    frames < 1 ||
    !Number.isFinite(fps) ||
    fps <= 0 ||
    !Number.isFinite(minimumSeconds) ||
    minimumSeconds <= 0 ||
    !Number.isSafeInteger(required) ||
    required < 1 ||
    required > LIMITS.frames ||
    frames < required
  )
    return {
      id,
      passed: false,
      detail: {
        version: "chart-settled-display-v1",
        coverage: "insufficient-or-out-of-bounds",
        requiredFrames: required,
        availableFrames: frames,
        limits: LIMITS,
      },
    };
  const scene = compileVideoProjectDocument(
    document,
    Object.fromEntries(
      Object.keys(document.assets ?? {}).map((id) => [
        id,
        "https://owned.invalid/" + encodeURIComponent(id),
      ]),
    ),
  ).scene;
  const start = frames - required,
    unsupported = new Set<string>();
  let checked = 0;
  const changed: number[] = [];
  const snapshot = (frame: number) => {
    const display = compileDisplayList(
      layoutScene(evaluateScene(scene, frame)),
    );
    if (display.stats.nodes > LIMITS.groupsPerFrame)
      throw Error("Display group bound exceeded.");
    return JSON.stringify(frameState(display.groups, unsupported));
  };
  try {
    const final = snapshot(frames - 1);
    for (let frame = start; frame < frames; frame++) {
      checked++;
      if (snapshot(frame) !== final) changed.push(frame);
    }
    return {
      id,
      passed: !changed.length && !unsupported.size,
      detail: {
        version: "chart-settled-display-v1",
        minimumSeconds,
        requiredFrames: required,
        fromFrame: start,
        toFrame: frames - 1,
        checkedFrames: checked,
        changedFrameCount: changed.length,
        changedFrames: changed.slice(0, 24),
        omittedChangedFrames: Math.max(0, changed.length - 24),
        unsupportedDrawingKinds: [...unsupported],
        coverage:
          "Every integer frame of the final reading interval; evaluated geometry, clips, compositing, paint and text. Includes native CSS and SVG path drawing. Conservative display-state stability, not pixel equivalence; external dynamic media/effects remain unsupported.",
      },
    };
  } catch (error) {
    return {
      id,
      passed: false,
      detail: {
        version: "chart-settled-display-v1",
        coverage: "incomplete",
        checkedFrames: checked,
        requiredFrames: required,
        error: String(error instanceof Error ? error.message : error).slice(
          0,
          500,
        ),
        limits: LIMITS,
      },
    };
  }
}
