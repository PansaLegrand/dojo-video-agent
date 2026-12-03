import { normalizeAsrResult } from "@/lib/video-agent/transcript-normalizer";
import { editorCaptionPresets } from "@/lib/editor/caption-presets";
import { getEditorFontAssets } from "@/lib/editor/fonts";
import {
  canonicalSerialize,
  type VideoProjectDocument,
  type VideoTranscriptEvidence,
} from "./document";
import {
  projectSourceRange,
  resolveSpeechAnchor,
  sourceWindow,
} from "./source-clock";
import type { VideoProjectCommand } from "./commands";
import { normalizeCompletionNumber } from "./completion-number";

export function requiresTranscript(instruction: string) {
  return /\b(captions?|subtitles?|transcri\w*|spoken|speech|says?|said|speaks?|fillers?|silences?|translate|translation)\b|字幕|口播|说到|说出|说的|台词|转录|翻译|停顿|口癖|静音片段/i.test(
    instruction,
  );
}
export function needsSourceTranscript(
  document: VideoProjectDocument,
  instruction: string,
  selectedItemIds: string[],
) {
  if (!requiresTranscript(instruction)) return false;
  const targets = document.items.filter(
    (item) =>
      item.caption &&
      (!selectedItemIds.length || selectedItemIds.includes(item.id)),
  );
  // Existing editable caption text/timing is sufficient for styling or translating those captions.
  return (
    !targets.length ||
    /\b(spoken|speech|says?|said|fillers?|silences?|transcri\w*|regenerate)\b|说到|说出|口癖|停顿|重新识别|转录/i.test(
      instruction,
    )
  );
}
export function semanticSourceItems(
  document: VideoProjectDocument,
  selectedItemIds: string[],
) {
  const selected = new Set(selectedItemIds);
  for (const item of document.items.filter((item) => selected.has(item.id))) {
    if (item.caption?.sourceItemId) selected.add(item.caption.sourceItemId);
    if (item.visualizerSourceItemId) selected.add(item.visualizerSourceItemId);
    for (const binding of Object.values(document.bindings).filter(
      (binding) => binding.itemId === item.id,
    ))
      selected.add(binding.sourceItemId);
  }
  return document.items.filter(
    (item) =>
      ["video", "audio"].includes(item.node.type) &&
      (!selected.size || selected.has(item.id)),
  );
}
export async function semanticDigest(value: unknown) {
  const bytes = new TextEncoder().encode(canonicalSerialize(value));
  return `sha256:${[...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map((n) => n.toString(16).padStart(2, "0")).join("")}`;
}

/** Evidence carries immutable source timing. No model-generated timing enters this path. */
export async function transcriptEvidenceFromAsr(
  document: VideoProjectDocument,
  assetId: string,
  raw: unknown,
  asrTaskId?: string,
): Promise<VideoTranscriptEvidence> {
  const source = document.sources[assetId];
  if (!source) throw new Error("This media source has no immutable revision.");
  const transcript = normalizeAsrResult(assetId, raw, {
    requireSpeechTiming: true,
  });
  if (!transcript?.words.length)
    throw new Error(
      "No timestamped speech was found. Speech edits need real word timestamps.",
    );
  const hash = await semanticDigest(raw);
  const identityHash = await semanticDigest({
    sourceRevision: source.revision,
    assetId,
    transcriptHash: hash,
    asrTaskId: asrTaskId ?? null,
  });
  let cursor = 0;
  const words = transcript.words
    .map((word, index) => {
      const at = transcript.text
        .toLocaleLowerCase()
        .indexOf(word.text.toLocaleLowerCase(), cursor);
      const text =
        at < 0 ? word.text : transcript.text.slice(at, at + word.text.length);
      if (at >= 0) cursor = at + word.text.length;
      return {
        id: `w:${hash.slice(7, 23)}:${index}`,
        text,
        startMs: word.startMs,
        endMs: word.endMs,
      };
    })
    .filter((word) => word.endMs > word.startMs);
  const timingOmissions = transcript.words.flatMap((word, tokenIndex) =>
    word.endMs > word.startMs
      ? []
      : [
          {
            tokenIndex,
            text: word.text,
            startMs: word.startMs,
            endMs: word.endMs,
            reason: "nonpositive-duration" as const,
          },
        ],
  );
  if (!words.length)
    throw new Error(
      "No positive-duration source words were provided. The ASR receipt is retained for review.",
    );

  return {
    id: `transcript:${identityHash.slice(7, 39)}`,
    sourceAssetId: assetId,
    sourceRevision: source.revision,
    transcriptHash: hash,
    language: transcript.language ?? undefined,
    text: transcript.text,
    words,
    ...(timingOmissions.length ? { timingOmissions } : {}),
    ...(asrTaskId ? { asrTaskId } : {}),
  };
}

