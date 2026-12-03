# R39 natural speech-workflow qualification

Six fresh chains, twelve turns: three predeclared speech edit contracts in the
local AgentService and commercial SDK/worker-policy adapters. Each has an initial
source cut, English/Spanish captions and source-bound callout, followed by a real
native caption punctuation/mint edit and an ordinary callout-style follow-up.
Actual-model acceptance is pending until every chain passes on frozen bytes.

The **new US$30 / 240 Kie-request authorization** includes authoring, independent
reviews, failures and unknown reservations across all R39 cohorts. It does not
borrow from closed R38 (122 / US$8.4766955) or older campaigns. Unknown author or
reviewer results block the whole host/case journey; three consecutive unknowns
stop admission. There are no automatic paid retries, new ASR or generated media.
Vercel Gateway and other destinations are rejected.

## Frozen cases and provenance

`fixtures.ts` verifies existing source bytes and genuine ASR before constructing:

| Case | Original source window | Requested cut | Callouts |
| --- | --- | --- | --- |
| Interview introduction | 0–5.2s | Two `uh` fillers | Andrew Ng |
| News aside | 3.6–11.3333s | `link to quarter so to speak` | dramatic surprises |
| Growth percentages | 0–20s | Trim opening/pause to `GDP growth` | 3.3% and 3.1% |

News/interview are private, previously authorized regression footage; the untimed
news opening remains outside the window. The Powell aligned source is a retained
public-human speech excerpt with neutral picture and genuine audio/ASR. Its video,
WAV, raw-provider and normalized-ASR hashes are checked against retained receipts.
The earlier unaligned/reference-mismatch Powell source is excluded. This is reused
footage with new standalone window/edit/language contracts, **not unseen footage**
or a retry of the old blocked full news→interview journeys.

Prompts are ordinary instructions without tool names or prescribed sequencing.
The manual change uses native `cue.text` and node color commands, preserving the
source evidence. Follow-up asks for about 15% larger coral callouts while retaining
all words, cuts, audio, captions, positions and timing. Inputs and prompts are
frozen before paid execution; revisions require separate cohorts and retained
original reports, never a silent rerun/regrade.

## Independent acceptance

- Original asset/source/ASR identity; independent outward-frame removal intervals,
  retained words exactly once, removed-word leakage at most 5ms, retained-word
  clipping at most 1ms, preserved rate/gain and closed source timeline.
- Every surviving speech fragment has reciprocal English/Spanish caption items;
  exact retained English word coverage, per-cue source timing and paired timing.
  A separate reviewer must assess every supplied cue's translation, including
  names, figures, periods and negation. Decimal-display normalization never
  confuses 3.3%, 3.1% and 2023.
- Every caption cue, style and ID—including the manual correction—stays exact on
  follow-up. V4 permits bounded nonshrinking growth of an unpainted text frame
  needed for the requested font enlargement; painted glyphs must remain inside
  the unchanged backing/clip/frame. Backing and frame-origin anchors, words,
  bindings and durations stay exact; centered glyph baselines may move.
- Actual owned original-source pixels reach authoring before first placement;
  actual final owned-preview pixels reach finalization, with matching final hash.
- Independent engine display checks inspect every frame for caption fit/visibility,
  pair overlap and hidden fixed face/news-banner regions. Each callout has at least
  900ms of stable readable drawing. Continuous speech/video is **not** subjected
  to the chart's static two-second ending test.
- Exact candidate MP4, full audiovisual FFmpeg decoding and normal-speed browser
  playback; full decoded audio comparison to original retained-source PCM, plus
  250ms local checks and at most 40ms codec/resampling offset.
- Twelve predeclared encoded-output samples compare protected source pixels with
  the corresponding original picture after contain scaling. Separate sampled
  visual review checks source protection and caption/callout readability without
  receiving the machine grader's verdict.

The source receipt host uses the actual browser sampler/fulfillment path and
validates task-owned request/grant/receipt identities and JPEG bytes. It does not
invent browser provenance for FFmpeg screenshots. `fixturePreviewHost` accepts
this source host as an optional adapter; older evaluation hosts retain their
original default. Media access remains loopback/owned-file only.

