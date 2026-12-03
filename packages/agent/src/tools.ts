import {createNativeSpeechToolPorts} from "../../core/src/lib/video-project/speech-tool-ports";
import {prepareNativeChart,inspectNativeChart,prepareNativeChartUpdate,nativeChartRequiresPreview} from "../../core/src/lib/video-project/chart-authoring";
import { inspectNativeEditDraft } from "../../core/src/lib/video-project/draft-inspection";
import { completeAuthoringObservation } from "../../core/src/lib/video-project/authoring-feedback";
import { selectAgentKit, sourceRequirementValidation } from "./runtime-build";
import { graphicsFeatureGrammar } from "../../core/src/lib/video-project/graphics-feature-grammar";
import { sourceAudioTrackPresence } from "../../core/src/lib/video-project/source-audio";
import { importSvgGraphic } from "@dojo-video-engine/interchange/svg";
import { parseThreeScene, THREE_EXTENSION } from "@dojo-video-engine/three/schema";
import {
  type AgentTool as KitTool,
  type Skill,
  type AgentProfile,
  type CompletionState,
  usesCompletionPreflight,
  usesPagedReaders,
  usesStagedEditing,
  usesAuthoringContracts,
  usesReviewedEditReferences,
  usesPreviewRepair,
  usesInstalledGraphicsGrammar,
  usesAppendPreviewRepair,
  usesSemanticEditingGuidance,
  type PreviewRepairEvidence,
  type EditorStagePorts,
} from "../../agent-kit/src/index";
import {
  compileNativeAgentResult,
  type NativeAgentRequest,
  type NativeAgentResult,
} from "../../core/src/lib/video-project/agent-runtime";
import {
  nativeCompletionTargetHints,
  nativeAgentGraphicsSchema, nativeThreeGraphicsSchema,
  nativeAgentResponseSchema,
} from "../../core/src/lib/video-project/agent-schema";
import {
  searchNativeTranscript,
  nativeTranscriptScopedSourceItemIds,
} from "../../core/src/lib/video-project/agent-transcript-search";
import { nativeClarificationSchema } from "../../core/src/lib/video-project/agent-authoring";
import { parseVideoProjectDocument } from "../../core/src/lib/video-project/document";
import { prepareReadableOverlay } from "../../core/src/lib/video-project/readable-overlay";
import {
  validateNativeReviewRequirements,
  reviewNativeCompletionEdit,
  compileNativeCompletionResponse,
} from "../../core/src/lib/video-project/completion-preflight";
import { prepareCaptionPair } from "../../core/src/lib/video-project/caption-pair";
import {
  prepareCompletionCaptionCuePacket,
  prepareCaptionSourceOverview,
} from "../../core/src/lib/video-project/completion-caption-context";
import {
  listNativeAssets,
  readNativeCaptionCues,
} from "../../core/src/lib/video-project/agent-readers";
import type { LoopTool } from "../../agent-loop/src/index";
import { readNativeCaptionTrack } from "../../core/src/lib/video-project/caption-track-reader";
export type AgentTool = Omit<KitTool<NativeAgentResult>, "execute"> &
  Pick<
    LoopTool<NativeAgentResult>,
    "execute" | "replaySafe" | "compactionSafe"
  >;
export const replaySafeNativeToolNames = [
  "inspect_speech", "prepare_speech_update", "prepare_speech_layout",
  "prepare_chart", "inspect_chart", "prepare_chart_update",
  "create_edit_draft", "patch_edit_draft", "inspect_edit_draft",
  "inspect_project",
  "read_skill",
  "search_transcript",
  "inspect_graphics_schema",
  "prepare_svg_graphic",
  "prepare_three_scene",
  "prepare_text_overlay",
  "propose_edit",
  "ask_user",
  "review_edit",
  "prepare_caption_pair",
  "list_assets",
  "read_caption_cues",
  "plan_edit_stages",
  "save_caption_batch",
  "read_edit_artifact",
  "read_caption_track",
] as const;
export type ToolOutcome = Awaited<ReturnType<AgentTool["execute"]>>;

