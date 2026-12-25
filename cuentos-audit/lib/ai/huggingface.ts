import 'server-only';
import { InferenceClient } from '@huggingface/inference';

let client: InferenceClient | undefined;

function required(name: string, value: string | undefined): string {
  if (!value?.trim()) throw new Error(name + '_NOT_CONFIGURED');
  return value.trim();
}

function getClient() {
  client ??= new InferenceClient(required('HF_TOKEN', process.env.HF_TOKEN));
  return client;
}

export function isHuggingFaceTextConfigured() {
  return Boolean(process.env.HF_TOKEN && process.env.HF_TEXT_MODEL && process.env.HF_TEXT_PROVIDER);
}

export async function generateStructuredResponse(args: {
  system: string;
  prompt: string;
  maxTokens?: number;
  temperature?: number;
}): Promise<Record<string, unknown>> {
  const model = required('HF_TEXT_MODEL', process.env.HF_TEXT_MODEL);
  const provider = required('HF_TEXT_PROVIDER', process.env.HF_TEXT_PROVIDER);
  const result = await getClient().chatCompletion({
    model,
    provider,
    messages: [
      { role: 'system', content: args.system },
      { role: 'user', content: args.prompt },
    ],
    max_tokens: args.maxTokens ?? 1800,
    temperature: args.temperature ?? 0.55,
    response_format: { type: 'json_object' },
  });

  const content = result.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) throw new Error('HF_EMPTY_TEXT_RESPONSE');

  const fence = String.fromCharCode(96).repeat(3);
  const cleaned = content.trim()
    .replace(new RegExp('^' + fence + '(?:json)?\s*', 'i'), '')
    .replace(new RegExp('\s*' + fence + '$'), '');

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    throw new Error('HF_INVALID_JSON_RESPONSE');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('HF_INVALID_JSON_SHAPE');
  }
  return parsed as Record<string, unknown>;
}

export async function generateImage(prompt: string): Promise<Buffer> {
  const model = required('HF_IMAGE_MODEL', process.env.HF_IMAGE_MODEL);
  const provider = required('HF_IMAGE_PROVIDER', process.env.HF_IMAGE_PROVIDER);
  const image = await getClient().textToImage({
    model,
    provider,
    inputs: prompt,
    parameters: { width: 1024, height: 1024, num_inference_steps: 4 },
  }, { outputType: 'blob' });

  const buffer = Buffer.from(await image.arrayBuffer());
  if (buffer.byteLength < 8 || buffer.byteLength > 12 * 1024 * 1024) {
    throw new Error('HF_IMAGE_SIZE_OUT_OF_RANGE');
  }
  return buffer;
}

/**
 * A separate, validated child-safety endpoint is mandatory.
 * Generation models are never silently reused as safety classifiers.
 */
export async function moderateWithHuggingFace(text: string) {
  const model = required('HF_MODERATION_MODEL', process.env.HF_MODERATION_MODEL);
  if (!text.trim() || text.length > 12000) {
    return { allowed: false as const, riskCode: 'provider_moderation_invalid_input' };
  }

  // This multilingual classifier is one safety signal, not a standalone child-safety guarantee.
  const result = await getClient().textClassification({
    model,
    provider: 'hf-inference',
    inputs: text.slice(0, 12000),
    parameters: { function_to_apply: 'sigmoid', top_k: 16 },
  });

  const scores = Array.isArray(result) ? result : [];
  const unsafe = scores.find((item) => item.label?.trim().toLowerCase() === 'unsafe');
  if (!unsafe || typeof unsafe.score !== 'number' || !Number.isFinite(unsafe.score)) {
    throw new Error('HF_MODERATION_INVALID_RESPONSE');
  }

  if (unsafe.score >= 0.5) {
    return { allowed: false as const, riskCode: 'provider_moderation_flagged' };
  }
  return { allowed: true as const };
}