## Running

```sh
npx tsx evals/speech-workflow/prepare.mts
npx tsx evals/speech-workflow/verify-source-host.mts
npx vitest run tests/speech-workflow-grader.test.ts tests/speech-audio-oracle.test.ts tests/speech-layout-oracle.test.ts tests/speech-campaign-budget.test.ts
npm run typecheck:workflow-qualification
npx tsx evals/speech-workflow/run.mts --synthetic --grader-v4 --neighbor-context --bounded-authoring --cohort bounded-authoring-offline --stop-on-failure
```

The paired runner requires matching SDK features
`native-shared-speech-authoring-v1` and `native-speech-preview-policy-v1`,
`native-speech-neighbor-context-v1` and `native-bounded-authoring-context-v1`
for the current `workflow-v6` candidate, the worker speech-tool policy and
source/preview ports. Explicit `--bounded-authoring` freezes
`graphicsSchemaReading: bounded-v1` and `repairContext: bounded-v3`; both flags
are part of product identity in both hosts. All six chains must be fresh for this
shared model-context change; prior cohorts remain historical evidence only. Scripted
models have separate code and never become live prompt instructions; their
successful exports prove mechanics, not actual-model translation or autonomy.

Only after the coordinator freezes clean committed source/package bytes and
checks the remaining authorized ledger:

```sh
npx tsx evals/speech-workflow/run.mts --live --grader-v4 --neighbor-context --bounded-authoring --fresh-candidate --cohort bounded-authoring-v1 --stop-on-failure
```

`--case interview-introduction|news-aside|growth-percentages` and
`--host open-source|commercial-web` select subsets while retaining the same
campaign ledger. Case directories and saved turn artifacts use exclusive writes.
The original failed output still exports when possible and is never repaired
silently. Closing the process does not erase unknown usage or authorize replay.

These are fixture adapters, not production authentication, billing, storage or
cloud-job acceptance. Source geometry metrics may be estimated; decoded pixels
and independent visual review remain separate. Audio correlation establishes
source integrity, not new ASR or human listening preference. Passing this small
matrix would not establish general multilingual speech quality/default promotion.

## Retained offline integration findings

The first scripted rehearsal stopped on two driver mistakes: it re-sent a partial
review checklist after native caption-pair requirements were frozen, and it read
a nonexistent source-window `duration` field when selecting preview frames. The
runtime rejected both; the scripted driver now uses the frozen checklist and
computes frames from inspected `from/startMs/endMs/rate`. Original failure:
`test-results/speech-workflow-r39-2026-12-03/offline-1796310802754/`.

The next rehearsal passed four A/B host chains (eight turns). The local C
creation passed all edit, cue, layout, preview and export checks, but audio-v1
reported gain √2. A separate source/export L/R audit found unity gain on both
output channels: the source was mono and the export duplicated it into stereo;
FFmpeg's default equal-power stereo downmix introduced the comparison bias.
That original audio-v1 report and cohort status remain unchanged under
`test-results/speech-workflow-r39-2026-12-03/offline-1796310961313/`.

`auditSpeechAudio` and the v1 criteria remain available for reproducibility.
The runner now selects **speech-pcm-source-alignment-v2**: explicit arithmetic
channel means plus independent L/R checks for known mono/stereo mappings.
Correlation, gain, timing and local-window thresholds are unchanged. A muted
channel plus doubled opposite channel cannot hide behind a correct mean;
multichannel and stereo→mono mappings are explicitly unsupported. Separate
saved-output v2 comparisons do not regenerate outputs or overwrite v1 reports.
The final six-chain proof must use the refreshed word-boundary-safe source and
v2 audio audit; these intermediate rehearsals are not final qualification.

## V2 inspection scope and saved-output review

`gradeSpeechTurn` remains `natural-speech-v1`. Explicit `--grader-v2` selects
`natural-speech-v2`. Fresh original inspection is still required before initial
or changed source/layout placement. A strict existing-callout size/color change
may reuse the exact accepted first placement only when source/viewport/position,
caption, binding and timing state are unchanged, the intervening manual edit
replays exactly, and this turn supplies fresh owned final-preview pixels/hash.
The selected prior source receipt must have its complete frame-hash set and exact
receipt ref in a model input before first placement; a shared JPEG hash alone is
insufficient. Missing/foreign/stale proof cannot authorize reuse. Every other
criterion remains unchanged.