/** Local kernel ports. Tool definitions, effects, input bounds and skill gating live in agent-kit. */
export function createVideoToolset(
  request: NativeAgentRequest,
  skills: Skill[],
  extraTools: AgentTool[] = [],
  options: {
    profile?: AgentProfile;
    agentKitVersion?: string;
    focusedGraphicsDiscovery?: boolean;
    initialCompletionState?: CompletionState;
    stages?: EditorStagePorts<NativeAgentResult>;
    sourceEvidence?: (requestId: string, signal: AbortSignal) => Promise<unknown>;
    previewEvidence?: (
      requestId: string,
      signal: AbortSignal,
    ) => Promise<PreviewRepairEvidence>;
  } = {},
) {
  const document = parseVideoProjectDocument(request.document);
  const scopedSources = nativeTranscriptScopedSourceItemIds({
    ...request,
    document,
  });
  const audioAssets = Object.values(document.assets).filter((asset) =>
    ["video", "audio"].includes(asset.type),
  );
  const kit = selectAgentKit(options.profile, options.agentKitVersion);
  const validateSourceRequirements = sourceRequirementValidation(options.profile, options.agentKitVersion);
  const toolset = kit.createEditorToolset<NativeAgentResult>({
    ...(request.authoring?.draftWorkspace === "owned-v1" ? { draftWorkspace: { inspect: async (edit: unknown, query: import("../../agent-kit/src/index").EditDraftQuery, signal: AbortSignal) => inspectNativeEditDraft(request, options.stages ? await options.stages.resolvePreparedEdit(edit, signal) : edit, query) } } : {}),
    ...(request.authoring?.chartAuthoring === "shared-v1" ? {sharedCharts:{
      ...(request.authoring?.chartPreview === "owned-v1" ? {requiresPreview:async(edit:unknown,_signal:AbortSignal)=>nativeChartRequiresPreview(request,edit)} : {}),
      prepare:async(input:unknown,edit:unknown,signal:AbortSignal)=>prepareNativeChart(request,input,edit===undefined?undefined:options.stages?await options.stages.resolvePreparedEdit(edit,signal):edit),
      inspect:async(input:unknown,edit:unknown,signal:AbortSignal)=>inspectNativeChart(request,input,edit===undefined?undefined:options.stages?await options.stages.resolvePreparedEdit(edit,signal):edit),
      update:async(input:unknown,edit:unknown,signal:AbortSignal)=>prepareNativeChartUpdate(request,input,edit===undefined?undefined:options.stages?await options.stages.resolvePreparedEdit(edit,signal):edit),
    }} : {}),
    ...(request.authoring?.speechAuthoring === "source-plan-v1" ? {sharedSpeech:createNativeSpeechToolPorts(request,{resolvePreparedEdit:options.stages?.resolvePreparedEdit,sourceEvidence:options.sourceEvidence})} : {}),
    skills,
    profile: options.profile ?? "local-editor-v1",
    snapshotHash: request.baseHash,
    ...(usesPreviewRepair(options.profile ?? "local-editor-v1")
      ? { previewSnapshotHash: request.visualDocumentHash ?? request.baseHash }
      : {}),
    initialCompletionState: options.initialCompletionState,
    extraTools,
    proposalSchema: nativeAgentResponseSchema({
      sourceSpeechPlan: request.authoring?.speechAuthoring === "source-plan-v1",
      clarification: true,
      composition: true,
      anchorHold: usesCompletionPreflight(options.profile ?? "local-editor-v1"),
      completeCapabilities: request.authoring?.authoringGuide === "complete-v1",
    }),
    ports: {
      ...(request.authoring?.graphicsSchemaReading === "bounded-v1" ? { schemaReading: "bounded-v1" as const } : {}),
      ...(options.focusedGraphicsDiscovery ? { graphicsFeatureGrammar } : {}),
      ...(usesPreviewRepair(options.profile ?? "local-editor-v1") &&
      options.previewEvidence
        ? { previewEvidence: options.previewEvidence }
        : {}),
      ...(usesReviewedEditReferences(options.profile ?? "local-editor-v1")
        ? {
            validateRequirements: (raw: unknown, edit?: unknown) => validateNativeReviewRequirements(request, raw, edit,
              validateSourceRequirements ? document : undefined),
          }
        : {}),
      ...(usesStagedEditing(options.profile ?? "local-editor-v1")
        ? {
            readCaptionTrack: (
              args: import("../../agent-kit/src/tools").CaptionTrackQuery,
            ) => readNativeCaptionTrack(request, args),
          }
        : {}),
      ...(options.stages ? { stages: options.stages } : {}),
      ...(usesPagedReaders(options.profile ?? "local-editor-v1")
        ? {
            listAssets: (args: unknown) => listNativeAssets(request, args),
            readCaptionCues: (args: unknown, signal: AbortSignal) =>
              options.stages?.readCaptionCues
                ? options.stages.readCaptionCues(
                    args as import("../../agent-kit/src/tools").CaptionCueQuery,
                    signal,
                  )
                : readNativeCaptionCues(request, args),
          }
        : {}),
      inspectGraphicsSchema: (_signal, query) =>
        usesAuthoringContracts(options.profile ?? "local-editor-v1") &&
        query?.kind !== "three"
          ? nativeAgentGraphicsSchema(
              query as { kind?: "native" | "macro"; macro?: string },
              { ...(usesInstalledGraphicsGrammar(options.profile ?? "local-editor-v1")
                ? { installedGrammar: true } : {}), macroCatalog: request.authoring?.macroCatalog },
            )
          : {
              three: nativeThreeGraphicsSchema(request.authoring?.macroCatalog),
              extension: THREE_EXTENSION,
            },
      inspectProject: (query) => ({
        ...(document.creativeContext.brandKit ? { brandKit: document.creativeContext.brandKit } : {}),
        ...(usesPreviewRepair(options.profile ?? "local-editor-v1")
          ? {
              sourceAudio: {
                sources: audioAssets.slice(0, 50).map((asset) => ({
                  sourceId: asset.id,
                  audioTrack: sourceAudioTrackPresence(document, asset.id),
                })),
                omitted: Math.max(0, audioAssets.length - 50),
                coverage: "listed-sources-only",
              },
            }
          : {}),
        ...(usesReviewedEditReferences(options.profile ?? "local-editor-v1")
          ? { completionTargets: nativeCompletionTargetHints(document.items) }
          : {}),
        ...(usesCompletionPreflight(options.profile ?? "local-editor-v1")
          ? {
              completionCaptionSources: usesStagedEditing(
                options.profile ?? "local-editor-v1",
              )
                ? prepareCaptionSourceOverview(
                    document,
                    scopedSources === null
                      ? query.itemIds
                      : query.itemIds === undefined
                        ? scopedSources
                        : query.itemIds.filter((id) =>
                            scopedSources.includes(id),
                          ),
                    { referenceOnly: true },
                  )
                : prepareCompletionCaptionCuePacket(
                    document,
                    scopedSources === null
                      ? query.itemIds
                      : query.itemIds === undefined
                        ? scopedSources
                        : query.itemIds.filter((id) =>
                            scopedSources.includes(id),
                          ),
                    {
                      pagedReaders: usesPagedReaders(
                        options.profile ?? "local-editor-v1",
                      ),
                    },
                  ),
            }
          : {}),
        snapshotHash: request.baseHash,
        format: document.format,
        assets: Object.values(document.assets)
          .slice(0, 50)
          .map((asset) => ({
            id: asset.id,
            name: asset.name,
            type: asset.type,
            width: asset.width,
            height: asset.height,
            durationSeconds: asset.durationSeconds,
          })),
        omittedAssets: Math.max(0, Object.keys(document.assets).length - 50),
        tracks: document.tracks,
        transitions: document.transitions ?? {},
        linkedGroups: document.linkedGroups ?? {},
        ...(query.itemIds
          ? {
              items: document.items.filter((item) =>
                query.itemIds!.includes(item.id),
              ),
            }
          : {
              items: document.items.slice(0, 300).map((item) => ({
                id: item.id,
                name: item.name,
                type: item.node.type,
                from: item.node.from,
                duration: item.node.duration,
              })),
              omitted: Math.max(0, document.items.length - 300),
            }),
      }),
      searchTranscript: (args) =>
        searchNativeTranscript({ ...request, document }, args),
      prepareSvgGraphic: (input) => {
        const graphic = importSvgGraphic(input.svg, {
          id: input.itemId,
          from: input.from,
          duration: input.duration,
        });
        return {
          command: {
            type: "insertGraphic",
            itemId: input.itemId,
            trackId: input.trackId,
            name: input.name,
            node: graphic.node,
          },
          ids: graphic.ids,
          next: "Include the command in propose_edit; use these stable part IDs for animation or corrections.",
        };
      },
      prepareThreeScene: (input) => ({
        command: {
          type: "insertGraphic",
          itemId: input.itemId,
          trackId: input.trackId,
          name: input.name,
          node: {
            type: "extension",
            from: input.from,
            duration: input.duration,
            style: { position: "absolute", inset: 0 },
            extension: {
              ...THREE_EXTENSION,
              params: parseThreeScene(input.params),
            },
          },
        },
        next: "Include this command in propose_edit.",
      }),
      prepareTextOverlay: (args) => ({
        command: prepareReadableOverlay(document, args),
        next: "Include this command in propose_edit. The host handles application; preparation has not applied an edit.",
      }),
      reviewEdit: (input) =>
        reviewNativeCompletionEdit(request, input, {
          ...(validateSourceRequirements ? { validateSourceRequirements: true } : {}),
          ...(usesAppendPreviewRepair(options.profile ?? "local-editor-v1")
            ? { preserveAuthoredPaintOrder: true }
            : {}),
          ...(usesSemanticEditingGuidance(options.profile ?? "local-editor-v1")
            ? { preciseSpeechDiagnostics: true }
            : {}),
        }),
      prepareCaptionPair: (input) =>
        prepareCaptionPair(document, input, {
          sourceRange: usesPagedReaders(options.profile ?? "local-editor-v1"),
        }),
      proposeEdit: (args, _signal, completion) => {
        if (
          !usesCompletionPreflight(options.profile ?? "local-editor-v1") &&
          (args as { commands?: Array<{ holdMs?: unknown }> })?.commands?.some(
            (command) => Object.hasOwn(command, "holdMs"),
          )
        )
          throw new Error("holdMs requires the completion-preflight profile.");
        return completion
          ? compileNativeCompletionResponse(
              request,
              {
                ...(args as object),
                completion,
              },
              {
                ...(validateSourceRequirements ? { validateSourceRequirements: true } : {}),
                ...(usesAppendPreviewRepair(
                  options.profile ?? "local-editor-v1",
                )
                  ? { preserveAuthoredPaintOrder: true }
                  : {}),
                ...(usesSemanticEditingGuidance(
                  options.profile ?? "local-editor-v1",
                )
                  ? { preciseSpeechDiagnostics: true }
                  : {}),
              },
            )
          : compileNativeAgentResult(request, args);
      },
      askUser: (args) => {
        const clarification = nativeClarificationSchema.parse(args);
        return compileNativeAgentResult(request, {
          outcome: "needs_input",
          summary: clarification.question,
          commands: [],
          clarification,
        });
      },
    },
  });
  return {
    ...toolset,
    tools: toolset.tools.map((tool): AgentTool => {
      const host =
        (options.profile === "local-editor-v10" ||
          options.profile === "local-editor-v11" ||
          options.profile === "local-editor-v12" ||
          options.profile === "local-editor-v13" ||
          options.profile === "local-editor-v14") &&
        [
          "inspect_image",
          "sample_video_frames",
          "request_project_preview",
          "compare_preview_frames",
          "request_project_export",
        ].includes(tool.name)
          ? extraTools?.find((extra) => extra.name === tool.name)
          : undefined;
      return {
        ...tool,
        ...(request.authoring?.authoringGuide === "complete-v1" && ["review_edit", "inspect_graphics_schema"].includes(tool.name) ? {
          execute: async (args: unknown, signal: AbortSignal) => {
            const result = await tool.execute(args, signal);
            return result.kind === "observation" ? { ...result, value: completeAuthoringObservation(tool.name, result.value) } : result;
          },
        } : {}),
        replaySafe:
          (replaySafeNativeToolNames as readonly string[]).includes(
            tool.name,
          ) || host?.replaySafe === true,
        compactionSafe:
          ["inspect_project", "read_skill"].includes(tool.name) ||
          host?.compactionSafe === true,
      };
    }),
  };
}
export function createVideoTools(
  request: NativeAgentRequest,
  skills: Skill[],
): AgentTool[] {
  return createVideoToolset(request, skills).tools;
}
