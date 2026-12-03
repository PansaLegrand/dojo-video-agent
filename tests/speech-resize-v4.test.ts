import { expect, it } from "vitest";
import {
  createVideoProjectDocument,
  parseVideoProjectDocument,
} from "../packages/core/src/lib/video-project/document";
import { assessSpeechTextFrameResize } from "../evals/speech-workflow/grade-v3";
import { assessSpeechTextFrameResizeV4 } from "../evals/speech-workflow/grade-v4";

function fixture() {
  const document = createVideoProjectDocument({
    width: 960,
    height: 540,
    fps: 30,
    durationInFrames: 120,
  });
  document.items = [
    {
      id: "card",
      trackId: "visual",
      name: "Synthetic spoken phrase",
      node: {
        id: "card",
        type: "div",
        from: 10,
        duration: 45,
        style: {
          position: "absolute",
          left: 280,
          top: 4,
          width: 400,
          height: 40,
          backgroundColor: "#243544",
          borderRadius: 8,
        },
        children: [
          {
            id: "label",
            type: "text",
            text: "dramatic surprises",
            from: 0,
            style: {
              position: "absolute",
              left: 10,
              top: 2,
              width: 380,
              height: 36,
              fontFamily: "Inter",
              fontSize: 28,
              fontWeight: 700,
              color: "#FFFFFF",
              lineHeight: 1.2,
              textAlign: "center",
              minFontSize: 24,
              textFit: "shrink",
            },
          },
        ],
      },
    },
  ];
  const before = parseVideoProjectDocument(document),
    after = structuredClone(before);
  Object.assign(after.items[0].node.children![0].style!, {
    fontSize: 32.2,
    color: "#FF7F50",
    height: 40,
  });
  return {
    before,
    after,
    observation: { itemId: "card", nodeId: "label", from: 10, duration: 45 },
  };
}
const child = (document: ReturnType<typeof fixture>["after"]) =>
  document.items[0].node.children![0];
it("allows the minimal 36-to-40 fit frame while preserving the original v3 rejection", () => {
  const f = fixture(),
    snapshot = JSON.stringify(f),
    old = assessSpeechTextFrameResize(f.before, f.after, f.observation),
    current = assessSpeechTextFrameResizeV4(f.before, f.after, f.observation);
  expect(old.allowed).toBe(false);
  expect(old.detail).toMatch(/Frame growth must match font growth/);
  expect(current.allowed, JSON.stringify(current.detail)).toBe(true);
  expect(current.detail.checkedFrames).toBe(45);
  expect(current.detail.anchors.measuredFont).toEqual({
    before: 28,
    after: 32.2,
  });
  expect(current.detail.anchors.beforeLines[0].y).toBe(24);
  expect(current.detail.anchors.afterLines[0].y).toBe(26);
  expect(
    current.detail.anchors.textFrames.after.y +
      current.detail.anchors.textFrames.after.height,
  ).toBe(46);
  const backing = current.detail.anchors.backing,
    ink = current.detail.anchors.evaluatedTextBounds.after[0];
  expect(backing.y + backing.height).toBe(44);
  expect(ink.y + ink.height).toBeCloseTo(42.1, 6);
  expect(ink.y + ink.height).toBeLessThan(backing.y + backing.height);
  expect(JSON.stringify(f)).toBe(snapshot);
});
it("rejects visible glyph overflow even when the frame change itself is bounded", () => {
  const f = fixture();
  for (const d of [f.before, f.after]) child(d).style!.top = 5;
  const result = assessSpeechTextFrameResizeV4(
    f.before,
    f.after,
    f.observation,
  );
  expect(result.allowed).toBe(false);
  expect(result.detail).toMatch(/Rendered text bounds.*backing/);
});
it.each([
  "oversize",
  "shrink",
  "child-move",
  "backing-move",
  "backing-size",
  "backing-paint",
  "wording",
  "timing",
])("rejects unrelated or excessive %s changes", (flaw) => {
  const f = fixture(),
    node = child(f.after);
  if (flaw === "oversize") node.style!.height = 44;
  if (flaw === "shrink") node.style!.height = 35;
  if (flaw === "child-move") node.style!.top = 3;
  if (flaw === "backing-move") f.after.items[0].node.style!.left = 281;
  if (flaw === "backing-size") f.after.items[0].node.style!.height = 44;
  if (flaw === "backing-paint")
    f.after.items[0].node.style!.backgroundColor = "#555555";
  if (flaw === "wording") node.text = "different words";
  if (flaw === "timing") f.after.items[0].node.duration = 46;
  expect(
    assessSpeechTextFrameResizeV4(f.before, f.after, f.observation).allowed,
    flaw,
  ).toBe(false);
});
it.each(["background", "border", "animation"])(
  "rejects resizing a frame with %s rather than treating its growth as empty padding",
  (flaw) => {
    const f = fixture();
    for (const d of [f.before, f.after]) {
      const node = child(d);
      if (flaw === "background") node.style!.backgroundColor = "#445566";
      if (flaw === "border")
        Object.assign(node.style!, { borderWidth: 1, borderColor: "#FFFFFF" });
      if (flaw === "animation")
        node.animations = [
          {
            kind: "keyframes",
            property: "opacity",
            frames: [
              { frame: 0, value: 1 },
              { frame: 20, value: 1 },
            ],
          },
        ];
    }
    expect(
      assessSpeechTextFrameResizeV4(f.before, f.after, f.observation).allowed,
      flaw,
    ).toBe(false);
  },
);
