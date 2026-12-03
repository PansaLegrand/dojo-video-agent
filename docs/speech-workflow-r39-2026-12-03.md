# R39 — Source-aware speech editing and bounded authoring

Reviewed December 4, 2026. **Implementation and offline qualification are complete;
the current product still needs six fresh actual-model chains.** Stable defaults
are unchanged. Source checks, candidate packages, actual-model acceptance,
publication and deployment are separate facts.

## Capabilities and activation

The candidate validates source-word cleanup before freezing caption manifests.
Each surviving fragment receives host-derived cues and reciprocal language pairs;
immutable ASR, original source identity, clocks and audio remain authoritative.
Translation batches receive at most two retained source cues before and after the
active batch, within 4096 JSON bytes. Removed speech is excluded, context is not a
translation target, and each translated cue must preserve its own facts.

Owned drafts expose prepared speech before source-bound callouts and layout are
added. Protected rectangles bind to owned original-source frames; containing the
full picture can create caption/callout gutters without cropping important source
content. Supported follow-ups preserve manual cue text/style, source audio,
caption timing and unrelated items. Visual/source changes require an owned final
preview. Ordinary wording corrections retain the direct edit path.

New candidate runs pair `graphicsSchemaReading: bounded-v1` with
`repairContext: bounded-v3`. Schema discovery returns an overview or exact
path/cursor pages, preserving native fields and descriptions within 5,120 UTF-8
bytes before host guidance (6,144 after decoration). V3 can remove superseded,
effect-free layout failures only after a successful preparation for the same
owned draft revision, inspection, source revision and selected fragments. It
preserves checkpoints, source receipts, current drafts and recent feedback. The
192 KiB text/tools and 1 MiB total request limits remain unchanged. Commercial
hosts require `native-bounded-authoring-context-v1` before funding.

For new local runs, use `DOJO_VISUAL_REVIEW=1 npm run dev` or a project Brand Kit
to select **kit 0.2.12**. The commercial counterpart uses
`VIDEO_AGENT_RUNTIME=harness-tools-v13` or a Brand Kit. Unbranded defaults stay on
**kit 0.2.10**, local v14/commercial v15, with **loop 0.2.0**. Saved runs retain their
exact build and policies. Installed engine **1.3.2-rc.1** is an unpublished upstream
candidate; published **1.3.1** remains the retained registry baseline. R39 makes no
engine change or direct MCP tool-parity claim.

## Current source and package identities

| Component | Exact source / artifact |
| --- | --- |
| Agent implementation | `d43a57c8b9fee675249a1224887f80c802a6ac7c`, timing guidance `9fc68ac62c0236a5787dac29f1816b93fa40fd41` |
| Kit 0.2.12 | Source `9fc68ac62c0236a5787dac29f1816b93fa40fd41`; archive SHA-256 `a4b6aebce9464c178533e5d98036e18108aa16ebd0c27f80b2122181cdb59eb1` |
| Commercial SDK 0.2.12 | Producer web `30cba5b70521dc14d98a4ea7ba7ce245245c62a2`; archive SHA-256 `426bdae21454f848d24f24621afbcf2641832c09a79aaa8d6c84e52101336648` |
| Consumer adoption | Web `c076d6684984649cde337c56f0c5996a081e7f8e`; worker `eefb244944c43246914a9132322d58894d3bd70b` |
| Unchanged engine | Source `a67dd1b8b0fce05d30dfe81fdc0bf0a1ac2926e4`; release-manifest SHA-256 `5252340ab2cc144d2973694f6047a774404b55a9d8d181cd470638506c405077` |

SDK entry SHA-256:
`08b963e2e8449ed33399e31987529f0efe412ef44b280bd283a0b590d7d8cf98`.
Prior R39 kit `be88f944` / `0265a2ae` and SDK `1d420536` / `0af0c6a9` archives remain
retained. Their successful chains cannot qualify this changed product merely
because the package version is still 0.2.12.

## Verified offline scope