The first paid local interview chain stopped at **34 requests / US$2.594025**,
zero unknown. Its follow-up changed only callout font size 32→36.8 and white→coral;
all other outcome/media/manual/preview checks passed. V1 incorrectly required a
redundant original-source inspection on that preserved placement. The original
trial, v1 grades, request counts, project store and encoded outputs remain intact.
Both turns receive separate v2 sidecars; the missing follow-up independent review
is performed only on the original MP4 and decoded images, without new authoring.

Coordinator commands, from this repository after committing the evaluator:

```sh
npx tsx evals/speech-workflow/regrade.mts --output test-results/speech-workflow-r39-2026-12-03/live --trial initial-interview-introduction-open-source --check-only
npx tsx evals/speech-workflow/regrade.mts --output test-results/speech-workflow-r39-2026-12-03/live --trial initial-interview-introduction-open-source --prepare-review
# Root/coordinator only, after reviewing the immutable prepared input/source record:
npx tsx evals/speech-workflow/regrade.mts --output test-results/speech-workflow-r39-2026-12-03/live --trial initial-interview-introduction-open-source --live --review-turn 2
```

Preparation creates exclusive `regrades/natural-speech-v2-turn-{1,2}.json` and
`regrades/natural-speech-v2-review-turn-2/` files. The review system prompt and
frame selection are unchanged. Actual paid request/response ordinals, original
image/MP4 hashes and first-turn acceptance are independently bound. One recorded
review attempt is consumed before dispatch through the existing **US$30/240**
ledger; failures/unknowns never retry automatically. No authoring API or project
store mutation is part of this path. Repeated validation never overwrites an
existing sidecar, and changed criteria require a new recorded grader revision.

Historical continuation command for the unchanged original product:

```sh
npx tsx evals/speech-workflow/run.mts --live --grader-v2 --cohort placement-v2 --exclude-trial initial-interview-introduction-open-source --stop-on-failure
```

That continuation stopped on the genuine commercial translation failure below.
Exclusion requires a separately qualified saved-output review with a matching
file hash. It preserves the old v1 status and cannot hide an unknown journey.
The fresh five-chain cohort summary is not a six-chain pass: final aggregation
must explicitly select the original interview chain’s v2 regrades/review plus
those five new chains, all under unchanged product/runtime bytes.

## Fresh retained-neighbor context candidate

The old-product commercial interview creation passed deterministic/media checks
but failed independent translation review: “A todos ustedes,” changed the subject
“All of you,” into a prepositional phrase and did not connect correctly with the
next retained fragment’s “conocen…”. This is a genuine translation failure, not a
reason to weaken the reviewer. It remains at
`live/placement-v2-interview-introduction-commercial-web/`. At that stop the
campaign had 66 known requests / US$4.8215195, zero unknown.

A new product candidate freezes `speechContext: retained-neighbors-v1` and uses
`workflow-v5` plus SDK feature `native-speech-neighbor-context-v1`. Bounded English
neighbor cues provide context across retained fragments. They have no translatable
cue IDs, and must remain separate from active cues and `save_caption_batch`
targets. The scripted proof explicitly checks that the context reaches both the
batch and read-page model inputs and is not copied into translations.

```sh
npx tsx evals/speech-workflow/run.mts --synthetic --grader-v4 --neighbor-context --bounded-authoring --cohort bounded-authoring-offline --stop-on-failure
# Coordinator only, after final source/runtime freeze and budget review:
npx tsx evals/speech-workflow/run.mts --live --grader-v4 --neighbor-context --bounded-authoring --fresh-candidate --cohort bounded-authoring-v1 --stop-on-failure
```

This is a **fresh six-chain matrix**. The qualified old local interview output
stays on its old product and is not pooled into this candidate. A prior paid
journey may be authored again only with explicit `--fresh-candidate` and a changed
runtime/frozen behavior policy. Evaluator-only changes still require saved-output
regrading. Excluding a qualified old-product case is rejected.

