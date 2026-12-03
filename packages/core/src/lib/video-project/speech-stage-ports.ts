import type { StageNativePorts, StageNativeResult, StageSpeechPreparation } from '../../../../agent-kit/src/staged-coordinator';
import { completionHash } from '../../../../agent-kit/src/completion';
import type { NativeAgentRequest } from './agent-runtime';
import { canonicalSerialize } from './document';
import { prepareNativeSpeechEdit, speechPreparationCaptionContext } from './speech-preparation';
import { nativeCaptionCueQuerySchema } from './agent-readers';

/** Adds a replay-checked virtual source document for translation only. Final
 * compilation and source authority remain bound to the original request. */
export function withNativeSpeechStagePorts<T extends StageNativeResult>(
  request: NativeAgentRequest, base: StageNativePorts<T>,
): StageNativePorts<T> {
  if (request.authoring?.speechAuthoring !== 'source-plan-v1') return base;
  let active: ReturnType<typeof speechPreparationCaptionContext> | undefined;
  let frozen: StageSpeechPreparation | undefined;
  const same = (a: unknown, b: unknown) => canonicalSerialize(a) === canonicalSerialize(b);
  return {
    ...base,
    speechPlanning: {
      async prepare(speech, captionPairs, batchSize) {
        return (await prepareNativeSpeechEdit(request, {speech, captionPairs, batchSize})).preparation;
      },
      async activate(preparation) {
        if (preparation.snapshotHash !== request.baseHash)
          throw Error('The prepared speech source basis changed.');
        const projected = await prepareNativeSpeechEdit(request, {
          speech: preparation.input, captionPairs: preparation.rootPairs,
          batchSize: preparation.manifests[0]?.batchSize ?? 100,
        });
        if (!same(projected.preparation, preparation))
          throw Error('Saved speech preparation no longer reproduces its exact source-word prefix and cue manifests.');
        frozen = preparation;
        active = speechPreparationCaptionContext(projected, {speechContext:request.authoring?.speechContext});
      },
    },
    createManifest: async (pair, batchSize) => {
      if (!active) return base.createManifest(pair, batchSize);
      const found = active.manifests.find(m => same(m.settings, pair) && m.batchSize === batchSize);
      if (!found) throw Error('Choose an exact frozen post-cut caption fragment.');
      return found;
    },
    prepareBatch: (manifest, batchId, raw) => active
      ? active.prepareBatch(manifest, batchId, raw) : base.prepareBatch(manifest, batchId, raw),
    assembleBatches: (manifest, batches) => active
      ? active.assembleBatches(manifest, batches) : base.assembleBatches(manifest, batches),
    batchContext: (manifest, batchId) => ({...base.batchContext(manifest, batchId) as object,
      ...(active ? { sourcePreparationHash: frozen!.preparationHash, candidateHash: manifest.snapshotHash,
        instruction: 'Read this exact post-cut batch. Its source-word cleanup is already frozen; translate these host cues only, preserving each cue fact. Never reuse pre-cut cue IDs/text or cut the source again.' } : {}),
      ...(active && request.authoring?.speechContext === 'retained-neighbors-v1' ? {sourceContext:active.sourceContext(manifest,batchId)} : {}),
    }),
    readCues: async (raw, options) => {
      if (!active || !options) return base.readCues(raw, options);
      const query = nativeCaptionCueQuerySchema.parse(raw);
      if (query.snapshotHash !== request.baseHash) throw Error('Reader snapshot changed.');
      const manifest = active.manifests.find(m => m.settings.sourceItemId === query.sourceItemId &&
        m.settings.evidenceId === query.evidenceId && same(m.settings.sourceRange, query.sourceRange));
      const batch = manifest?.batches.find(b => b.offset === options.cueRange.offset && b.count === options.cueRange.count);
      if (!manifest || !batch) throw Error('Read only this frozen speech fragment and active caption batch.');
      const packet = active.readBatch(manifest, batch.id);
      const binding = {snapshotHash:request.baseHash, preparationHash:frozen!.preparationHash,
        manifestHash:manifest.manifestHash, batchId:batch.id};
      let offset=0;
      if (query.cursor) {
        const match=/^speech-v1:(0|[1-9][0-9]{0,6}):(sha256:[a-f0-9]{64})$/.exec(query.cursor);
        if (!match) throw Error('Invalid prepared speech cursor.');
        offset=Number(match[1]);
        if (offset<1 || offset>=packet.cues.length || match[2]!==await completionHash({binding,offset}))
          throw Error('Prepared speech cursor belongs to another source, batch or snapshot.');
      }
      const cues=packet.cues.slice(offset,offset+100);
      while(cues.length && new TextEncoder().encode(JSON.stringify(cues)).byteLength>16000) cues.pop();
      if (!cues.length) throw Error('A prepared cue exceeds the bounded reader. Narrow the source window.');
      const end=offset+cues.length, nextCursor=end<packet.cues.length
        ? 'speech-v1:'+end+':'+await completionHash({binding,offset:end}) : null;
      return {kind:'caption-cues',snapshotHash:request.baseHash,candidateHash:manifest.snapshotHash,
        preparationHash:frozen!.preparationHash,manifestHash:manifest.manifestHash,sourceHash:manifest.sourceHash,
        source:{sourceItemId:query.sourceItemId,evidenceId:query.evidenceId,cueRange:options.cueRange},
        cues,coverage:{scope:'active-caption-batch',total:packet.cues.length,sourceTotalCues:manifest.totalCues,
          offset,returned:cues.length,complete:nextCursor===null,nextCursor},
        ...(request.authoring?.speechContext === 'retained-neighbors-v1' ? {sourceContext:packet.sourceContext} : {})};
    },
  };
}