function wordsText(
  evidence: VideoTranscriptEvidence,
  words: VideoTranscriptEvidence["words"],
) {
  const first = evidence.words.findIndex((word) => word.id === words[0]?.id);
  let cursor = 0,
    start = -1,
    end = -1;
  for (let index = 0; index < first + words.length; index++) {
    const word = evidence.words[index]!;
    const at = evidence.text.indexOf(word.text, cursor);
    if (at < 0) return words.map((word) => word.text).join(" ");
    if (index === first) start = at;
    cursor = at + word.text.length;
    if (index === first + words.length - 1) end = cursor;
  }
  return start >= 0 && end > start
    ? evidence.text.slice(start, end)
    : words.map((word) => word.text).join(" ");
}

export function captionSourceCommands(
  document: VideoProjectDocument,
  input: {
    sourceItemId: string;
    evidenceId: string;
    itemId: string;
    trackId: string;
    preset?: string;
    phraseSafe?: boolean;
    sourceCoverage?: { startMs: number; endMs: number };
  },
): VideoProjectCommand[] {
  const source = document.items.find((item) => item.id === input.sourceItemId);
  const evidence = document.evidence[input.evidenceId];
  if (!source || !evidence || source.node.assetId !== evidence.sourceAssetId)
    throw new Error("Select a clip and its source transcript.");
  const preset = editorCaptionPresets[input.preset ?? "classic"];
  if (!preset) throw new Error("Unknown caption treatment.");
  const window = sourceWindow(source, document.format.fps);
  const words = evidence.words.filter(
    (word) => word.endMs > window.startMs && word.startMs < window.endMs &&
      (!input.sourceCoverage || (Math.max(word.startMs,input.sourceCoverage.startMs) >= window.startMs-1e-6 && Math.min(word.endMs,input.sourceCoverage.endMs) <= window.endMs+1e-6)),
  );
  if (!words.length)
    throw new Error(
      "The selected source window contains no timestamped speech.",
    );
  const groups: (typeof words)[] = [];
  let current: typeof words = [];
  const units: (typeof words)[] = [];
  for (let index = 0; index < words.length; ) {
    let count = 1;
    if (input.phraseSafe) {
      const numeric =
        /^(?:[+-]?\d|zero\b|one\b|two\b|three\b|four\b|five\b|six\b|seven\b|eight\b|nine\b|ten\b|eleven\b|twelve\b|thirteen\b|fourteen\b|fifteen\b|sixteen\b|seventeen\b|eighteen\b|nineteen\b|twenty\b|thirty\b|forty\b|fifty\b|sixty\b|seventy\b|eighty\b|ninety\b)/i;
      if (numeric.test(words[index]!.text)) {
        for (let size = 1; index + size <= words.length; size++) {
          const run = words.slice(index, index + size),
            last = run.at(-1)!;
          const token = last.text.toLowerCase().replace(/[.!?,;:]+$/g, "");
          if (
            !token
              .split(/[-\s]+/)
              .every(
                (part) =>
                  /^[+\-]?\d+(?:\.\d+)?%?$/.test(part) ||
                  [
                    "zero",
                    "one",
                    "two",
                    "three",
                    "four",
                    "five",
                    "six",
                    "seven",
                    "eight",
                    "nine",
                    "ten",
                    "eleven",
                    "twelve",
                    "thirteen",
                    "fourteen",
                    "fifteen",
                    "sixteen",
                    "seventeen",
                    "eighteen",
                    "nineteen",
                    "twenty",
                    "thirty",
                    "forty",
                    "fifty",
                    "sixty",
                    "seventy",
                    "eighty",
                    "ninety",
                    "hundred",
                    "thousand",
                    "and",
                    "point",
                    "percent",
                    "per",
                    "cent",
                  ].includes(part),
              )
          )
            break;
          const phrase = wordsText(evidence, run);
          if (
            size > 16 ||
            phrase.length > 160 ||
            last.endMs - run[0]!.startMs > 8000
          )
            throw new Error(
              "A number phrase exceeds safe caption bounds (16 words/160 characters/8s). Select a shorter source range.",
            );
          try {
            normalizeCompletionNumber(phrase);
            count = size;
          } catch {
            /* Bridge words such as point need following digits. */
          }
          if (/[.!?。！？]$/.test(last.text)) break;
        }
      }
    }
    units.push(words.slice(index, index + count));
    index += count;
  }
  for (const unit of units) {
    const word = unit.at(-1)!;
    if (
      current.length &&
      (wordsText(evidence, [...current, ...unit]).length > 80 ||
        word.endMs - current[0]!.startMs > 4000)
    ) {
      groups.push(current);
      current = [];
    }
    current.push(...unit);
    if (/[.!?。！？]$/.test(word.text)) {
      groups.push(current);
      current = [];
    }
  }
  if (current.length) groups.push(current);
  const cues = groups.flatMap((group, index) => {
    const projected = projectSourceRange(
      source,
      document.format.fps,
      group[0]!.startMs,
      group[group.length - 1]!.endMs,
    );
    if (!projected) return [];
    const startMs =
      ((projected.from - window.from) * 1000) / document.format.fps;
    return [
      {
        id: `cue:${index}`,
        text: wordsText(evidence, group),
        startMs,
        endMs: startMs + (projected.duration * 1000) / document.format.fps,
        words: group.map((word) => ({
          text: word.text,
          startMs: Math.max(0, (word.startMs - window.startMs) / window.rate),
          endMs: Math.min(
            (source.node.duration! * 1000) / document.format.fps,
            (word.endMs - window.startMs) / window.rate,
          ),
        })),
      },
    ];
  });
  const fontCommands: VideoProjectCommand[] = getEditorFontAssets(
    String(preset.style.fontFamily ?? "Inter"),
  )
    .filter((asset) => !document.assets[asset.id])
    .map((asset) => ({ type: "addAsset", asset }));
  return [
    ...fontCommands,
    {
      type: "addItem",
      item: {
        id: input.itemId,
        trackId: input.trackId,
        name: "Captions",
        node: {
          id: input.itemId,
          type: "div",
          from: source.node.from,
          duration: source.node.duration,
          style: {
            ...preset.style,
            position: "absolute",
            left: Math.round(document.format.width * 0.05),
            top: Math.round(document.format.height * 0.73),
            width: Math.round(document.format.width * 0.9),
            height: Math.round(document.format.height * 0.22),
            zIndex: 60,
          },
        },
        caption: {
          cues,
          mode: preset.mode,
          highlightColor: preset.highlightColor,
          highlightStyle: preset.highlightStyle,
          motion: preset.motion,
          direction: /^(ar|fa|he|ur)/i.test(evidence.language ?? "")
            ? "rtl"
            : "ltr",
          sourceItemId: source.id,
          language: evidence.language,
          role: "original",
        },
      },
    },
  ];
}

