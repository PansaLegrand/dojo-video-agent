import {it,expect} from 'vitest';
import {sameSpeechProduct,assertFreshSpeechCandidate,assertSpeechQualificationProduct} from '../evals/speech-workflow/selection';
const old={runtimeHashes:{sdk:'old',adapter:'old'},speechAuthoring:'source-plan-v1',speechPreview:'owned-v1',engineRelease:{version:'unchanged'}};
const next={...old,runtimeHashes:{sdk:'new',adapter:'new'},speechContext:'retained-neighbors-v1'};
it('allows an explicitly fresh matrix only when its runtime or frozen behavior policy changed',()=>{expect(()=>assertFreshSpeechCandidate(old,next,true)).not.toThrow();expect(()=>assertFreshSpeechCandidate(old,next,false)).toThrow(/fresh-candidate/);expect(()=>assertFreshSpeechCandidate(old,{...old,sources:[{commit:'eval-only'}]},true)).toThrow(/Evaluator-only/)});
it('does not pool old qualified outputs into the retained-neighbor product',()=>{expect(sameSpeechProduct(old,next)).toBe(false);expect(()=>assertSpeechQualificationProduct(old,next)).toThrow(/old-product/);expect(()=>assertSpeechQualificationProduct(old,{...old,sources:[{commit:'evaluator-only'}]})).not.toThrow()});

it('does not mistake JSON property order or evaluator metadata for a different product',()=>{expect(sameSpeechProduct(old,{...old,runtimeHashes:{adapter:'old',sdk:'old'},sources:[{commit:'changed-eval-only'}]})).toBe(true)});
