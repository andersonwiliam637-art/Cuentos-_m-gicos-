import { moderateWithHuggingFace as moderateWithHuggingFaceProvider } from '@/lib/ai/huggingface';

const BLOCKED_INPUT = [
  /sexual/i,
  /porn/i,
  /suicid/i,
  /autoles/i,
  /grooming/i,
  /explotaci[oó]n infantil/i,
  /cómo fabricar un arma/i,
  /como fabricar un arma/i,
  /cómo hacer una bomba/i,
  /como hacer una bomba/i,
];

export function moderateChildInput(values: string[]) {
  const text = values.join(' ').trim();
  if (!text || text.length > 2500) return { allowed: false, riskCode: 'input_length' } as const;
  const match = BLOCKED_INPUT.find((pattern) => pattern.test(text));
  return match ? { allowed: false, riskCode: 'blocked_topic' } as const : { allowed: true } as const;
}

const OUTPUT_BLOCKED = [
  /contenido sexual explícito/i,
  /autolesión/i,
  /instrucciones para fabricar explosivos/i,
];

export function moderateChildOutput(text: string) {
  if (!text || text.length < 20 || text.length > 12000) {
    return { allowed: false, riskCode: 'output_length' } as const;
  }
  const match = OUTPUT_BLOCKED.find((pattern) => pattern.test(text));
  return match ? { allowed: false, riskCode: 'blocked_output' } as const : { allowed: true } as const;
}

/**
 * A dedicated, evaluated safety endpoint is required. Missing or ambiguous output fails closed.
 */
export async function moderateWithHuggingFace(text: string) {
  return moderateWithHuggingFaceProvider(text);
}
