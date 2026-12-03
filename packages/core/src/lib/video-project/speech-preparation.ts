import { z } from "zod/v3";
import { completionHash } from "../../../../agent-kit/src/completion";
import {
  compileNativeAgentResult,
  type NativeAgentRequest,
} from "./agent-runtime";
import {
  executeVideoProjectCommands,
  type VideoProjectCommand,
} from "./commands";
import {
  canonicalSerialize,
  hashVideoProjectDocument,
  parseVideoProjectDocument,
  type VideoProjectDocument,
} from "./document";
import {
  captionPairSettingsSchema,
  normalizeCaptionLanguage,
  prepareCaptionPairSource,
  type CaptionPairSettings,
} from "./caption-pair";
import {
  assembleCaptionTranslationBatches,
  createCaptionBatchManifest,
  prepareCaptionTranslationBatch,
  type CaptionBatchManifest,
} from "./caption-batches";
import { completionSourceFamilies } from "./completion-source-families";
import {
  resolveSpeechAnchor,
  projectSourceRange,
  sourceWindow,
} from "./source-clock";
import { speechCutCommands, speechBindingCommand } from "./semantic";
import { nativeTranscriptScopedSourceItemIds } from "./agent-transcript-search";

const id = z
  .string()
  .min(1)
  .max(191)
  .refine(
    (value) => !["__proto__", "prototype", "constructor"].includes(value),
    "Reserved identity.",
  );
const words = z.array(id).min(1).max(500);
const cutSchema = z
  .object({
    sourceItemId: id,
    evidenceId: id,
    wordIds: words,
    mode: z.enum(["remove", "keep", "trim_before"]).default("remove"),
  })
  .strict();
const calloutSchema = z
  .object({
    id,
    itemId: id,
    sourceItemId: id,
    evidenceId: id,
    wordIds: words,
    holdMs: z.number().int().min(0).max(3000).optional(),
  })
  .strict();
export const speechPreparationInputSchema = z
  .object({
    cuts: z.array(cutSchema).max(16).default([]),
    callouts: z.array(calloutSchema).max(12).default([]),
  })
  .strict();
type SpeechInput = z.infer<typeof speechPreparationInputSchema>;
type SpeechCutCommand = z.infer<typeof cutSchema> & { type: "cutSpeech" };
type SpeechAnchorCommand = z.infer<typeof calloutSchema> & {
  type: "anchorSpeech";
};
type Item = VideoProjectDocument["items"][number];
type SpeechFragment = {
  rootSourceItemId: string;
  sourceItemId: string;
  evidenceId: string;
  sourceCoverage: { startMs: number; endMs: number };
  originalItemId: string;
  translatedItemId: string;
};
type ResolvedSpeechCallout = {
  command: SpeechAnchorCommand;
  from: number;
  duration: number;
  text: string;
};
function same(a: unknown, b: unknown) {
  return canonicalSerialize(a) === canonicalSerialize(b);
}
function sourceAndWords(
  document: VideoProjectDocument,
  input: { sourceItemId: string; evidenceId: string; wordIds: string[] },
) {
  const source = document.items.find((i) => i.id === input.sourceItemId),
    evidence = document.evidence[input.evidenceId];
  if (
    !source ||
    !["video", "audio"].includes(source.node.type) ||
    !evidence ||
    source.node.assetId !== evidence.sourceAssetId ||
    document.sources[evidence.sourceAssetId]?.revision !==
      evidence.sourceRevision
  )
    throw Error(
      "Choose a current speech clip and its own immutable transcript evidence.",
    );
  const binding = resolveSpeechAnchor(document, {
      id: "speech-preparation",
      itemId: source.id,
      ...input,
    }),
    window = sourceWindow(source, document.format.fps);
  if (
    binding.sourceStartMs < window.startMs - 1e-6 ||
    binding.sourceEndMs > window.endMs + 1e-6
  )
    throw Error(
      "Selected speech words must be fully inside the current source window; inspect the current fragment instead of reusing removed words.",
    );
  return { source, evidence, binding, window };
}
function allIds(document: VideoProjectDocument) {
  const result = new Set<string>();
  const visit = (node: Item["node"]) => {
    result.add(node.id);
    node.children?.forEach(visit);
  };
  for (const item of document.items) {
    result.add(item.id);
    visit(item.node);
  }
  return result;
}
export type SpeechPreparation = {
  version: 1;
  kind: "speech-preparation";
  snapshotHash: string;
  preparationHash: string;
  rootPairs: CaptionPairSettings[];
  manifests: CaptionBatchManifest[];
  commands: SpeechCutCommand[];
  fragments: SpeechFragment[];
  callouts: ResolvedSpeechCallout[];
  summary: string;
  input: SpeechInput;
};

