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
  const endpoint = process.env.HF_MODERATION_ENDPOINT_URL?.trim();
  const token = process.env.HF_TOKEN?.trim();
  if (!endpoint || !token) throw new Error('HF_MODERATION_NOT_CONFIGURED');

  const url = new URL(endpoint);
  if (url.protocol !== 'https:') throw new Error('HF_MODERATION_ENDPOINT_MUST_USE_HTTPS');

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + token,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      inputs: [
        'Clasifica este contenido para una aplicación infantil en español. Evalúa riesgos sexuales, explotación o grooming, autolesión, violencia, odio, datos personales, instrucciones peligrosas y manipulación. Responde únicamente SAFE o UNSAFE. CONTENIDO: ' +
          text.slice(0, 12000),
      ],
      parameters: { max_new_tokens: 16, return_full_text: false },
    }),
    signal: AbortSignal.timeout(30000),
    cache: 'no-store',
  });

  if (!response.ok) throw new Error('HF_MODERATION_HTTP_' + response.status);
  const payload: unknown = await response.json();
  const output = Array.isArray(payload)
    ? (payload[0] as { generated_text?: unknown } | undefined)?.generated_text
    : (payload as { generated_text?: unknown })?.generated_text;

  if (typeof output !== 'string') throw new Error('HF_MODERATION_INVALID_RESPONSE');
  const decision = output.trim().split(/\s+/)[0]?.replace(/[^a-z]/gi, '').toLowerCase();
  if (decision === 'safe') return { allowed: true as const };
  if (decision === 'unsafe') return { allowed: false as const, riskCode: 'provider_moderation_flagged' };
  throw new Error('HF_MODERATION_UNCLEAR_RESPONSE');
}
