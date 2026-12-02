# R38 — Natural chart creation and follow-up qualification

**Four of four chains and eight of eight turns passed.** Two ordinary prompt
variants ran through both the local AgentService and commercial SDK adapters.
The campaign finished at **122 Kie requests / US$8.4766955**, with **zero pending
or unknown outcomes**, within the approved US$20 / 160-request allowance.
The two earlier genuine failures and a separate evaluator false rejection remain
recorded. This is bounded candidate qualification, not default promotion,
npm publication or a production deployment claim.

## Accepted workflow

Each creation request asks for an editable eight-second 960×540/30fps chart:
Weekly signups, W1–W4 values **12, 18, 31, 24 thousand**, bars and a straight
connecting line on one zero-based scale, labels, values, entrance and reading
hold. Neither prompt prescribes tools or a tool sequence. Between turns, native
manual commands change W1 to **Week one** and mint **`#86DAD6`**. The ordinary
follow-up asks for W3 emphasis and a slower bar entrance while preserving that
manual edit, data, node identities, geometry, other labels and duration.

| Host | Variant | Creation | Follow-up | Evidence chain |
| --- | --- | --- | --- | --- |
| Local AgentService | 1 | Passed | Passed | `contrast-v1-chart-open-source-1`, v2 regrades |
| Commercial SDK | 1 | Passed | Passed | `contrast-v1-chart-commercial-web-1`, v2 regrades |
| Local AgentService | 2 | Passed, original output reused | Passed | `units-v2-resume-chart-open-source-2` |
| Commercial SDK | 2 | Passed | Passed | `units-v2-resume-chart-commercial-web-2` |

All eight outputs have independent geometry/preservation checks, actual owned
preview pixels before finalization, matching final candidate hashes, exact
240-frame exports, full FFmpeg decoding, normal-speed playback and separate
sampled visual reviews. Grader v2 also checks every frame of the final two
seconds for complete-presentation stability, including line clips, text, paint
and compositing. Native document checks establish editability, exact manual-color
preservation and timing; still-image reviews alone do not establish those facts.

## Source and package identities

| Component | Qualified identity |
| --- | --- |
| Agent product source | `da002351700592c313f10fd604b2406041c9f6b9` |
| Web / worker source | `616caa70c102a299d58c8f1e2c82ea0a520f49b1` / `779fd317f75d6d58076399382a5866e24ebd21ea` |
| Grader v2 / continuation utility fix | `4015771074afa7dd7f53c10a8b8cb7f5343ecfe2` / `15440b6ee01585e7bb5402c5756cd005392a5b49` |
| Kit 0.2.12 archive SHA-256 | `490a024b3225d47bb74bed4905620fd180679617799af376a0a79925d5f40af0` |
| SDK 0.2.12 archive SHA-256 | `3bab1a494edde5b8b43b8985ae0269ccb006c2c360e818f5366216f6bf2005d5` |
| SDK producer | `6ae8afc14c5b9b5ff007759a57d5975054d70462` |
| Engine implementation | `a67dd1b8b0fce05d30dfe81fdc0bf0a1ac2926e4` |
| Engine 1.3.2-rc.1 bundle manifest SHA-256 | `5252340ab2cc144d2973694f6047a774404b55a9d8d181cd470638506c405077` |

The engine remains an unpublished upstream package candidate; its 15 runtime
packages and full 17-package retained bundle have separate provenance. The
[engine manifest](../config/engine-release.json) records installed bytes.
Evaluator-only commits changed no product/runtime bytes between selected cohorts.
Existing archives and stable kit 0.2.10 behavior remain retained.

Candidate `chartAuthoring: shared-v1` exposes `prepare_chart`, `inspect_chart` and
`prepare_chart_update` over a shared data/domain model with stable keys separate
from display labels. Updates preserve untouched authored content. The scoped
`chartPreview: owned-v1` policy requires an owned preview for chart visual changes;
simple text edits can remain direct. Default highlight selection distinguishes
bars from line/background, preserves the untouched line and markers, and rejects
ambiguous custom compositing. It is a bounded contrast heuristic. R37 owned-draft,
review, single-repair, second-preview and guarded Apply semantics remain intact.

## Retained failures and evaluator correction

- `initial-chart-open-source-1`: creation passed, but the follow-up finalized
  without an owned preview. Its semantic/manual checks passed; preview ownership,
  image-before-finish and final-preview-hash checks failed. Stop: 15 requests /
  US$1.1361385 cumulative. The scoped chart-preview policy followed this failure.