/** Pure host projection. A persisted descriptor is never trusted as lineage: replay
 * this function against the original document and compare its hash on restart. */
export async function projectSpeechPreparation(
  rawDocument: VideoProjectDocument,
  rawSpeech: unknown,
  rawRootPairs: unknown,
  batchSize = 50,
) {
  const before = parseVideoProjectDocument(rawDocument),
    input = speechPreparationInputSchema.parse(rawSpeech),
    rootPairs = z.array(captionPairSettingsSchema).max(12).parse(rawRootPairs);
  const pairRoots = new Set(rootPairs.map((p) => p.sourceItemId));
  if (pairRoots.size !== rootPairs.length)
    throw Error("Declare one bilingual pair per original speech source.");
  if (rootPairs.some((p) => p.sourceRange))
    throw Error(
      "Speech preparation uses the current source windows. Apply explicit source-word cuts or trims before translating; do not combine a second caption sourceRange.",
    );
  const used = allIds(before),
    pairIds = rootPairs.flatMap((p) => [p.originalItemId, p.translatedItemId]);
  if (
    new Set(pairIds).size !== pairIds.length ||
    pairIds.some((v) => used.has(v))
  )
    throw Error(
      "New speech caption pairs require distinct unused item and node IDs. Inspect existing captions for a preserving follow-up.",
    );
  for (const p of rootPairs) {
    if (
      normalizeCaptionLanguage(p.originalLanguage) ===
      normalizeCaptionLanguage(p.translatedLanguage)
    )
      throw Error("A bilingual speech pair requires two distinct languages.");
    if (before.items.some((i) => i.caption?.sourceItemId === p.sourceItemId))
      throw Error(
        "This source already has captions. Inspect and patch its existing cues/layout; preparation must not replace manual captions or translations.",
      );
    prepareCaptionPairSource(before, p);
  }
  const planned = input.cuts.map((cut) => {
    const facts = sourceAndWords(before, cut);
    if (before.items.some((i) => i.caption?.sourceItemId === cut.sourceItemId))
      throw Error(
        "Cutting an already captioned source requires explicit cue reconciliation. Preserve its manual text and translations; this helper only cleans sources before caption preparation.",
      );
    const commands = speechCutCommands(before, cut, { outwardRemoval: true });
    if (
      commands.some((c) => c.type === "removeTimelineRange" && c.duration < 1)
    )
      throw Error(
        "The requested trim does not remove any current timeline frames.",
      );
    return { cut, commands };
  });
  for (const [index, row] of planned.entries())
    if (
      row.cut.mode !== "remove" &&
      planned.some(
        (other, j) =>
          j !== index && other.cut.sourceItemId === row.cut.sourceItemId,
      )
    )
      throw Error(
        "A keep/trim operation cannot be mixed with another cut on the same source. Prepare the exact trim first.",
      );
  const loweredCommands = planned
    .flatMap((p) => p.commands)
    .sort(
      (a, b) =>
        ("from" in b ? Number(b.from) : 0) - ("from" in a ? Number(a.from) : 0),
    );
  for (let i = 1; i < loweredCommands.length; i++) {
    const earlier = loweredCommands[i],
      later = loweredCommands[i - 1];
    if (
      earlier.type !== "removeTimelineRange" ||
      later.type !== "removeTimelineRange"
    )
      throw Error("Unsupported speech cut expansion.");
    if (earlier.from + earlier.duration > later.from)
      throw Error(
        "Speech cut ranges overlap. Select each genuine source range once.",
      );
  }
  const commands: SpeechCutCommand[] = planned
    .sort(
      (a, b) =>
        Math.max(...b.commands.map((c) => ("from" in c ? Number(c.from) : 0))) -
        Math.max(...a.commands.map((c) => ("from" in c ? Number(c.from) : 0))),
    )
    .map(({ cut }) => ({ type: "cutSpeech", ...cut }));
  let document = before;
  const actualLowered: VideoProjectCommand[] = [];
  for (const command of commands) {
    const next = speechCutCommands(document, command, { outwardRemoval: true });
    actualLowered.push(...next);
    document = executeVideoProjectCommands(document, next).document;
  }
  if (
    !same(
      document,
      executeVideoProjectCommands(before, loweredCommands).document,
    )
  )
    throw Error("Speech cut ordering changed its deterministic projection.");
  if (
    !same(before.evidence, document.evidence) ||
    !same(before.sources, document.sources)
  )
    throw Error("Speech preparation changed immutable source evidence.");
  const families = completionSourceFamilies(before, document, actualLowered),
    manifests: CaptionBatchManifest[] = [],
    fragments: SpeechFragment[] = [];
  // Keep retains its legacy command semantics. The new preparation contract
  // must reject an unsafe projection before dropping partial words from cues.
  for (const cut of input.cuts.filter((cut) => cut.mode === "keep")) {
    const windows = (families.bySource.get(cut.sourceItemId) ?? []).map(
      (item) => sourceWindow(item, document.format.fps),
    );
    const selected = new Set(cut.wordIds);
    const clipped = before.evidence[cut.evidenceId].words.find(
      (word) =>
        selected.has(word.id) &&
        !windows.some(
          (window) =>
            window.startMs <= word.startMs + 1e-6 &&
            window.endMs >= word.endMs - 1e-6,
        ),
    );
    if (clipped)
      throw new Error(
        `The requested keep range would clip selected word “${clipped.text}” at a frame boundary. Choose a supported source-word boundary; preparation cannot omit any part of a selected word.`,
      );
  }
  const occupied = allIds(document);
  pairIds.forEach((v) => occupied.add(v));
  for (const rootPair of rootPairs) {
    const root = before.items.find((i) => i.id === rootPair.sourceItemId)!;
    const coverage = sourceWindow(root, before.format.fps),
      evidence = before.evidence[rootPair.evidenceId];
    const children = families.bySource.get(rootPair.sourceItemId) ?? [];
    if (!children.length)
      throw Error("A declared speech source has no surviving fragments.");
    let assignedRoot = false;
    for (const child of children) {
      const window = sourceWindow(child, document.format.fps);
      const retained = evidence.words.filter(
        (w) =>
          w.endMs > window.startMs &&
          w.startMs < window.endMs &&
          Math.max(w.startMs, coverage.startMs) >= window.startMs - 1e-6 &&
          Math.min(w.endMs, coverage.endMs) <= window.endMs + 1e-6,
      );
      if (!retained.length) continue;
      const primary: boolean =
        child.id === root.id ||
        (!children.some((c) => c.id === root.id) && !assignedRoot);
      assignedRoot ||= primary;
      const suffix = (
        await completionHash({ root: root.id, fragment: child.id })
      ).slice(7, 23);
      const pair = {
        ...rootPair,
        sourceItemId: child.id,
        originalItemId: primary
          ? rootPair.originalItemId
          : rootPair.originalItemId.slice(0, 150) + ":fragment:" + suffix,
        translatedItemId: primary
          ? rootPair.translatedItemId
          : rootPair.translatedItemId.slice(0, 150) + ":fragment:" + suffix,
      };
      if (!primary) {
        for (const key of [pair.originalItemId, pair.translatedItemId]) {
          if (occupied.has(key))
            throw Error(
              "A generated fragment caption ID is already used; choose new root caption IDs.",
            );
          occupied.add(key);
        }
      }
      const sourceCoverage = {
        startMs: coverage.startMs,
        endMs: coverage.endMs,
      };
      manifests.push(
        await createCaptionBatchManifest(document, pair, batchSize, {
          sourceCoverage,
        }),
      );
      fragments.push({
        rootSourceItemId: root.id,
        sourceItemId: child.id,
        evidenceId: pair.evidenceId,
        sourceCoverage,
        originalItemId: pair.originalItemId,
        translatedItemId: pair.translatedItemId,
      });
    }
    if (!fragments.some((f) => f.rootSourceItemId === root.id))
      throw Error(
        "A declared speech source has no complete surviving timed words.",
      );
  }
  if (manifests.length > 12)
    throw Error(
      "Speech preparation exceeds 12 surviving caption fragments; narrow the requested edit.",
    );
  const callouts = input.callouts.map((callout) => {
    if (
      input.callouts.filter(
        (c) => c.id === callout.id || c.itemId === callout.itemId,
      ).length !== 1 ||
      document.bindings[callout.id]
    )
      throw Error(
        "Use distinct new callout binding and item identities; preserve existing callouts through a targeted follow-up.",
      );
    const original = sourceAndWords(before, callout),
      matches = (families.bySource.get(callout.sourceItemId) ?? []).filter(
        (source) => {
          const w = sourceWindow(source, document.format.fps);
          return (
            original.binding.sourceStartMs >= w.startMs - 1e-6 &&
            original.binding.sourceEndMs <= w.endMs + 1e-6
          );
        },
      );
    if (matches.length !== 1)
      throw Error(
        "A callout must retain its whole genuine phrase in exactly one surviving speech fragment.",
      );
    const source = matches[0],
      range = projectSourceRange(
        source,
        document.format.fps,
        original.binding.sourceStartMs,
        original.binding.sourceEndMs,
      )!;
    const duration = Math.min(
      (source.node.from ?? 0) + source.node.duration! - range.from,
      Math.max(
        range.duration,
        Math.ceil(((callout.holdMs ?? 0) * document.format.fps) / 1000),
      ),
    );
    if (
      callout.holdMs &&
      (duration * 1000) / document.format.fps + 1e-6 < callout.holdMs
    )
      throw Error(
        "The requested callout reading hold exceeds its surviving source fragment. Choose another placement or a supported hold explicitly.",
      );
    return {
      command: {
        type: "anchorSpeech" as const,
        ...callout,
        sourceItemId: source.id,
      },
      from: range.from,
      duration,
      text: callout.wordIds
        .map((id) => original.evidence.words.find((w) => w.id === id)!.text)
        .join(" "),
    };
  });
  const body = {
    version: 1 as const,
    kind: "speech-preparation" as const,
    snapshotHash: await hashVideoProjectDocument(before),
    rootPairs,
    manifests,
    commands,
    fragments,
    callouts,
    summary:
      "Source-word cleanup followed by exact post-cut caption fragments; translate only these manifests.",
    input,
  };
  const preparation: SpeechPreparation = {
    ...body,
    preparationHash: await completionHash(body),
  };
  return {
    preparation,
    document,
    fragments,
    callouts,
    loweredCommands: actualLowered,
  };
}

