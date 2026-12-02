import { completionCanonical, completionHash } from "./completion.js";
import type { AgentTool } from "./catalog.js";

export type EditDraftRef = { id: string; revision: number; hash: string };
export type EditDraftQuery = {
  itemIds?: string[];
  nodeIds?: string[];
  offset: number;
  limit: number;
};
export type EditDraftPorts = {
  inspect(
    edit: unknown,
    query: EditDraftQuery,
    signal: AbortSignal,
  ): Promise<unknown>;
};
export const EDIT_DRAFT_TOOL_NAMES = [
  "create_edit_draft",
  "patch_edit_draft",
  "inspect_edit_draft",
] as const;
export const ownedDraftPlanningGuide =
  "For a complex visual edit that needs an inspectable draft and rendered feedback, first call plan_edit_stages with native-valid completion requirements (captionPairs:[] for graphics-only work). The durable assembly phase supplies owned draft, preview and repair tools. Do not build a whole scene in planning. Simple edits can still use direct review/proposal without this workflow.";
export const ownedDraftAuthoringGuide =
  "Owned draft workspace: in the active durable assembly invocation, create_edit_draft once, then use its exact current draft reference to inspect_edit_draft, patch_edit_draft and review_edit({draft,requirements}). Keep the returned revision/hash; stale references fail. Inspect reads the candidate, not the original project. Patches splice command slots; append native set/clear/move commands to adjust valid existing draft nodes, or replace a malformed command slot. Invalid drafts remain patchable and never modify the project. Requirements still freeze at normal review. After successful review, request_project_preview({reviewed:true,...}) and inspect the actual pixels. The preview locks the reviewed command prefix: append only repair commands, then review_edit({draft,previewRepair:{mode:'append',requestId,receiptHash,issues}}). A successful correction consumes the existing single repair allowance and needs a second preview. Finish with propose_edit({reviewed:true,previewReport:{requestId,receiptHash,issues}}). Never recreate a draft to reset a review/preview claim. Simple edits may still use direct review without a draft.";

const obj = (v: unknown): v is Record<string, any> =>
  !!v && typeof v === "object" && !Array.isArray(v);
function fields(value: unknown, keys: string[]) {
  if (!obj(value) || Object.keys(value).some((key) => !keys.includes(key)))
    throw Error("Invalid draft tool fields.");
  return value;
}
function integer(v: unknown, max: number) {
  if (!Number.isSafeInteger(v) || (v as number) < 0 || (v as number) > max)
    throw Error("Invalid draft index/revision.");
  return v as number;
}
function summary(v: unknown) {
  if (typeof v !== "string" || !v.trim() || v.length > 4000)
    throw Error("Draft summary must contain 1–4000 characters.");
  return v;
}
function commands(v: unknown) {
  if (!Array.isArray(v) || v.length > 100)
    throw Error("A draft contains at most 100 model commands.");
  // Keep native-invalid JSON patchable; native compilation/review remains the authority.
  const copy = JSON.parse(JSON.stringify(v));
  if (new TextEncoder().encode(JSON.stringify(copy)).byteLength > 128 * 1024)
    throw Error("Draft command bytes exceed 128 KiB.");
  return copy as unknown[];
}
const refSchema = {
  type: "object",
  properties: {
    id: { type: "string" },
    revision: { type: "integer", minimum: 0 },
    hash: { type: "string" },
  },
  required: ["id", "revision", "hash"],
  additionalProperties: false,
};
const commandSchema = { type: "array", maxItems: 100, items: {} };
const objectSchema = (
  properties: Record<string, unknown>,
  required: string[],
) => ({ type: "object", properties, required, additionalProperties: false });
const draftSummarySchema = { type: "string", minLength: 1, maxLength: 4000 };
type Draft = { ref: EditDraftRef; summary: string; commands: unknown[] };
type ReplayMessage = {
  role?: string;
  content?: unknown;
  tool_call_id?: string;
  tool_calls?: Array<{
    id: string;
    function: { name: string; arguments: string };
  }>;
};