export function speechBindingCommand(
  document: VideoProjectDocument,
  input: {
    id: string;
    itemId: string;
    sourceItemId: string;
    evidenceId: string;
    wordIds: string[];
    holdMs?: number;
  },
): VideoProjectCommand {
  const { id, itemId, sourceItemId, evidenceId, wordIds, holdMs } = input;
  return {
    type: "bindSource",
    binding: resolveSpeechAnchor(document, {
      id,
      itemId,
      sourceItemId,
      evidenceId,
      wordIds,
      ...(holdMs === undefined ? {} : { holdMs }),
    }),
  };
}

/** Speech cut proposals name words; the host owns source/frame conversion and ripple effects. */
export function speechCutCommands(
  document: VideoProjectDocument,
  input: {
    sourceItemId: string;
    evidenceId: string;
    wordIds: string[];
    mode: "remove" | "keep" | "trim_before";
  },
  options: { outwardRemoval?: boolean } = {},
): VideoProjectCommand[] {
  const source = document.items.find((item) => item.id === input.sourceItemId);
  const evidence = document.evidence[input.evidenceId];
  if (!source || !evidence || source.node.assetId !== evidence.sourceAssetId)
    throw new Error("Speech cuts require the selected clip's own transcript.");
  const binding = resolveSpeechAnchor(document, {
    id: "cut",
    itemId: source.id,
    ...input,
  });
  const range = projectSourceRange(
    source,
    document.format.fps,
    binding.sourceStartMs,
    binding.sourceEndMs,
  );
  if (input.mode === "remove" && options.outwardRemoval) {
    const window = sourceWindow(source, document.format.fps),
      fps = document.format.fps;
    if (
      document.sources[evidence.sourceAssetId]?.revision !== evidence.sourceRevision ||
      source.node.loop || window.rate <= 0 ||
      binding.sourceStartMs < window.startMs - 1e-6 ||
      binding.sourceEndMs > window.endMs + 1e-6
    ) throw new Error("A speech removal requires complete selected words in the current forward, non-looping source window.");
    const from = Math.max(window.from, Math.floor(window.from +
      (binding.sourceStartMs - window.startMs) / window.rate * fps / 1000 + 1e-9));
    const end = Math.min(window.from + source.node.duration!, Math.ceil(window.from +
      (binding.sourceEndMs - window.startMs) / window.rate * fps / 1000 - 1e-9));
    const cutStart = window.startMs + (from - window.from) * 1000 / fps * window.rate,
      cutEnd = window.startMs + (end - window.from) * 1000 / fps * window.rate,
      selected = new Set(input.wordIds);
    const neighbor = evidence.words.find(word =>
      !selected.has(word.id) && word.endMs > window.startMs && word.startMs < window.endMs &&
      Math.min(word.endMs, cutEnd, window.endMs) - Math.max(word.startMs, cutStart, window.startMs) > 1e-6);
    if (neighbor) throw new Error(`A whole-frame speech cut would clip the neighboring word “${neighbor.text}”. This boundary cannot preserve the other words at the current frame rate; inspect the timing and choose a supported boundary explicitly.`);
    if (end <= from) throw new Error("The selected words do not occupy a removable current frame.");
    return [{ type: "removeTimelineRange", from, duration: end - from }];
  }
  if (input.mode === "trim_before" && options.outwardRemoval) {
    const window = sourceWindow(source, document.format.fps),
      fps = document.format.fps;
    if (
      document.sources[evidence.sourceAssetId]?.revision !== evidence.sourceRevision ||
      source.node.loop || window.rate <= 0 ||
      binding.sourceStartMs < window.startMs - 1e-6 ||
      binding.sourceEndMs > window.endMs + 1e-6
    ) throw new Error("An opening trim requires complete selected words in the current forward, non-looping source window.");
    const until = Math.max(window.from, Math.floor(window.from +
      (binding.sourceStartMs - window.startMs) / window.rate * fps / 1000 + 1e-9));
    const sourceBoundary = window.startMs + (until - window.from) * 1000 / fps * window.rate;
    const firstSelected = evidence.words.findIndex(word => word.id === input.wordIds[0]);
    const preceding = evidence.words.slice(0, firstSelected).find(word =>
      word.endMs > Math.max(sourceBoundary, window.startMs) + 1e-6 && word.startMs < window.endMs);
    if (preceding) throw new Error(`A whole-frame opening trim would retain part of the preceding word “${preceding.text}”. This boundary cannot remove the opening while preserving the selected word at the current frame rate; choose a supported boundary explicitly.`);
    if (until <= window.from) throw new Error("The selected word begins within the first frame; no opening can be trimmed without clipping it.");
    return [{ type: "removeTimelineRange", from: window.from, duration: until - window.from }];
  }
  if (!range)
    throw new Error(
      "The selected speech has already been removed from this clip.",
    );
  if (input.mode === "keep" && options.outwardRemoval) {
    const window = sourceWindow(source, document.format.fps),
      fps = document.format.fps;
    if (
      document.sources[evidence.sourceAssetId]?.revision !== evidence.sourceRevision ||
      source.node.loop || window.rate <= 0 ||
      binding.sourceStartMs < window.startMs - 1e-6 ||
      binding.sourceEndMs > window.endMs + 1e-6
    ) throw new Error("A speech keep range requires complete selected words in the current forward, non-looping source window.");
    const start = window.startMs + (range.from - window.from) * 1000 / fps * window.rate,
      end = window.startMs + (range.from + range.duration - window.from) * 1000 / fps * window.rate,
      selected = new Set(input.wordIds);
    const clipped = evidence.words.find(word => selected.has(word.id) &&
      (start > word.startMs + 1e-6 || end < word.endMs - 1e-6));
    if (clipped) throw new Error(`The requested keep range would clip selected word “${clipped.text}” at a frame boundary. Choose a supported source-word boundary; this edit cannot omit any part of a selected word.`);
  }
  if (input.mode === "remove")
    return [
      {
        type: "removeTimelineRange",
        from: range.from,
        duration: range.duration,
      },
    ];
  if (input.mode === "trim_before") {
    const from = source.node.from ?? 0;
    if (range.from <= from) throw new Error("The selected word already begins this clip; no opening remains to trim.");
    return [{ type: "removeTimelineRange", from, duration: range.from - from }];
  }
  const end = (source.node.from ?? 0) + source.node.duration!;
  const commands: VideoProjectCommand[] = [];
  if (range.from + range.duration < end)
    commands.push({
      type: "removeTimelineRange",
      from: range.from + range.duration,
      duration: end - range.from - range.duration,
    });
  if (range.from > (source.node.from ?? 0))
    commands.push({
      type: "removeTimelineRange",
      from: source.node.from ?? 0,
      duration: range.from - (source.node.from ?? 0),
    });
  if (!commands.length)
    throw new Error("This clip already contains only the selected speech.");
  return commands;
}