/** Native-only closure for existing staged ports. Each operation verifies it
 * belongs to this recomputed preparation; the projected document stays private. */
export function speechPreparationCaptionContext(
  projected: Awaited<ReturnType<typeof projectSpeechPreparation>>,
  options: { speechContext?: "retained-neighbors-v1" } = {},
) {
  const checked = (raw: unknown) => {
    const manifest = projected.preparation.manifests.find((m) => same(m, raw));
    if (!manifest)
      throw Error(
        "Caption manifest is not part of the current post-cut speech preparation.",
      );
    return manifest;
  };
  const contextFor = (raw: unknown, batchId: string) => {
    if (options.speechContext !== "retained-neighbors-v1") return undefined;
    const manifest = checked(raw),
      batch = manifest.batches.find((row) => row.id === batchId);
    if (!batch)
      throw Error("Choose a batch from this exact post-cut manifest.");
    const fragment = projected.preparation.fragments.find(
      (row) =>
        row.sourceItemId === manifest.settings.sourceItemId &&
        row.evidenceId === manifest.settings.evidenceId &&
        row.originalItemId === manifest.settings.originalItemId &&
        row.translatedItemId === manifest.settings.translatedItemId,
    );
    if (!fragment)
      throw Error(
        "Retained context requires the current host-proven speech fragment.",
      );
    const family = new Set(
      projected.preparation.fragments
        .filter(
          (row) =>
            row.rootSourceItemId === fragment.rootSourceItemId &&
            row.evidenceId === fragment.evidenceId,
        )
        .map((row) => row.sourceItemId),
    );
    const sequence: Array<{
      sourceItemId: string;
      cueIndex: number;
      text: string;
      manifestHash: string;
    }> = [];
    for (const neighborManifest of projected.preparation.manifests.filter(
      (row) =>
        family.has(row.settings.sourceItemId) &&
        row.settings.evidenceId === fragment.evidenceId,
    )) {
      const source = prepareCaptionPairSource(
        projected.document,
        neighborManifest.settings,
        neighborManifest.sourceCoverage
          ? { sourceCoverage: neighborManifest.sourceCoverage }
          : {},
      );
      source.cues.forEach((cue, cueIndex) =>
        sequence.push({
          sourceItemId: neighborManifest.settings.sourceItemId,
          cueIndex,
          text: cue.text,
          manifestHash: neighborManifest.manifestHash,
        }),
      );
    }
    const start = sequence.findIndex(
      (row) =>
        row.manifestHash === manifest.manifestHash &&
        row.cueIndex === batch.offset,
    );
    if (
      start < 0 ||
      sequence
        .slice(start, start + batch.count)
        .some((row) => row.manifestHash !== manifest.manifestHash)
    )
      throw Error(
        "Active speech batch does not match the retained host cue sequence.",
      );
    const end = start + batch.count,
      availableBefore = start,
      availableAfter = sequence.length - end;
    const before = sequence.slice(Math.max(0, start - 2), start),
      after = sequence.slice(end, end + 2);
    type Neighbor = {
      sourceItemId: string;
      cueIndex: number;
      distance: number;
      text: string;
    };
    const beforeRows: Neighbor[] = [],
      afterRows: Neighbor[] = [];
    const make = (left: Neighbor[], right: Neighbor[]) => ({
      version: 1 as const,
      kind: "retained-neighbors" as const,
      instruction:
        "Original-language context only, not translation targets. Use these retained neighbors to understand the sentence; translate only the active batch's cue IDs and wording. Never add neighbor text to the saved translations.",
      preparationHash: projected.preparation.preparationHash,
      rootSourceItemId: fragment.rootSourceItemId,
      evidenceId: fragment.evidenceId,
      language: manifest.settings.originalLanguage,
      before: left,
      after: right,
      coverage: {
        scope: "nearest-retained-neighbors-only" as const,
        maxNeighborsPerSide: 2,
        maxBytes: 4096,
        availableBefore,
        availableAfter,
        returnedBefore: left.length,
        returnedAfter: right.length,
        omittedByWindow:
          availableBefore + availableAfter - before.length - after.length,
        omittedByBytes:
          before.length + after.length - left.length - right.length,
        omittedBeforeByBytes: before.length - left.length,
        omittedAfterByBytes: after.length - right.length,
        truncated:
          availableBefore + availableAfter > left.length + right.length,
      },
    });
    // Prefer the nearest cue on each side; include whole cues or explicitly omit
    // them. No UTF-8/text truncation and no active cue IDs in context-only rows.
    for (let distance = 0; distance < 2; distance++)
      for (const side of ["before", "after"] as const) {
        const row =
          side === "before"
            ? before[before.length - 1 - distance]
            : after[distance];
        if (!row) continue;
        const neighbor = {
          sourceItemId: row.sourceItemId,
          cueIndex: row.cueIndex,
          distance: distance + 1,
          text: row.text,
        };
        const left = side === "before" ? [neighbor, ...beforeRows] : beforeRows;
        const right = side === "after" ? [...afterRows, neighbor] : afterRows;
        if (
          new TextEncoder().encode(JSON.stringify(make(left, right)))
            .byteLength <= 4096
        ) {
          if (side === "before") beforeRows.unshift(neighbor);
          else afterRows.push(neighbor);
        }
      }
    const context = make(beforeRows, afterRows);
    if (new TextEncoder().encode(JSON.stringify(context)).byteLength > 4096)
      throw Error(
        "Retained speech context metadata exceeds its bounded payload.",
      );
    return context;
  };
  return {
    document: projected.document,
    manifests: projected.preparation.manifests,
    sourceContext: contextFor,
    prepareBatch: (raw: unknown, batchId: string, translations: unknown) =>
      prepareCaptionTranslationBatch(
        projected.document,
        checked(raw),
        batchId,
        translations,
      ),
    assembleBatches: (raw: unknown, batches: unknown[]) =>
      assembleCaptionTranslationBatches(
        projected.document,
        checked(raw),
        batches,
      ),
    readBatch(raw: unknown, batchId: string) {
      const manifest = checked(raw),
        batch = manifest.batches.find((b) => b.id === batchId);
      if (!batch)
        throw Error("Choose a batch from this exact post-cut manifest.");
      const source = prepareCaptionPairSource(
        projected.document,
        manifest.settings,
        manifest.sourceCoverage
          ? { sourceCoverage: manifest.sourceCoverage }
          : {},
      );
      return {
        snapshotHash: manifest.snapshotHash,
        manifestHash: manifest.manifestHash,
        sourceHash: manifest.sourceHash,
        sourceItemId: manifest.settings.sourceItemId,
        evidenceId: manifest.settings.evidenceId,
        cues: source.cues
          .slice(batch.offset, batch.offset + batch.count)
          .map(({ id, text, startMs, endMs }) => ({
            cueId: id,
            text,
            startMs,
            endMs,
          })),
        coverage: {
          complete: batch.offset === 0 && batch.count === manifest.totalCues,
          batchComplete: true,
          offset: batch.offset,
          returned: batch.count,
          total: manifest.totalCues,
          nextOffset:
            batch.offset + batch.count < manifest.totalCues
              ? batch.offset + batch.count
              : null,
        },
        ...(options.speechContext === "retained-neighbors-v1"
          ? { sourceContext: contextFor(manifest, batchId) }
          : {}),
      };
    },
  };
}