The original prompts, reviewer, semantic/layout/audio/pixel thresholds and
US$30 / 240-request authorization are unchanged. A request-cap amendment, if
needed, requires explicit user approval before admission beyond that limit.

## V3 bounded text-frame enlargement

The fresh-context local interview follow-up changed only its callout text’s
font size 32→36.8, white→coral and unpainted frame height 44→50.6. The frame-height
change is exactly 15% and stays inside the unchanged 248×72 backing. Without the
height adjustment, `textFit: shrink` resolves about 35.19px, below the requested
size increase. The original v2 failure remains recorded at 136 requests /
US$9.995979, with zero unknown; it is not silently replaced.

Explicit `--grader-v3` adds a bounded size accommodation. An existing unpainted,
static direct text child may resize within its unchanged static backing; changed
numeric dimensions must track the requested font scale within one pixel of
rounding. The backing and text-frame origins, wording, bindings, timing and all
other properties stay exact. Every active frame must retain its line breaks and
readability, and the existing full layout/source/audio/preview checks still apply.
Arbitrary growth, shrinkage, moved anchors, changed backings, painted/bordered or
animated frames, clipping and overlap do not qualify.

“Preserved positions” here means the existing backing and text-frame origin
anchors. It does **not** mean an unchanged glyph baseline: the observed centered
line anchor moved from y=182 to y=185.3 as its frame grew. V3 records these exact
evaluated anchors; glyph-width estimates remain distinct from rendered pixels.
V1 and V2 functions/reports stay reproducible, and the independent visual and
translation reviewer is unchanged.

For the coordinator, after the evaluator commit and gates:

```sh
npx tsx evals/speech-workflow/regrade.mts --grader-v3 --output test-results/speech-workflow-r39-2026-12-03/live --trial context-v1-interview-introduction-open-source --check-only
npx tsx evals/speech-workflow/regrade.mts --grader-v3 --output test-results/speech-workflow-r39-2026-12-03/live --trial context-v1-interview-introduction-open-source --prepare-review
# One missing review, using the original MP4; no authoring regeneration:
npx tsx evals/speech-workflow/regrade.mts --grader-v3 --output test-results/speech-workflow-r39-2026-12-03/live --trial context-v1-interview-introduction-open-source --live --review-turn 2
```

After that saved review passes, the remaining new-product cases can run without
repeating either completed interview chain:

```sh
npx tsx evals/speech-workflow/run.mts --live --neighbor-context --grader-v3 --cohort resize-v3 --case news-aside --stop-on-failure
npx tsx evals/speech-workflow/run.mts --live --neighbor-context --grader-v3 --cohort resize-v3 --case growth-percentages --stop-on-failure
```

Final aggregation must explicitly select the two fresh `context-v1` interview
chains (including the local v3 saved assessment) and these four new `resize-v3`
chains, with identical product/runtime bytes. Old-product `initial` and
`placement-v2` results remain history only. The existing US$30 / 240-request cap
continues to apply unless the user explicitly approves an amendment.

## Bounded-authoring checkpoint replay

The retained `fit-v4` commercial news creation stopped at 205 total requests
and US$14.6564775 when the next input exceeded the product's 192 KiB text/tool
limit. That next request was never dispatched. The older schema reply and opaque
replay context remain in the original failure report; no original output is
repaired or relabeled successful.

`verify-bounded-authoring.mts` requires that retained private campaign evidence.
It replays the exact saved assembly checkpoint through a provider-free prepare
hook: retained bounded-v2 must still reject, bounded-v3 may remove only the
proved superseded failed layout pair, and a new registered bounded schema read
replaces only the final static-schema observation in a copy. The report lists
removed groups and preserved-message hashes, verifies original trial/ledger
hashes, and keeps the 192 KiB/1 MiB limits unchanged. The optional
`--compaction-only` mode is intermediate evidence; it does not test the pager.

```sh
npx tsx evals/speech-workflow/verify-bounded-authoring.mts
```
