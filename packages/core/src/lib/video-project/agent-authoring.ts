import { z } from "zod/v3";
import type { VideoProjectCommand } from "./commands";

const id = z
  .string()
  .trim()
  .min(1)
  .max(191)
  .refine(
    (value) => !["__proto__", "prototype", "constructor"].includes(value),
    "Reserved identity.",
  );
const hash = z.string().regex(/^sha256:[a-f0-9]{64}$/);
const frame = z.number().int().min(0).max(2_592_000);
const itemIds = z
  .array(id)
  .min(1)
  .max(24)
  .refine(
    (ids) => new Set(ids).size === ids.length,
    "Scope IDs must be unique.",
  );

/** Optional for persisted V1 runs. New clients send one explicit authoring scope. */
export const nativeAgentScopeSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("selection"),
      itemIds,
      node: z.object({ itemId: id, nodeId: id }).strict().optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("range"),
      fromFrame: frame,
      durationInFrames: frame.min(1),
    })
    .strict(),
  z.object({ kind: z.literal("project") }).strict(),
]);
export type NativeAgentScope = z.infer<typeof nativeAgentScopeSchema>;

export const nativeClarificationSchema = z
  .object({
    id,
    question: z.string().trim().min(1).max(1000),
    options: z
      .array(
        z
          .object({
            id,
            label: z.string().trim().min(1).max(160),
            targetItemIds: itemIds.optional(),
            scope: nativeAgentScopeSchema.optional(),
            value: z.string().max(500).optional(),
          })
          .strict(),
      )
      .min(2)
      .max(5)
      .optional(),
    allowText: z.boolean().optional(),
  })
  .strict()
  .refine(
    (value) =>
      !value.options ||
      new Set(value.options.map((option) => option.id)).size ===
        value.options.length,
    "Clarification options must have unique IDs.",
  )
  .refine(
    (value) => !!value.options?.length || value.allowText !== false,
    "The clarification must allow an answer.",
  );
export type NativeClarification = z.infer<typeof nativeClarificationSchema>;

export const nativeClarificationAnswerSchema = z
  .object({
    operationId: id,
    questionId: id,
    optionId: id.optional(),
    text: z.string().trim().min(1).max(1000).optional(),
    baseRevision: z.number().int().nonnegative(),
    baseHash: hash,
  })
  .strict()
  .refine(
    (value) =>
      Number(value.optionId !== undefined) +
        Number(value.text !== undefined) ===
      1,
    "Choose one answer or enter text.",
  );
export type NativeClarificationAnswer = z.infer<
  typeof nativeClarificationAnswerSchema
>;

export const nativeReviewBasisSchema = z
  .object({
    baseRevision: z.number().int().nonnegative(),
    baseHash: hash,
    proposalHash: hash,
    afterHash: hash,
  })
  .strict();
export type NativeReviewBasis = z.infer<typeof nativeReviewBasisSchema>;
export const nativeReviewRequestSchema = z
  .object({ baseRevision: z.number().int().nonnegative(), baseHash: hash })
  .strict();
export const nativeUndoRequestSchema = nativeReviewRequestSchema
  .extend({ operationId: id })
  .strict();

export const nativeReferenceSchema = z
  .object({
    runId: id,
    instruction: z.string().max(4000),
    summary: z.string().max(4000),
    changedItemIds: z.array(id).max(500),
    outcome: z.enum(["applied", "proposal", "answer", "needs_input"]),
    missingItemIds: z.array(id).max(500).optional(),
    baseRevision: z.number().int().nonnegative(),
    baseHash: hash,
  })
  .strict();
export type NativeAgentReference = z.infer<typeof nativeReferenceSchema>;

