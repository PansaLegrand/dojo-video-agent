/** Coding/evaluation documentation is not video-model input. Keep root-file
 * exceptions exact: similarly named files under skills/packages still change
 * the product identity and cannot authorize pooling a prior qualification. */
const nonProduct = /^(evals\/|tests\/|docs\/|tsconfig\.workflow-qualification\.json$|Open-Source\.md$|README\.md$|AGENTS\.md$)/;
export function isSpeechNonProductSourcePath(file: string): boolean {
  return nonProduct.test(file);
}