class Workspace {
  draft?: Draft;
  prefixLength?: number;
  previewStarted = false;
  reviewedHash?: string;
  reviewedReceiptHash?: string;
  previewedHash?: string;
  repairClaimed = false;
  constructor(readonly snapshotHash: string) {}
  assertRef(raw: unknown) {
    const r = fields(raw, ["id", "revision", "hash"]);
    integer(r.revision, 100000);
    if (
      !this.draft ||
      completionCanonical(r) !== completionCanonical(this.draft.ref)
    )
      throw Error(
        "Draft reference is stale or not owned by this invocation. Inspect with the latest returned reference.",
      );
    return this.draft;
  }
  async next(
    summary: string,
    list: unknown[],
    revision: number,
  ): Promise<Draft> {
    const edit = { outcome: "proposal", summary, commands: commands(list) };
    return {
      ref: {
        id:
          "draft:" +
          (await completionHash({ snapshotHash: this.snapshotHash })).slice(7),
        revision,
        hash: await completionHash({
          snapshotHash: this.snapshotHash,
          revision,
          edit,
        }),
      },
      summary,
      commands: edit.commands,
    };
  }
  private mutating = false;
  async mutate(name: string, args: unknown) {
    if (this.mutating)
      throw Error(
        "A draft mutation is already in flight; re-read its current revision before patching.",
      );
    this.mutating = true;
    try {
      if (this.repairClaimed)
        throw Error(
          "The single successful preview correction is already claimed. Inspect the second preview and finalize its reviewed result.",
        );
      if (name === "create_edit_draft") {
        const a = fields(args, ["summary", "commands"]);
        if (this.draft || this.previewStarted)
          throw Error(
            "This invocation already owns a draft or preview. Patch the existing draft; creating a new one cannot reset review or preview state.",
          );
        this.draft = await this.next(
          summary(a.summary),
          commands(a.commands),
          0,
        );
      } else {
        const a = fields(args, ["draft", "changes", "summary"]),
          current = this.assertRef(a.draft);
        if (
          !Array.isArray(a.changes) ||
          !a.changes.length ||
          a.changes.length > 24
        )
          throw Error("Supply 1–24 bounded command splices.");
        const list = structuredClone(current.commands);
        for (const raw of a.changes) {
          const change = fields(raw, ["index", "deleteCount", "commands"]),
            index = integer(change.index, list.length),
            count = integer(change.deleteCount, list.length - index);
          if (this.prefixLength !== undefined && index < this.prefixLength)
            throw Error(
              "An owned preview locks the reviewed command prefix. Edit only the appended repair tail.",
            );
          list.splice(index, count, ...commands(change.commands));
        }
        this.draft = await this.next(
          a.summary === undefined ? current.summary : summary(a.summary),
          list,
          current.ref.revision + 1,
        );
      }
      this.reviewedHash = undefined;
      this.reviewedReceiptHash = undefined;
      this.previewedHash = undefined;
      return this.observation();
    } finally {
      this.mutating = false;
    }
  }
  observation() {
    const d = this.draft!;
    return {
      version: 1,
      snapshotHash: this.snapshotHash,
      draft: structuredClone(d.ref),
      commandCount: d.commands.length,
      summary: d.summary,
      reviewed: this.reviewedHash === d.ref.hash,
      previewed: this.previewedHash === d.ref.hash,
      prefixLocked: this.prefixLength ?? null,
      repairClaimed: this.repairClaimed,
    };
  }
  edit() {
    if (!this.draft) throw Error("Create an owned draft first.");
    return {
      outcome: "proposal",
      summary: this.draft.summary,
      commands: structuredClone(this.draft.commands),
    };
  }
  review(raw: unknown) {
    const a = fields(raw, ["draft", "edit", "requirements", "previewRepair"]);
    if (a.draft === undefined) {
      if (this.draft)
        throw Error(
          "Review the owned draft by its latest reference; a raw edit cannot bypass its state.",
        );
      return a;
    }
    if (a.edit !== undefined)
      throw Error("Supply exactly one of draft or edit.");
    const d = this.assertRef(a.draft);
    if (
      this.prefixLength !== undefined &&
      (!obj(a.previewRepair) || a.previewRepair.mode !== "append")
    )
      throw Error(
        "After preview, review the appended tail with previewRepair.mode:'append' and the owned receipt.",
      );
    if (this.prefixLength === undefined && a.previewRepair !== undefined)
      throw Error("This draft has no owned preview basis for correction.");
    const { draft: _draft, ...rest } = a;
    return {
      ...rest,
      edit: {
        outcome: "proposal",
        summary: d.summary,
        commands: structuredClone(
          this.prefixLength === undefined
            ? d.commands
            : d.commands.slice(this.prefixLength),
        ),
      },
    };
  }
  reviewed(value: unknown, draftReview: boolean) {
    this.reviewedHash = undefined;
    this.reviewedReceiptHash = undefined;
    this.previewedHash = undefined;
    if (obj(value) && obj(value.completionPreflight)) {
      if (value.completionPreflight.previewRepair) this.repairClaimed = true;
      if (
        draftReview &&
        value.completionPreflight.status === "passed" &&
        this.draft
      ) {
        this.reviewedHash = this.draft.ref.hash;
        this.reviewedReceiptHash =
          value.completionPreflight.receipt?.receiptHash;
      }
    }
  }
  preview() {
    this.previewStarted = true;
    if (this.draft) {
      this.prefixLength ??= this.draft.commands.length;
      this.previewedHash = this.draft.ref.hash;
    }
  }
}