async function currentSpeechDocument(
  request: NativeAgentRequest,
  edit?: unknown,
) {
  if (request.authoring?.speechAuthoring !== "source-plan-v1")
    throw Error(
      "Source-plan speech authoring is not enabled on this saved request.",
    );
  const base = parseVideoProjectDocument(request.document);
  if ((await hashVideoProjectDocument(base)) !== request.baseHash)
    throw Error("Speech source snapshot hash mismatch.");
  const roots = new Set(
    nativeTranscriptScopedSourceItemIds({ ...request, document: base }) ??
      base.items
        .filter((i) => ["video", "audio"].includes(i.node.type))
        .map((i) => i.id),
  );
  if (edit === undefined) return { document: base, readableSources: roots };
  const compiled = await compileNativeAgentResult(request, edit);
  if (!compiled.proposal)
    throw Error("Speech draft inspection requires a valid editing proposal.");
  const document = executeVideoProjectCommands(
    base,
    compiled.proposal.commands,
  ).document;
  const families = completionSourceFamilies(
      base,
      document,
      compiled.proposal.commands,
    ),
    readableSources = new Set<string>();
  for (const [root, fragments] of families.bySource)
    if (roots.has(root))
      for (const fragment of fragments) readableSources.add(fragment.id);
  return { document, readableSources };
}
export async function prepareNativeSpeechEdit(
  request: NativeAgentRequest,
  raw: unknown,
  edit?: unknown,
) {
  const input = z
    .object({
      speech: speechPreparationInputSchema,
      captionPairs: z.array(captionPairSettingsSchema).max(12),
      batchSize: z.number().int().min(1).max(500).optional(),
    })
    .strict()
    .parse(raw);
  const current = await currentSpeechDocument(request, edit);
  if (
    [
      ...input.captionPairs,
      ...input.speech.cuts,
      ...input.speech.callouts,
    ].some((value) => !current.readableSources.has(value.sourceItemId))
  )
    throw Error("This speech source is outside the authorized read scope.");
  const projected = await projectSpeechPreparation(
    current.document,
    input.speech,
    input.captionPairs,
    input.batchSize,
  );
  if (projected.preparation.commands.length) {
    const preceding =
      edit === undefined ? [] : (edit as { commands?: unknown[] }).commands;
    if (!preceding)
      throw Error(
        "Speech preparation requires the resolved owned edit object.",
      );
    const compiled = await compileNativeAgentResult(request, {
      outcome: "proposal",
      summary: projected.preparation.summary,
      commands: [...preceding, ...projected.preparation.commands],
    });
    if (
      !compiled.proposal ||
      !same(
        executeVideoProjectCommands(
          parseVideoProjectDocument(request.document),
          compiled.proposal.commands,
        ).document,
        projected.document,
      )
    )
      throw Error(
        "Speech preparation differs from native compilation of its exact source-word prefix.",
      );
  }
  return projected;
}
export async function inspectNativeSpeech(
  request: NativeAgentRequest,
  raw: unknown,
  edit?: unknown,
) {
  const input = z
      .object({
        sourceItemIds: z.array(id).max(12).optional(),
        captionItemIds: z.array(id).max(32).optional(),
        offset: z.number().int().min(0).default(0),
        limit: z.number().int().min(1).max(100).default(50),
      })
      .strict()
      .parse(raw),
    current = await currentSpeechDocument(request, edit),
    document = current.document;
  if (
    input.sourceItemIds?.some((id) => !current.readableSources.has(id)) ||
    input.captionItemIds?.some((id) => {
      const item = document.items.find((i) => i.id === id);
      return (
        !item?.caption?.sourceItemId ||
        !current.readableSources.has(item.caption.sourceItemId)
      );
    })
  )
    throw Error(
      "This speech or caption item is outside the authorized read scope.",
    );
  const captions = document.items.filter(
    (i) =>
      i.caption &&
      current.readableSources.has(i.caption.sourceItemId ?? "") &&
      (!input.sourceItemIds ||
        input.sourceItemIds.includes(i.caption.sourceItemId ?? "")) &&
      (!input.captionItemIds || input.captionItemIds.includes(i.id)),
  );
  if (
    input.sourceItemIds?.some(
      (id) =>
        !document.items.some(
          (i) => i.id === id && ["video", "audio"].includes(i.node.type),
        ),
    ) ||
    input.captionItemIds?.some(
      (id) => !document.items.some((i) => i.id === id && i.caption),
    )
  )
    throw Error(
      "Select existing speech or caption item IDs from the current draft.",
    );
  const rows = captions.flatMap((item) =>
    item.caption!.cues.map((cue) => ({
      itemId: item.id,
      sourceItemId: item.caption!.sourceItemId,
      pairedItemId: item.caption!.pairedItemId,
      role: item.caption!.role,
      language: item.caption!.language,
      cueId: cue.id,
      text: cue.text,
      startMs: cue.startMs,
      endMs: cue.endMs,
    })),
  );
  const page = rows.slice(input.offset, input.offset + input.limit),
    pageIds = new Set(page.map((c) => c.itemId));
  const bindings = Object.values(document.bindings).filter(
    (b) =>
      current.readableSources.has(b.sourceItemId) &&
      (!input.sourceItemIds || input.sourceItemIds.includes(b.sourceItemId)),
  );
  const sources = document.items.filter(
    (i) =>
      ["video", "audio"].includes(i.node.type) &&
      current.readableSources.has(i.id) &&
      (!input.sourceItemIds || input.sourceItemIds.includes(i.id)),
  );
  const result = {
    snapshotHash: request.baseHash,
    candidateHash: await hashVideoProjectDocument(document),
    sources: sources.slice(0, 12).map((i) => ({
      itemId: i.id,
      assetId: i.node.assetId,
      sourceRevision: document.sources[i.node.assetId!]?.revision,
      window: sourceWindow(i, document.format.fps),
      evidenceIds: Object.values(document.evidence)
        .filter(
          (e) =>
            e.sourceAssetId === i.node.assetId &&
            e.sourceRevision === document.sources[i.node.assetId!]?.revision,
        )
        .map((e) => e.id),
    })),
    captions: captions
      .filter((i) => pageIds.has(i.id))
      .map((i) => ({
        itemId: i.id,
        sourceItemId: i.caption!.sourceItemId,
        pairedItemId: i.caption!.pairedItemId,
        style: i.node.style,
        from: i.node.from,
        duration: i.node.duration,
        cueCount: i.caption!.cues.length,
      })),
    cues: page,
    bindings: bindings.slice(0, 32),
    callouts: bindings.slice(0, 32).flatMap((binding) => {
      if (!binding.evidenceId || !binding.wordIds?.length) return [];
      const item = document.items.find((i) => i.id === binding.itemId);
      if (!item) return [];
      const textNode =
        item.node.type === "text"
          ? item.node
          : item.node.type === "div" &&
              item.node.children?.length === 1 &&
              item.node.children[0].type === "text"
            ? item.node.children[0]
            : undefined;
      return [
        {
          bindingId: binding.id,
          itemId: item.id,
          sourceItemId: binding.sourceItemId,
          nodeId: textNode?.id,
          text: textNode?.text,
          style: textNode?.style,
          from: item.node.from,
          duration: item.node.duration,
          containerStyle:
            textNode?.id !== item.node.id ? item.node.style : undefined,
          structure: textNode ? "text-callout" : "custom",
        },
      ];
    }),
    coverage: {
      total: rows.length,
      offset: input.offset,
      returned: page.length,
      complete:
        input.offset === 0 &&
        rows.length <= input.limit &&
        sources.length <= 12 &&
        bindings.length <= 32,
      omittedSources: Math.max(0, sources.length - 12),
      omittedBindings: Math.max(0, bindings.length - 32),
      nextOffset:
        input.offset + input.limit < rows.length
          ? input.offset + input.limit
          : null,
    },
  };
  if (new TextEncoder().encode(JSON.stringify(result)).byteLength > 32000)
    throw Error(
      "Speech inspection exceeds 32 KiB; select exact source/caption IDs and a smaller cue limit.",
    );
  return result;
}
export async function prepareNativeSpeechUpdate(
  request: NativeAgentRequest,
  raw: unknown,
  edit?: unknown,
) {
  const input = z
      .object({
        captionEdits: z
          .array(
            z
              .object({
                itemId: id,
                cueId: id,
                text: z.string().min(1).max(1000),
              })
              .strict(),
          )
          .max(100)
          .default([]),
        calloutHolds: z
          .array(
            z
              .object({
                bindingId: id,
                holdMs: z.number().int().min(0).max(3000),
              })
              .strict(),
          )
          .max(12)
          .default([]),
        styleEdits: z
          .array(
            z
              .object({
                itemId: id,
                color: z
                  .string()
                  .regex(/^#[a-f0-9]{6}$/i)
                  .optional(),
                fontSize: z.number().finite().min(16).max(96).optional(),
                fontWeight: z
                  .union([
                    z.enum(["normal", "bold"]),
                    z.number().int().min(100).max(900).multipleOf(100),
                  ])
                  .optional(),
              })
              .strict()
              .refine(
                (value) =>
                  value.color !== undefined ||
                  value.fontSize !== undefined ||
                  value.fontWeight !== undefined,
                "Request a caption or callout color, font size or weight.",
              ),
          )
          .max(32)
          .default([]),
      })
      .strict()
      .parse(raw),
    current = await currentSpeechDocument(request, edit),
    document = current.document,
    commands: Array<VideoProjectCommand | SpeechAnchorCommand> = [];
  const seen = new Set<string>();
  for (const change of input.captionEdits) {
    const key = change.itemId + "\0" + change.cueId;
    if (seen.has(key)) throw Error("Patch each caption cue once.");
    seen.add(key);
    const item = document.items.find((i) => i.id === change.itemId),
      index = item?.caption?.cues.findIndex((c) => c.id === change.cueId) ?? -1;
    if (!item?.caption || index < 0)
      throw Error(
        "Choose an existing caption item and exact cue ID from inspect_speech.",
      );
    if (!current.readableSources.has(item.caption.sourceItemId ?? ""))
      throw Error("This caption is outside the authorized speech scope.");
    if (item.caption.cues[index].text === change.text) continue;
    commands.push({
      type: "set",
      target: { kind: "cue", itemId: item.id, cueId: change.cueId },
      path: ["text"],
      value: change.text,
    });
  }
  for (const change of input.calloutHolds) {
    const binding = document.bindings[change.bindingId];
    if (!binding || !binding.evidenceId || !binding.wordIds?.length)
      throw Error(
        "Choose an existing genuine speech binding with immutable word evidence.",
      );
    if (!current.readableSources.has(binding.sourceItemId))
      throw Error("This callout is outside the authorized speech scope.");
    if (seen.has("binding:" + change.bindingId))
      throw Error("Patch each callout hold once.");
    seen.add("binding:" + change.bindingId);
    sourceAndWords(document, {
      sourceItemId: binding.sourceItemId,
      evidenceId: binding.evidenceId,
      wordIds: binding.wordIds,
    });
    const source = document.items.find((i) => i.id === binding.sourceItemId)!,
      range = projectSourceRange(
        source,
        document.format.fps,
        binding.sourceStartMs,
        binding.sourceEndMs,
      )!;
    if (
      change.holdMs >
      (((source.node.from ?? 0) + source.node.duration! - range.from) * 1000) /
        document.format.fps
    )
      throw Error(
        "The callout hold cannot extend beyond its genuine source fragment.",
      );
    if (binding.holdMs !== change.holdMs)
      commands.push({
        type: "anchorSpeech",
        id: binding.id,
        itemId: binding.itemId,
        sourceItemId: binding.sourceItemId,
        evidenceId: binding.evidenceId,
        wordIds: binding.wordIds,
        holdMs: change.holdMs,
      });
  }
  for (const change of input.styleEdits) {
    if (seen.has("style:" + change.itemId))
      throw Error("Patch each speech item's style once.");
    seen.add("style:" + change.itemId);
    const item = document.items.find((i) => i.id === change.itemId);
    if (!item)
      throw Error(
        "Choose an existing caption or source-bound text callout item from inspect_speech.",
      );
    let node = item.node;
    if (item.caption) {
      if (!current.readableSources.has(item.caption.sourceItemId ?? ""))
        throw Error("This caption is outside the authorized speech scope.");
    } else {
      const binding = Object.values(document.bindings).find(
        (b) =>
          b.itemId === item.id &&
          b.evidenceId &&
          b.wordIds?.length &&
          b.status === "active",
      );
      if (
        !binding?.evidenceId ||
        !binding.wordIds ||
        !current.readableSources.has(binding.sourceItemId)
      )
        throw Error(
          "Style changes require an existing genuine source-bound text callout or caption.",
        );
      sourceAndWords(document, {
        sourceItemId: binding.sourceItemId,
        evidenceId: binding.evidenceId,
        wordIds: binding.wordIds,
      });
      if (node.type !== "text") {
        if (
          node.type !== "div" ||
          node.children?.length !== 1 ||
          node.children[0].type !== "text" ||
          node.children[0].children?.length
        )
          throw Error(
            "This callout has custom nested content; inspect it and request a targeted native style patch instead of replacing it.",
          );
        node = node.children[0];
      }
    }
    for (const field of ["color", "fontSize", "fontWeight"] as const) {
      const value = change[field];
      if (value === undefined || same(node.style?.[field], value)) continue;
      if (
        node.animations?.some(
          (animation) =>
            animation.kind === "keyframes" && animation.property === field,
        )
      )
        throw Error(
          "This speech style is animated. Inspect its existing animation before changing the requested appearance.",
        );
      commands.push({
        type: "set",
        target: { kind: "node", itemId: item.id, nodeId: node.id },
        path: ["style", field],
        value,
      });
    }
  }
  if (!commands.length)
    throw Error("No requested speech display change remains.");
  const after = executeVideoProjectCommands(
    document,
    commands.map((command) =>
      command.type === "anchorSpeech"
        ? speechBindingCommand(document, command)
        : command,
    ),
  ).document;
  if (
    !same(after.evidence, document.evidence) ||
    !same(after.sources, document.sources)
  )
    throw Error("Speech update changed immutable evidence.");
  const preceding =
    edit === undefined ? [] : (edit as { commands?: unknown[] }).commands;
  if (!preceding)
    throw Error("Speech updates require the resolved owned edit object.");
  const checked = await compileNativeAgentResult(request, {
    outcome: "proposal",
    summary: "Apply only requested speech display changes",
    commands: [...preceding, ...commands],
  });
  if (
    !checked.proposal ||
    !same(
      executeVideoProjectCommands(
        parseVideoProjectDocument(request.document),
        checked.proposal.commands,
      ).document,
      after,
    )
  )
    throw Error(
      "Speech display update differs from its exact native compilation.",
    );
  return {
    snapshotHash: request.baseHash,
    candidateHash: await hashVideoProjectDocument(document),
    commands,
    coverage: { complete: true },
    next: "Append only these requested patches to the owned draft, review it and inspect the resulting preview. Existing caption text, timings and styles outside the requested fields remain unchanged.",
  };
}
