import type { AgentTool } from "./catalog.js";
import type { EditDraftRef } from "./draft-workspace.js";
export type SharedChartPorts = {
  requiresPreview?(edit: unknown, signal: AbortSignal): Promise<boolean>;
  prepare(
    input: unknown,
    edit: unknown | undefined,
    signal: AbortSignal,
  ): Promise<unknown>;
  inspect(
    input: unknown,
    edit: unknown | undefined,
    signal: AbortSignal,
  ): Promise<unknown>;
  update(
    input: unknown,
    edit: unknown | undefined,
    signal: AbortSignal,
  ): Promise<unknown>;
};
export const SHARED_CHART_TOOL_NAMES = [
  "prepare_chart",
  "inspect_chart",
  "prepare_chart_update",
] as const;
export const sharedChartPreviewGuide =
  "Chart preview policy: creating a shared chart or changing its marks, line, geometry, scale or reveal requires an owned preview before finishing. In planning, first use plan_edit_stages with supported frozen outcomes and captionPairs:[] for graphics. In assembly review the exact candidate, request_project_preview({reviewed:true,...}), inspect the returned pixels, then propose_edit({reviewed:true,previewReport:{requestId,receiptHash,issues}}). A supplied draft is optional, but preview evidence is mandatory for these visual changes. Category/title text or text-color-only edits may still use direct review.";
export const sharedChartAuthoringGuide =
  "For a bar-plus-line chart, use prepare_chart with one explicit data/domain/unit model; its shared geometry and stable keys keep marks and labels aligned. Plan complex visual work before assembly, then put every prepared command into the owned draft and inspect the actual preview. Do not redraw its line points or overlay a second chart macro. Plan supported outcome checks against the chosen chart item ID; do not invent pixel coordinates before preparation. Generated role IDs are itemId-bar-key, itemId-marker-key, itemId-label-key and itemId-value-key. The unit appears in itemId-domain as min – max (unit), not as a separate unit node; an optional title appears in itemId-title. After preparation inspect the actual roles/data and verify the rendered result against every requested fact. For follow-ups first inspect_chart: stable keys differ from editable display labels. Use prepare_chart_update for a requested key highlight or bar reveal retiming; it preserves existing labels, colors outside the highlighted marks, data, IDs, and unrelated edits. These tools prepare commands only. Pass draft when working on the current draft (including draft format changes), and append returned commands before review. Highlighting must keep the connecting line visible against the bar and background. Omit highlightColor for a host-checked contrasting choice; reusing the line color for the bar can hide the data line. Never replace an existing chart just to highlight one value or slow its entrance.";
const text = { type: "string", minLength: 1, maxLength: 191 },
  frame = { type: "integer", minimum: 0 },
  draft = {
    type: "object",
    properties: { id: text, revision: frame, hash: text },
    required: ["id", "revision", "hash"],
    additionalProperties: false,
  };
const object = (properties: Record<string, unknown>, required: string[]) => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});
const chartId = { ...text, maxLength: 120 };
const color = {
  type: "string",
  minLength: 1,
  maxLength: 128,
  description: "A supported native color value, such as #86DAD6.",
};
const palette = object(
  Object.fromEntries(
    ["background", "text", "bars", "line", "axis"].map((k) => [k, color]),
  ),
  [],
);
export function chartTools<T>(
  ports: SharedChartPorts,
  assembly: boolean,
  resolveDraft?: (ref: EditDraftRef) => unknown,
): AgentTool<T>[] {
  const tool = (
    name: string,
    description: string,
    parameters: Record<string, unknown>,
    action: SharedChartPorts["prepare"],
  ): AgentTool<T> => ({
    name,
    description,
    parameters,
    effect: "read",
    execute: async (raw, signal) => {
      signal.throwIfAborted();
      if (!raw || typeof raw !== "object" || Array.isArray(raw))
        throw Error("Chart input must be an object.");
      const { draft: ref, ...input } = raw as Record<string, unknown>;
      if (ref !== undefined && !resolveDraft)
        throw Error("An owned draft is not available in this phase.");
      const edit =
        ref === undefined ? undefined : resolveDraft!(ref as EditDraftRef);
      return { kind: "observation", value: await action(input, edit, signal) };
    },
  });
  const result = [
    tool(
      "inspect_chart",
      "Read a recognized native barLineChart from the current project or exact owned draft. Returns stable keys, current editable display labels/colors, values, geometry/timing and explicit coverage. Display-label changes do not rename keys.",
      object({ itemId: chartId, draft }, ["itemId"]),
      ports.inspect,
    ),
  ];
  if (assembly)
    result.push(
      tool(
        "prepare_chart",
        "Prepare one editable shared-scale bar-plus-line chart from supplied facts. Returns native commands and stable role/key IDs. Include every returned command in your draft. Does not write a project. Never hand-calculate separate line points or duplicate category labels.",
        object(
          {
            draft,
            itemId: chartId,
            trackId: text,
            name: { type: "string", maxLength: 500 },
            title: { type: "string", minLength: 1, maxLength: 72 },
            unit: { type: "string", minLength: 1, maxLength: 32 },
            domain: object(
              { min: { type: "number" }, max: { type: "number" } },
              ["min", "max"],
            ),
            data: {
              type: "array",
              minItems: 2,
              maxItems: 8,
              items: object(
                {
                  key: {
                    type: "string",
                    pattern: "^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$",
                  },
                  label: { type: "string", minLength: 1, maxLength: 32 },
                  value: { type: "number" },
                },
                ["key", "label", "value"],
              ),
            },
            from: frame,
            duration: { type: "integer", minimum: 1 },
            barRevealFrames: frame,
            lineRevealFrames: frame,
            fontFamily: { type: "string", maxLength: 120 },
            palette,
          },
          ["itemId", "trackId", "unit", "domain", "data", "from", "duration"],
        ),
        ports.prepare,
      ),
      tool(
        "prepare_chart_update",
        "Prepare only requested highlight and/or bar-reveal timing commands for an existing recognized chart. Uses stable highlightKey from inspect_chart; preserves manual category text/colors, values, geometry, item/node IDs, composition duration and unrelated animations. Does not recreate the chart or write the project.",
        object(
          {
            draft,
            itemId: chartId,
            highlightKey: text,
            highlightColor: {
              ...color,
              description:
                "Opaque numeric hex/rgb/hsl accent. Must contrast with the connecting line and chart background and differ visibly from the current mark. Omit for a contrast-checked palette choice. Named paints may use equivalent numeric notation. Translucent or layered paint is unsupported by the checked choice; preserve it and use explicit reviewed native styling.",
            },
            barRevealFrames: frame,
          },
          ["itemId"],
        ),
        ports.update,
      ),
    );
  return result;
}