/** Rebuild only from completed, checkpoint-owned tool observations. No effects,
 * model calls or rendering occur during replay. Returned review arguments are a
 * private recovery projection; original checkpoint/provider bytes never change. */
async function restore(
  messages: readonly unknown[],
  workspace: Workspace,
): Promise<unknown[]> {
  const result = structuredClone(messages) as ReplayMessage[],
    calls = new Map<
      string,
      {
        name: string;
        args: string;
        call: { id: string; function: { name: string; arguments: string } };
      }
    >();
  for (const message of result) {
    if (message.role === "assistant")
      for (const call of message.tool_calls ?? [])
        calls.set(call.id, {
          name: call.function.name,
          args: call.function.arguments,
          call,
        });
    if (
      message.role !== "tool" ||
      typeof message.content !== "string" ||
      !message.tool_call_id
    )
      continue;
    const found = calls.get(message.tool_call_id);
    if (!found) continue;
    const value: unknown = JSON.parse(message.content);
    if (
      (found.name === "create_edit_draft" ||
        found.name === "patch_edit_draft") &&
      obj(value) &&
      obj(value.draftWorkspace)
    ) {
      const expected = await workspace.mutate(
        found.name,
        JSON.parse(found.args),
      );
      if (
        completionCanonical(value.draftWorkspace) !==
        completionCanonical(expected)
      )
        throw Error(
          "Saved draft mutation does not match its checkpoint-owned command and snapshot.",
        );
    }
    if (found.name === "review_edit") {
      let args: unknown;
      try {
        args = JSON.parse(found.args);
      } catch {
        args = undefined;
      }
      const draftReview = obj(args) && args.draft !== undefined;
      if (draftReview && obj(value) && obj(value.completionPreflight))
        found.call.function.arguments = JSON.stringify(workspace.review(args));
      workspace.reviewed(value, draftReview);
    }
    if (
      found.name === "request_project_preview" &&
      obj(value) &&
      !("error" in value)
    ) {
      const args = JSON.parse(found.args);
      if (
        workspace.draft &&
        (workspace.reviewedHash !== workspace.draft.ref.hash ||
          !obj(args) ||
          args.reviewed !== true)
      )
        throw Error(
          "Saved preview does not match the latest owned draft review.",
        );
      workspace.preview();
    }
  }
  return result;
}
export async function restoreEditDraftMessages(
  messages: readonly unknown[],
  snapshotHash: string,
): Promise<unknown[]> {
  return restore(messages, new Workspace(snapshotHash));
}

/** Manual recovery must not select an older passing artifact after a draft edit.
 * This proves only the current native review, never visual/model acceptance. */
