import { expect, it } from "vitest";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";
import {
  assertSpeechRegradeCheckScope,
  selectSavedSpeechGrader,
  speechGraderModules,
  speechGraderModulesFor,
  moduleHashes,
  retainSpeechRegrade,
} from "../evals/speech-workflow/saved";
import { speechHash } from "../evals/speech-workflow/fixtures";

it("keeps v2 the default and requires an explicit, unambiguous v3 selection", () => {
  expect(selectSavedSpeechGrader([])).toBe("natural-speech-v2");
  expect(selectSavedSpeechGrader(["--grader-v2"])).toBe("natural-speech-v2");
  expect(selectSavedSpeechGrader(["--grader-v3"])).toBe("natural-speech-v3");
  expect(() => selectSavedSpeechGrader(["--grader-v2", "--grader-v3"])).toThrow(
    /one saved speech grader/,
  );
  expect(() => selectSavedSpeechGrader(["--grader-v5"])).toThrow(/Unsupported/);
});
it("adds the v3 implementation to provenance only for v3", async () => {
  expect(speechGraderModulesFor()).toEqual(speechGraderModules);
  expect(speechGraderModulesFor()).not.toContain(
    "evals/speech-workflow/grade-v3.ts",
  );
  expect(speechGraderModulesFor("natural-speech-v3")).toEqual([
    ...speechGraderModules,
    "evals/speech-workflow/grade-v3.ts",
  ]);
  const old = await moduleHashes(),
    next = await moduleHashes("natural-speech-v3"),
    { ["evals/speech-workflow/grade-v3.ts"]: v3, ...rest } = next;
  expect(rest).toEqual(old);
  expect(v3).toMatch(/^[a-f0-9]{64}$/);
});
function assessments() {
  const old = {
    checks: [
      {
        id: "source-pixels-before-placement",
        passed: false,
        detail: "fresh required",
      },
      {
        id: "callout-only-size-color:Name",
        passed: false,
        detail: "extra height",
      },
      { id: "manual-caption-preserved", passed: true, detail: "exact" },
      {
        id: "owned-final-preview",
        passed: true,
        detail: "owned current pixels",
      },
    ],
  };
  const next = structuredClone(old) as any;
  next.checks[0] = {
    ...next.checks[0],
    passed: true,
    detail: "bound prior source proof",
  };
  next.checks[1] = {
    ...next.checks[1],
    passed: true,
    detail: {
      rule: "proportional-unpainted-text-frame-v1",
      baselineShift: 3.3,
    },
  };
  next.resizePolicy = [{ changed: true }];
  next.checks.push({
    id: "resized-callout-layout",
    passed: true,
    detail: "extra strict layout audit",
  });
  return { old, next };
}
it("permits only v3's specified interpretation changes and stronger resized-layout check", () => {
  const { old, next } = assessments();
  expect(() =>
    assertSpeechRegradeCheckScope(
      old,
      next,
      [{ text: "Name" }],
      "natural-speech-v3",
    ),
  ).not.toThrow();
  expect(() =>
    assertSpeechRegradeCheckScope(old, next, [{ text: "Name" }]),
  ).toThrow();
  const v2 = structuredClone(old);
  v2.checks[0] = { ...v2.checks[0], passed: true, detail: "reuse" };
  expect(() =>
    assertSpeechRegradeCheckScope(old, v2, [{ text: "Name" }]),
  ).not.toThrow();
});
it.each([
  "manual",
  "preview",
  "deleted",
  "duplicate",
  "unrelated-addition",
  "undeclared-callout",
  "unexplained-resize",
])("rejects unrelated or hidden regrade changes: %s", (flaw) => {
  const { old, next } = assessments();
  if (flaw === "manual") next.checks[2].passed = false;
  if (flaw === "preview") next.checks[3].detail = "different preview rule";
  if (flaw === "deleted") next.checks.splice(2, 1);
  if (flaw === "duplicate") next.checks.push(next.checks[2]);
  if (flaw === "unrelated-addition")
    next.checks.push({ id: "other-new-rule", passed: true });
  if (flaw === "unexplained-resize") next.resizePolicy = [];
  expect(() =>
    assertSpeechRegradeCheckScope(
      old,
      next,
      [{ text: flaw === "undeclared-callout" ? "Other" : "Name" }],
      "natural-speech-v3",
    ),
  ).toThrow();
});
it.each(["natural-speech-v2", "natural-speech-v3"] as const)(
  "retains %s sidecars across utility-only commits and protects historical criteria",
  async (version) => {
    const root = await fs.mkdtemp(
      path.join(os.tmpdir(), "speech-versioned-regrade-"),
    );
    try {
      const git = (...args: string[]) =>
        execFileSync("git", ["-C", root, ...args], { encoding: "utf8" }).trim();
      git("init", "-q");
      const hashes: Record<string, string> = {};
      for (const file of speechGraderModulesFor(version)) {
        await fs.mkdir(path.dirname(path.join(root, file)), {
          recursive: true,
        });
        await fs.writeFile(path.join(root, file), "original " + file + "\n");
        hashes[file] = speechHash(await fs.readFile(path.join(root, file)));
      }
      git("add", ".");
      git(
        "-c",
        "user.name=Eval Test",
        "-c",
        "user.email=eval@example.invalid",
        "commit",
        "-qm",
        "original",
      );
      const file = path.join(root, version + "-turn-2.json"),
        report = {
          version,
          sourceCommit: git("rev-parse", "HEAD"),
          moduleHashes: hashes,
          originalHashes: { document: "unchanged", mp4: "unchanged" },
          storeHashes: { project: "unchanged" },
          grade: { version, passed: true, detail: { optional: undefined } },
        };
      await retainSpeechRegrade(file, report, root);
      const bytes = await fs.readFile(file, "utf8");
      const utility = "evals/speech-workflow/saved.ts";
      await fs.writeFile(path.join(root, utility), "new utility only\n");
      git("add", utility);
      git(
        "-c",
        "user.name=Eval Test",
        "-c",
        "user.email=eval@example.invalid",
        "commit",
        "-qm",
        "utility",
      );
      const repeated = {
        ...report,
        sourceCommit: git("rev-parse", "HEAD"),
        moduleHashes: {
          ...hashes,
          [utility]: speechHash(await fs.readFile(path.join(root, utility))),
        },
      };
      await retainSpeechRegrade(file, repeated, root);
      expect(await fs.readFile(file, "utf8")).toBe(bytes);
      await expect(
        retainSpeechRegrade(
          file,
          { ...repeated, storeHashes: { project: "mutated" } },
          root,
        ),
      ).rejects.toThrow(/differs/);
      const criterion =
        version === "natural-speech-v3"
          ? "evals/speech-workflow/grade-v3.ts"
          : "evals/speech-workflow/grade-v2.ts";
      await expect(
        retainSpeechRegrade(
          file,
          {
            ...repeated,
            moduleHashes: {
              ...repeated.moduleHashes,
              [criterion]: "f".repeat(64),
            },
          },
          root,
        ),
      ).rejects.toThrow(/criteria/);
      expect(await fs.readFile(file, "utf8")).toBe(bytes);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  },
);
it("refuses a v3 sidecar without v3 module provenance before writing it", async () => {
  const root = await fs.mkdtemp(
    path.join(os.tmpdir(), "speech-v3-missing-module-"),
  );
  try {
    const file = path.join(root, "natural-speech-v3-turn-1.json");
    await expect(
      retainSpeechRegrade(
        file,
        {
          version: "natural-speech-v3",
          moduleHashes: Object.fromEntries(
            speechGraderModules.map((m) => [m, "a".repeat(64)]),
          ),
        },
        root,
      ),
    ).rejects.toThrow(/module set/);
    await expect(fs.access(file)).rejects.toThrow();
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
