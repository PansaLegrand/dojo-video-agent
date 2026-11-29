import { restoreEditDraftMessages } from "./draft-workspace.js";

const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

/** A fresh stage attempt cannot reset an earlier attempt's preview/repair basis.
 * Hosts call this only for prior attempts, never the checkpoint being resumed.
 * This is a fail-closed boundary, not a claim that preview pixels were inspected. */
export async function assertFreshDraftInvocation(
  priorMessages: readonly unknown[],
  snapshotHash: string,
): Promise<void> {
  const messages = await restoreEditDraftMessages(priorMessages, snapshotHash);
  const pending = new Set<string>();
  let accepted = false;
  for (const message of messages) {
    if (!object(message)) continue;
    if (message.role === "assistant" && Array.isArray(message.tool_calls)) {
      for (const call of message.tool_calls) {
        if (object(call) && typeof call.id === "string" && object(call.function) &&
          call.function.name === "request_project_preview") pending.add(call.id);
      }
    }
    if (message.role === "tool" && typeof message.tool_call_id === "string" &&
      pending.has(message.tool_call_id) && typeof message.content === "string") {
      const value: unknown = JSON.parse(message.content);
      // Explicit tool rejection did not accept a preview. Unknown output or an
      // unanswered host wait must retain the fence.
      if (object(value)) {
        pending.delete(message.tool_call_id);
        if (!("error" in value)) accepted = true;
      }
    }
  }
  if (accepted || pending.size)
    throw new Error("An earlier stage attempt owns a preview basis. Resume that saved attempt; a fresh draft cannot reset its preview correction allowance.");
}