export async function assertEditDraftRecoveryReceipt(
  messages: readonly unknown[],
  snapshotHash: string,
  receiptHash: string,
): Promise<void> {
  const workspace = new Workspace(snapshotHash);
  await restore(messages, workspace);
  const pending = new Map<string, string>();
  let hasDraftCall = false;
  for (const raw of messages) {
    const message = raw as ReplayMessage;
    if (message?.role === "assistant")
      for (const call of message.tool_calls ?? []) {
        if (
          ["create_edit_draft", "patch_edit_draft"].includes(call.function.name)
        )
          hasDraftCall = true;
        if (
          ["create_edit_draft", "patch_edit_draft", "review_edit"].includes(
            call.function.name,
          )
        )
          pending.set(call.id, call.function.name);
      }
    if (message?.role === "tool" && message.tool_call_id)
      pending.delete(message.tool_call_id);
  }
  if (hasDraftCall && pending.size)
    throw Error(
      "A draft mutation or review is pending; reconcile its checkpoint before recovery.",
    );
  if (
    workspace.draft &&
    (workspace.reviewedHash !== workspace.draft.ref.hash ||
      workspace.reviewedReceiptHash !== receiptHash)
  )
    throw Error(
      "The owned draft changed after this review. Review its current revision before recovery.",
    );
}