export const blueprintMacroCatalog = "engine-1.3.0-blueprints-v1" as const;
export const comparisonMacroCatalog = "engine-1.3.0-comparison-v1" as const;
export const walkthroughMacroCatalog = "engine-1.3.0-walkthrough-v1" as const;
export const radialMacroCatalog = "engine-1.3.0-radial-v1" as const;
export const kineticMacroCatalog = "engine-1.3.0-kinetic-v1" as const;
export const chartMacroCatalog = "engine-1.3.0" as const;
export const nativeAuthoringSchema = z
  .object({
    visualReview: z.literal("sequence-v1").optional(),
  draftWorkspace: z.literal("owned-v1").optional(),
  chartAuthoring: z.literal("shared-v1").optional(),
  chartPreview: z.literal("owned-v1").optional(),
  speechAuthoring: z.literal("source-plan-v1").optional(),
  speechContext: z.literal("retained-neighbors-v1").optional(),
  speechPreview: z.literal("owned-v1").optional(),
  authoringGuide: z.literal("complete-v1").optional(),
  repairContext: z.enum(["bounded-v1", "bounded-v2", "bounded-v3"]).optional(),
  graphicsSchemaReading: z.literal("bounded-v1").optional(),
  threeAssetIds: z.literal("scene-v1").optional(),
  propertyValues: z.literal("document-canonical-v1").optional(),
  speechRemovalScope: z.literal("clause-v1").optional(),
  speechCompletion: z.literal("source-fragments-v1").optional(),
    macroCatalog: z.enum([chartMacroCatalog, kineticMacroCatalog, radialMacroCatalog, walkthroughMacroCatalog, comparisonMacroCatalog, blueprintMacroCatalog]).optional(),
    version: z.literal(1),
    requiredTextLayout: z.enum(["sampled-v1", "sampled-v2", "sampled-v3"]).optional(),
  spatialCanvas: z.literal("scene-v1").optional(),
  endingVisibility: z.literal("final-frame-v1").optional(),
    scope: nativeAgentScopeSchema.optional(),
    reference: nativeReferenceSchema.optional(),
    clarification: z
      .object({
        parentRunId: id,
        questionId: id,
        question: z.string().min(1).max(1000),
        answer: z.string().min(1).max(1000),
        optionId: id.optional(),
      })
      .strict()
      .optional(),
  })
  .strict()
  .superRefine((value,ctx)=>{
    if(value.chartPreview && value.chartAuthoring!=="shared-v1")ctx.addIssue({code:"custom",path:["chartPreview"],message:"Owned chart previews require shared chart authoring."});
    if(value.speechAuthoring && (value.draftWorkspace!=="owned-v1" || value.speechCompletion!=="source-fragments-v1"))ctx.addIssue({code:"custom",path:["speechAuthoring"],message:"Speech preparation requires owned drafts and source-fragment completion."});
    if(value.speechPreview && value.speechAuthoring!=="source-plan-v1")ctx.addIssue({code:"custom",path:["speechPreview"],message:"Owned speech previews require source-plan speech authoring."});
    if(value.speechContext && value.speechAuthoring!=="source-plan-v1")ctx.addIssue({code:"custom",path:["speechContext"],message:"Retained speech context requires source-plan speech authoring."});
    if((value.graphicsSchemaReading === "bounded-v1") !== (value.repairContext === "bounded-v3"))ctx.addIssue({code:"custom",path:["graphicsSchemaReading"],message:"Bounded schema reading requires the matching bounded-v3 authoring context policy."});
  });
export type NativeAuthoring = z.infer<typeof nativeAuthoringSchema>;

export type NativeAffectedRange = {
  itemId: string;
  name: string;
  before: { from: number; duration: number } | null;
  after: { from: number; duration: number } | null;
  propagated: boolean;
};
export type NativeReviewDetails = {
  basis: NativeReviewBasis;
  commands: VideoProjectCommand[];
  impact: "direct" | "review";
  affected: NativeAffectedRange[];
  omittedAffectedCount: number;
  changedItemIds: string[];
  propagatedItemIds: string[];
  before: { fps: number; durationInFrames: number };
  after: { fps: number; durationInFrames: number };
  focusTimeMs: number;
};
