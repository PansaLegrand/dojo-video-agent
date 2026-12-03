import { expect, it } from "vitest";
import {
  sourceClockFrameAtMs,
  sourceClockMsAtFrame,
  type SourceClockWindow,
} from "@dojo-video/agent-kit";

const plain: SourceClockWindow = { startMs: 0, endMs: 10000, rate: 1, from: 0 };
it("converts source milliseconds using explicit floor/ceil frame boundaries", () => {
  expect(sourceClockFrameAtMs(plain, 30, 5360, "floor")).toBe(160);
  expect(sourceClockFrameAtMs(plain, 30, 5360, "ceil")).toBe(161);
  expect(sourceClockMsAtFrame(plain, 30, 160)).toBeCloseTo(
    5333.333333333333,
    9,
  );
  expect(sourceClockMsAtFrame(plain, 30, 161)).toBeCloseTo(
    5366.666666666667,
    9,
  );
});
it("includes timeline/source offsets and non-30fps playback rate without implicit clamping", () => {
  const window: SourceClockWindow = {
    startMs: 2000,
    endMs: 20000,
    rate: 1.5,
    from: 12,
  };
  expect(sourceClockFrameAtMs(window, 24, 3040, "floor")).toBe(28);
  expect(sourceClockFrameAtMs(window, 24, 3040, "ceil")).toBe(29);
  expect(sourceClockMsAtFrame(window, 24, 28)).toBe(3000);
  expect(sourceClockMsAtFrame(window, 24, 29)).toBe(3062.5);
  expect(sourceClockFrameAtMs(window, 24, 1000, "floor")).toBe(-4);
  expect(sourceClockMsAtFrame(window, 24, 0)).toBe(1250);
});
it("retains the existing tiny floating-point frame-boundary tolerance", () => {
  for (const sourceMs of [1000 - 1e-9, 1000, 1000 + 1e-9]) {
    expect(sourceClockFrameAtMs(plain, 30, sourceMs, "floor")).toBe(30);
    expect(sourceClockFrameAtMs(plain, 30, sourceMs, "ceil")).toBe(30);
  }
  expect(sourceClockFrameAtMs(plain, 30, 1000.01, "floor")).toBe(30);
  expect(sourceClockFrameAtMs(plain, 30, 1000.01, "ceil")).toBe(31);
});
