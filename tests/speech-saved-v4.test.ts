import { expect, it } from "vitest";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";
import {
  selectSavedSpeechGrader,
  speechGraderModules,
  speechGraderModulesFor,
  moduleHashes,
  retainSpeechRegrade,
} from "../evals/speech-workflow/saved";
import { speechHash } from "../evals/speech-workflow/fixtures";

it("requires explicit v4 selection and keeps v2/v3 choices unchanged", () => {
  expect(selectSavedSpeechGrader([])).toBe("natural-speech-v2");
  expect(selectSavedSpeechGrader(["--grader-v2"])).toBe("natural-speech-v2");
  expect(selectSavedSpeechGrader(["--grader-v3"])).toBe("natural-speech-v3");
  expect(selectSavedSpeechGrader(["--grader-v4"])).toBe("natural-speech-v4");
  for (const other of ["--grader-v2", "--grader-v3"])
    expect(() => selectSavedSpeechGrader([other, "--grader-v4"])).toThrow(
      /one saved speech grader/,
    );
  expect(() => selectSavedSpeechGrader(["--grader-v5"])).toThrow(/Unsupported/);
});
it("adds both original-v3 and new-v4 provenance without changing older module sets", async () => {
  const v3 = "evals/speech-workflow/grade-v3.ts",
    v4 = "evals/speech-workflow/grade-v4.ts";
  expect(speechGraderModulesFor()).toEqual(speechGraderModules);
  expect(speechGraderModulesFor("natural-speech-v3")).toEqual([
    ...speechGraderModules,
    v3,
  ]);
  expect(speechGraderModulesFor("natural-speech-v4")).toEqual([
    ...speechGraderModules,
    v3,
    v4,
  ]);
  const previous = await moduleHashes("natural-speech-v3"),
    next = await moduleHashes("natural-speech-v4"),
    { [v4]: added, ...unchanged } = next;
  expect(unchanged).toEqual(previous);
  expect(added).toMatch(/^[a-f0-9]{64}$/);
  for (const file of [
    "evals/speech-workflow/grade.ts",
    "evals/speech-workflow/grade-v2.ts",
    v3,
  ])
    expect(speechHash(await fs.readFile(file))).toBe(
      speechHash(execFileSync("git", ["show", "HEAD:" + file])),
    );
});
it("retains distinct immutable v3/v4 sidecars and does not retroactively change original-v3 provenance", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "speech-v4-regrade-"));
  try {
    const git = (...args: string[]) =>
        execFileSync("git", ["-C", root, ...args], { encoding: "utf8" }).trim(),
      hashes: Record<string, string> = {};
    git("init", "-q");
    for (const file of speechGraderModulesFor("natural-speech-v4")) {
      await fs.mkdir(path.dirname(path.join(root, file)), { recursive: true });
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
    const commit = git("rev-parse", "HEAD"),
      base = {
        sourceCommit: commit,
        originalGradeVersion: "natural-speech-v3",
        originalHashes: { document: "exact-original", mp4: "exact-original" },
        storeHashes: { project: "exact-original" },
        providerRequests: 0,
        regeneratedAuthoring: 0,
      };
    const report3 = {
        ...base,
        version: "natural-speech-v3",
        moduleHashes: Object.fromEntries(
          speechGraderModulesFor("natural-speech-v3").map((m) => [
            m,
            hashes[m],
          ]),
        ),
        grade: { version: "natural-speech-v3", passed: false },
      },
      report4 = {
        ...base,
        version: "natural-speech-v4",
        moduleHashes: hashes,
        grade: { version: "natural-speech-v4", passed: true },
      };
    const file3 = path.join(root, "natural-speech-v3-turn-2.json"),
      file4 = path.join(root, "natural-speech-v4-turn-2.json");
    await retainSpeechRegrade(file3, report3, root);
    await retainSpeechRegrade(file4, report4, root);
    const bytes3 = await fs.readFile(file3, "utf8"),
      bytes4 = await fs.readFile(file4, "utf8");
    await retainSpeechRegrade(file3, report3, root);
    await retainSpeechRegrade(file4, report4, root);
    await expect(retainSpeechRegrade(file3, report4, root)).rejects.toThrow(
      /Immutable grader version/,
    );
    const module = "evals/speech-workflow/grade-v4.ts";
    await fs.writeFile(path.join(root, module), "changed v4 only\n");
    git("add", module);
    git(
      "-c",
      "user.name=Eval Test",
      "-c",
      "user.email=eval@example.invalid",
      "commit",
      "-qm",
      "v4 change",
    );
    await retainSpeechRegrade(
      file3,
      { ...report3, sourceCommit: git("rev-parse", "HEAD") },
      root,
    );
    await expect(
      retainSpeechRegrade(
        file4,
        {
          ...report4,
          sourceCommit: git("rev-parse", "HEAD"),
          moduleHashes: {
            ...hashes,
            [module]: speechHash(await fs.readFile(path.join(root, module))),
          },
        },
        root,
      ),
    ).rejects.toThrow(/criteria/);
    expect(await fs.readFile(file3, "utf8")).toBe(bytes3);
    expect(await fs.readFile(file4, "utf8")).toBe(bytes4);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