Six predeclared chains cover interview filler removal, a news aside removal and a
Powell opening trim in both local AgentService and commercial SDK hosts. Each
adds English/Spanish captions and source-bound callouts, receives a real native
manual punctuation/color edit, then a natural callout follow-up. The inputs reuse
genuine footage and ASR: interview 0–5.2 s, news 3.6–11.333 s and Powell 0–20 s with
its opening trimmed to “GDP growth.” They are not unseen recordings or new ASR;
earlier mixed-media journeys remain separate.

The clean bounded rehearsal passed **6/6 scripted chains, 12/12 turns, zero
provider calls**, including owned source/candidate images, exact exports, full
AV decode/playback, manual-edit preservation and source/cue/layout/pixel/audio
oracles. Report:

`test-results/speech-workflow-r39-2026-12-03/offline-1796337011018/summary-bounded-offline.json`

SHA-256 `b4074beff1fdb5763969c8583ae63213034fe6af8cfb752882b910e152032513`.
The report explicitly sets `qualified: false`; its clean source snapshot precedes
this documentation update. Ignored evidence paths are local artifacts, not public
release downloads.

Broad gates passed agent **1,633 tests and production build**, web **6,118 tests /
475 explicit integration skips**, and worker full build with **166 tests /
19 infrastructure skips** in its staged suite. Seven provenance checks verified
65 retained candidates and two historical qualified archives with unchanged
source-provenance disclosures. These checks do not establish actual-model quality.

## Retained failures and evaluator provenance

- An earlier commercial interview genuinely mistranslated “All of you,” across
  a cue boundary. It remains failed. The retained-neighbor product change
  (`6866cca`, kit source `4fdf2f1`) required fresh qualification.
- A local speech-layout validation error terminated the old host rather than
  allowing correction. Source `76d9be0` added replay-safe handling for three pure
  speech tools; `8f7b0af` tightened host-policy identity checks. These changes and
  earlier successful outputs remain separately bound to their host products.
- Commercial news then exceeded the 192 KiB request guard after a full native
  schema read, before another provider admission. This genuine failure stopped
  paid work at **205 requests / US$14.6564775**. The new bounded schema/context
  product changes both hosts and requires **all six fresh actual-model chains**.
- `natural-speech-v2` (`777eef6`) permits exact prior owned source-placement proof
  for unchanged-placement follow-ups while still requiring a fresh final preview.
  V3 (`f699b8b`) and V4 (`12b986f`) separately correct font-enlargement false
  rejections: bounded unpainted text-frame growth is allowed while backing and
  frame-origin anchors, line breaks, actual font growth, painted bounds and all
  unrelated state remain checked. Original V1/V2/V3 code and reports are retained;
  the independent reviewer criteria and original MP4/store bytes are unchanged.
- Audio-v2 corrects an equal-power stereo-downmix false gain report using explicit
  channel-mean normalization and independent L/R checks, retaining timing, gain
  and correlation thresholds. It does not reinterpret real muted/changed audio
  as a pass.

Saved-output regrades preserve original failed reports and never regenerate the
creation. Earlier interview/news successes cannot be pooled into the bounded
product's pending matrix. Current qualification uses
`--bounded-authoring --neighbor-context --grader-v4`, commercial policy
`workflow-v6`, the unchanged ordinary prompts and the original single R39 ledger.

## Remaining acceptance and limits

The enforceable allowance remains **US$30 / 240 requests**. At this stopped
checkpoint all 205 requests are completed, with no pending or unknown usage.
A requested amendment to 360 total requests is **pending**, not authorization.
No actual-model result for the new bounded product, npm publication, default
promotion, R39 deployment or production auth/billing acceptance is claimed here.

The helper supports project-scoped ripple edits and forward source clocks, rejects
ambiguous sub-frame boundaries, and does not automatically recut existing manual
translations. Protected regions are caller/model observations on owned frames,
not automatic face/OCR detection. Layout sampling does not prove every frame.
Longer/unseen recordings, broader geometry, other languages/edit contracts and
external MCP exposure need separate qualification. See the [agent map](agent-system.md),
[readiness ledger](readiness-progress.md) and [original readiness contract](harness-readiness-plan.md).
