import { it, expect } from "vitest";
import {
  createVideoProjectDocument,
  parseVideoProjectDocument,
} from "../packages/core/src/lib/video-project/document";
import { auditSettledChartReading } from "../evals/chart-workflow/settled-reading";
import { observeChart } from "../evals/chart-workflow/grade";
import { chartBrief } from "../evals/chart-workflow/fixtures";
function fixture(lineEnd = 90, svg = false) {
  const d = createVideoProjectDocument({
      width: 960,
      height: 540,
      fps: 30,
      durationInFrames: 240,
      backgroundColor: "#101820",
    }),
    children: any[] = [];
  const text = (
    id: string,
    value: string,
    left: number,
    top: number,
    width = 80,
  ) => ({
    id,
    type: "text",
    text: value,
    style: {
      position: "absolute",
      left,
      top,
      width,
      height: 28,
      fontSize: 20,
      lineHeight: 1.1,
      color: "#fff",
    },
  });
  children.push(
    text("title", "Weekly signups", 50, 30, 800),
    text("unit", "Signups (thousands)", 50, 70, 800),
  );
  const xs = [190, 360, 530, 700],
    scale = 6.5,
    points = chartBrief.values.map((v, i) => ({
      x: i / 3,
      y: 1 - (v * scale) / 260,
    }));
  chartBrief.values.forEach((value, i) => {
    const height = value * scale;
    children.push(
      {
        id: "column" + i,
        type: "shape",
        shape: { kind: "rect" },
        style: {
          position: "absolute",
          left: xs[i] - 35,
          top: 380 - height,
          width: 70,
          height,
          fill: "#dc845b",
        },
        animations: [
          {
            kind: "keyframes",
            property: "height",
            frames: [
              { frame: 0, value: 0 },
              { frame: 24, value: height },
            ],
          },
          {
            kind: "keyframes",
            property: "top",
            frames: [
              { frame: 0, value: 380 },
              { frame: 24, value: 380 - height },
            ],
          },
        ],
      },
      text("category" + i, "W" + (i + 1), xs[i] - 40, 396),
      text("value" + i, String(value), xs[i] - 40, 380 - height - 34),
    );
  });
  const geometry = svg
    ? {
        kind: "path",
        d: points
          .map((p, i) => (i ? "L" : "M") + p.x * 510 + " " + p.y * 260)
          .join(" "),
        viewBox: { x: 0, y: 0, width: 510, height: 260 },
      }
    : { kind: "polyline", points };
  children.push({
    id: "line-window",
    type: "div",
    from: 0,
    duration: 240,
    style: {
      position: "absolute",
      left: "0px",
      top: "0%",
      width: 720,
      height: 540,
      overflow: "hidden",
    },
    animations: [
      {
        kind: "keyframes",
        property: "width",
        frames: [
          { frame: 0, value: 0 },
          { frame: lineEnd, value: 720 },
        ],
      },
    ],
    children: [
      {
        id: "data-path",
        type: "shape",
        shape: geometry,
        style: {
          position: "absolute",
          left: "190px",
          top: "120px",
          width: "510px",
          height: "260px",
          stroke: "#86dad6",
          strokeWidth: 3,
        },
      },
    ],
  });
  d.items = [
    {
      id: "chart",
      name: "Chart",
      trackId: "visual",
      node: {
        id: "chart",
        type: "div",
        from: 0,
        duration: 240,
        style: { position: "absolute", inset: 0 },
        children,
      },
    },
  ];
  return parseVideoProjectDocument(d);
}
it("passes complete static final presentations with native CSS and editable SVG paths", () => {
  for (const svg of [false, true]) {
    const result = auditSettledChartReading(fixture(90, svg));
    expect(result.passed, JSON.stringify(result)).toBe(true);
    expect(result.detail.checkedFrames).toBe(60);
  }
});
it("rejects a late line reveal even when every bar settled much earlier", () => {
  const d = fixture(220);
  expect(observeChart(d, chartBrief).settleFrame).toBeLessThan(180);
  const result = auditSettledChartReading(d);
  expect(result.passed).toBe(false);
  expect(Number(result.detail.changedFrameCount)).toBeGreaterThan(0);
});
it("includes text paint and visibility in the complete final reading hold", () => {
  const d = fixture();
  d.items[0].node.children![0].animations = [
    {
      kind: "keyframes",
      property: "opacity",
      frames: [
        { frame: 0, value: 0 },
        { frame: 220, value: 0 },
        { frame: 239, value: 1 },
      ],
    },
  ];
  expect(auditSettledChartReading(d).passed).toBe(false);
});
it("requires the full bounded interval rather than silently sampling a shorter hold", () => {
  const d = fixture();
  d.format.durationInFrames = 30;
  expect(auditSettledChartReading(d).passed).toBe(false);
  expect(auditSettledChartReading(fixture(), 20).detail.coverage).toBe(
    "insufficient-or-out-of-bounds",
  );
});