- `preview-policy-v1-chart-open-source-1`: the follow-up preview occurred, but its
  orange line blended into the orange W3 bar. Independent visual review rejected
  it. Stop: 36 requests / US$2.5278995 cumulative. Highlight contrast/backdrop
  handling was corrected before the final product candidate. Neither genuine
  failure was repaired or regraded into a pass.
- `contrast-v1-chart-open-source-2` creation displayed **“thousand signups,”** as
  its prompt allowed. Grader v1 incorrectly required the plural. The campaign
  stopped at 87 requests / US$6.1215315. V1 remains reproducible; v2 accepts
  whole-word singular/plural units and adds the stronger complete-chart reading
  hold. Five original turns received separate hash-bound v2 regrades. Their
  original grades, exports and existing visual reviews remain unchanged.
- The local variant-2 continuation copied the original project/store, run IDs,
  revision, Apply receipt, history and stage artifacts. It independently reviewed
  the existing creation, then performed the planned manual edit and natural
  follow-up. **Creation was not regenerated or repaired.** Original files and
  copied prior run/history remained unchanged. The chain passed at 100 requests /
  US$6.914873 cumulative; fresh commercial variant 2 completed the matrix.
- The unused `units-v2` continuation stopped during preflight with **zero new
  provider calls**: repeated regrade comparison mishandled JSON-omitted
  `undefined` fields. Commit `15440b6` compares JSON representations and verifies
  each existing sidecar's utility hash against its recorded committed source.
  Ten repeat operations left all five sidecars and the ledger byte-identical.
  The subsequent paid cohort is explicitly named `units-v2-resume`.

## Verification and retained artifacts

Final source gates passed: agent **1,369 tests and build** before evaluator-only
changes; web **6,029 passed / 475 skipped**; worker full build passed (final staged
suite: **165 passed / 19 infrastructure skips**). **Seven provenance checks** passed, covering
**54 retained archives** and two disclosed historical source limitations.
Evaluator follow-up passed **40 focused tests**, full TypeScript, workflow
qualification types and **18/18 reference cases**, followed by the focused
idempotence/provenance regression and full types. These checks are separate from
actual-model acceptance and production behavior.

Local evidence is retained under ignored `test-results/` paths; private run
artifacts are not published with this documentation:

| Evidence | Repository-relative path |
| --- | --- |
| Final aggregate, eight outputs, image/output hashes and full accounting | `test-results/chart-workflow-r38-2026-11-30/live/qualification-v2.json` |
| Exact aggregate checker used | `test-results/chart-workflow-r38-2026-11-30/live/qualification-v2.mts` |
| Original ledger, cohort summaries, failed outputs and immutable regrades | `test-results/chart-workflow-r38-2026-11-30/live/` |
| Final four-chain scripted preview/export proof | `test-results/chart-workflow-r38-2026-11-30/offline-1796228957137/summary-final-contrast-offline.json` |
| Decoded old/fixed highlight regression, cream and dark palettes | `test-results/chart-highlight-contrast-1796229075609/report.json` |
| Copied-store continuation/export proof, zero provider requests | `test-results/chart-continuation-offline-1796231089587/continuation-proof.json` |
| Ten repeated regrades, immutable-byte proof | `test-results/chart-workflow-r38-2026-11-30/live/regrade-idempotence.json` |

Aggregate SHA-256:
`a1a75aa27387275a7240871695d9a1965db457a88ff7cd63000614b0ae7a56ad`.
Original cohort summaries were not rewritten to manufacture a complete cohort.
See the [evaluation recipe](../evals/chart-workflow/README.md),
[versioned grader](../evals/chart-workflow/grade.ts),
[complete-reading audit](../evals/chart-workflow/settled-reading.ts) and
[decoded contrast regression](../evals/chart-workflow/verify-highlight-contrast.mts).

## Acceptance boundary

This qualifies two wording variants of the fixed four-point chart workflow in
local AgentService and commercial SDK fixture hosts. Broader numeric/geometry
cases have offline tests, not repeated actual-model acceptance here. Sampled
visual reviews do not certify every animation frame, audio or human preference.
The campaign does not qualify arbitrary chart families, general creative quality,
production authentication/billing/storage, or the separate speech/walkthrough
matrix. R37 remains closed at 57 requests / US$3.160864. No new default promotion,
registry release or production deployment is established by this record.