export function attachEditDraftWorkspace<T>(input: {
  tools: AgentTool<T>[];
  snapshotHash: string;
  ports: EditDraftPorts;
  invalidateReview(): void;
  repairClaimed(): boolean;
}) {
  let workspace = new Workspace(input.snapshotHash);
  const clearReview = () => {
    workspace.reviewedHash = undefined;
    workspace.reviewedReceiptHash = undefined;
    workspace.previewedHash = undefined;
    input.invalidateReview();
  };
  const tools = input.tools.map((tool) => {
    if (tool.name === "review_edit")
      return {
        ...tool,
        description:
          tool.description +
          " Alternatively use {draft:{id,revision,hash},requirements?} to review the complete owned draft without retransmitting its commands. Post-preview draft repair requires previewRepair.mode:'append'.",
        parameters: {
          ...tool.parameters,
          properties: {
            ...(tool.parameters as any).properties,
            draft: refSchema,
          },
          required: [],
          oneOf: [
            { required: ["edit"], not: { required: ["draft"] } },
            { required: ["draft"], not: { required: ["edit"] } },
          ],
        },
        execute: async (args: unknown, signal: AbortSignal) => {
          signal.throwIfAborted();
          clearReview();
          const expanded = workspace.review(args);
          const result = await tool.execute(expanded, signal);
          workspace.reviewed(
            result.kind === "observation" ? result.value : undefined,
            obj(args) && args.draft !== undefined,
          );
          return result;
        },
      };
    if (tool.name === "request_project_preview")
      return {
        ...tool,
        execute: async (args: unknown, signal: AbortSignal) => {
          if (
            workspace.draft &&
            (workspace.reviewedHash !== workspace.draft.ref.hash ||
              !obj(args) ||
              args.reviewed !== true)
          )
            throw Error(
              "Preview the latest successful owned draft review using reviewed:true.",
            );
          const result = await tool.execute(args, signal);
          if (
            result.kind === "waiting" ||
            (result.kind === "observation" &&
              obj(result.value) &&
              !("error" in result.value))
          )
            workspace.preview();
          return result;
        },
      };
    if (tool.name === "propose_edit")
      return {
        ...tool,
        execute: async (args: unknown, signal: AbortSignal) => {
          if (
            workspace.draft &&
            (workspace.reviewedHash !== workspace.draft.ref.hash ||
              workspace.previewedHash !== workspace.draft.ref.hash ||
              !obj(args) ||
              args.reviewed !== true ||
              !args.previewReport)
          )
            throw Error(
              "Finalize only the latest reviewed and previewed draft, with reviewed:true and its owned previewReport.",
            );
          return tool.execute(args, signal);
        },
      };
    return tool;
  });
  const mutable = (
    name: string,
    description: string,
    parameters: Record<string, unknown>,
  ): AgentTool<T> => ({
    name,
    description,
    parameters,
    effect: "read",
    execute: async (args, signal) => {
      signal.throwIfAborted();
      if (input.repairClaimed()) workspace.repairClaimed = true;
      const value = await workspace.mutate(name, args);
      input.invalidateReview();
      return {
        kind: "observation",
        pinned: true,
        value: { draftWorkspace: value },
      };
    },
  });
  tools.push(
    mutable(
      "create_edit_draft",
      "Create this invocation's single owned command draft without changing the project. Native-invalid commands remain patchable. Returns compact draft identity/revision/hash; use it for patch, inspection and review.",
      objectSchema({ summary: draftSummarySchema, commands: commandSchema }, [
        "summary",
        "commands",
      ]),
    ),
  );
  tools.push(
    mutable(
      "patch_edit_draft",
      "Patch command slots against the exact owned draft revision/hash. Splices run in order; append native commands at commandCount to change existing candidate nodes. Replacing a malformed command retains other work. After preview the reviewed prefix is immutable; only the unclaimed repair tail can change. No project is written.",
      objectSchema(
        {
          draft: refSchema,
          summary: draftSummarySchema,
          changes: {
            type: "array",
            minItems: 1,
            maxItems: 24,
            items: objectSchema(
              {
                index: { type: "integer", minimum: 0 },
                deleteCount: { type: "integer", minimum: 0 },
                commands: commandSchema,
              },
              ["index", "deleteCount", "commands"],
            ),
          },
        },
        ["draft", "changes"],
      ),
    ),
  );
  tools.push({
    name: "inspect_edit_draft",
    effect: "read",
    description:
      "Inspect the current owned draft (not the original project). Returns candidate identity and bounded coverage, or native diagnostics with bounded raw command slots when compilation fails. It never counts as a successful completion review.",
    parameters: objectSchema(
      {
        draft: refSchema,
        itemIds: { type: "array", maxItems: 12, items: { type: "string" } },
        nodeIds: { type: "array", maxItems: 24, items: { type: "string" } },
        offset: { type: "integer", minimum: 0 },
        limit: { type: "integer", minimum: 1, maximum: 12 },
      },
      ["draft"],
    ),
    execute: async (args, signal) => {
      signal.throwIfAborted();
      const a = fields(args, [
          "draft",
          "itemIds",
          "nodeIds",
          "offset",
          "limit",
        ]),
        d = workspace.assertRef(a.draft),
        offset = a.offset === undefined ? 0 : integer(a.offset, 100000),
        limit = a.limit === undefined ? 6 : integer(a.limit, 12);
      if (
        limit < 1 ||
        ["itemIds", "nodeIds"].some(
          (key) =>
            a[key] !== undefined &&
            (!Array.isArray(a[key]) ||
              a[key].length > (key === "itemIds" ? 12 : 24) ||
              a[key].some((x: unknown) => typeof x !== "string")),
        )
      )
        throw Error("Invalid bounded draft inspection query.");
      let inspection: unknown;
      try {
        inspection = await input.ports.inspect(
          workspace.edit(),
          {
            offset,
            limit,
            ...(a.itemIds ? { itemIds: a.itemIds } : {}),
            ...(a.nodeIds ? { nodeIds: a.nodeIds } : {}),
          },
          signal,
        );
      } catch (error) {
        const slots: Array<Record<string, unknown>> = [];
        let bytes = 0,
          omitted = 0;
        for (const [index, command] of d.commands
          .slice(offset, offset + limit)
          .entries()) {
          const over =
            new TextEncoder().encode(JSON.stringify(command)).byteLength >
            12000;
          const slot = {
            index: offset + index,
            ...(over
              ? {
                  omitted: true,
                  reason:
                    "Command exceeds the 12000-byte inspection slot; replace this slot with a bounded command.",
                }
              : { command }),
          };
          const size = new TextEncoder().encode(
            JSON.stringify(slot),
          ).byteLength;
          if (bytes + size > 24000) break;
          slots.push(slot);
          bytes += size;
          if (over) omitted++;
        }
        inspection = {
          status: "invalid",
          diagnostics: [
            String(error instanceof Error ? error.message : error).slice(
              0,
              2000,
            ),
          ],
          commands: slots,
          coverage: {
            total: d.commands.length,
            offset,
            returned: slots.length,
            omitted,
            complete:
              offset === 0 && slots.length === d.commands.length && !omitted,
            nextOffset:
              offset + slots.length < d.commands.length
                ? offset + slots.length
                : null,
          },
        };
      }
      return {
        kind: "observation",
        value: { draftWorkspace: workspace.observation(), inspection },
      };
    },
  });
  return {
    tools,
    resolveEditDraft: (ref: EditDraftRef) => { workspace.assertRef(ref); return workspace.edit(); },
    restoreDraftWorkspace: async (messages: readonly unknown[]) => {
      const next = new Workspace(input.snapshotHash);
      const projected = await restore(messages, next);
      workspace = next;
      return projected;
    },
  };
}
