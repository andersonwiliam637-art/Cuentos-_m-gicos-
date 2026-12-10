import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { enforceUserRateLimit } from '@/lib/supabase/rate-limit';
import { moderateChildInput, moderateChildOutput } from '@/lib/safety/content';

export const runtime = 'nodejs';
export const maxDuration = 120;

const requestSchema = z.object({
  age: z.number().int().min(4).max(12),
  protagonistName: z.string().trim().min(2).max(40),
  interests: z.array(z.string().trim().min(1).max(50)).max(4),
  moralLesson: z.string().trim().min(5).max(180),
}).strict();

const outputSchema = z.object({
  title: z.string().trim().min(3).max(120),
  story: z.string().trim().min(80).max(12000),
  learningObjective: z.string().trim().min(8).max(500),
  comprehensionQuestion: z.string().trim().min(8).max(500),
});

function parseJsonResponse(raw: string) {
  const cleaned = raw.trim()
    .replace(/^\uFEFF/, '')
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('HF_INVALID_JSON_RESPONSE');
  return outputSchema.parse(JSON.parse(cleaned.slice(start, end + 1)));
}

export async function POST(request: Request) {
  if (process.env.VERCEL_ENV !== 'preview' || process.env.HF_STORY_TEST_ENABLED !== 'true') {
    return NextResponse.json({ error: 'Laboratorio no disponible' }, { status: 404 });
  }

  const supabase = await createClient();
  const { data: auth, error: authError } = await supabase.auth.getUser();
  if (authError || !auth.user) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });

  if (!(await enforceUserRateLimit(supabase, 'story_generation'))) {
    return NextResponse.json({ error: 'Límite de pruebas alcanzado. Espera un minuto e inténtalo otra vez.' }, { status: 429 });
  }

  let body: unknown;
  try { body = await request.json(); }
  catch { return NextResponse.json({ error: 'JSON inválido' }, { status: 400 }); }

  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Datos inválidos', details: parsed.error.flatten() }, { status: 400 });
  }

  const input = [
    parsed.data.protagonistName,
    parsed.data.moralLesson,
    ...parsed.data.interests,
  ];
  const inputSafety = moderateChildInput(input);
  if (!inputSafety.allowed) {
    return NextResponse.json({ error: 'Ese tema no está habilitado para esta prueba.' }, { status: 422 });
  }

  try {
    const { Client } = await import('@gradio/client');
    const spaceId = process.env.HF_SPACE_ID || 'DoDChristopher/lfm3-1.7b-chat';
    const token = process.env.HF_TOKEN?.trim();
    const app = token
      ? await Client.connect(spaceId, { token })
      : await Client.connect(spaceId);

    const systemPrompt = [
      'Eres un autor de cuentos infantiles profesional que escribe en español natural.',
      'El contenido debe ser positivo, amable, inclusivo y apropiado para la edad indicada.',
      'No incluyas violencia, sexualidad, terror, autolesiones, discriminación ni instrucciones peligrosas.',
      'No pidas datos personales ni conviertas al niño en interlocutor privado del modelo.',
      'Devuelve exclusivamente un único objeto JSON válido, sin Markdown ni comentarios.',
      'Las claves exactas son title, story, learningObjective y comprehensionQuestion.',
      'La narración debe tener entre 250 y 350 palabras, con inicio, desarrollo, desenlace y aprendizaje.',
    ].join(' ');

    const userPrompt = [
      `Edad lectora: ${parsed.data.age} años.`,
      `Protagonista ficticio: ${parsed.data.protagonistName}.`,
      `Intereses: ${parsed.data.interests.join(', ') || 'aventuras y naturaleza'}.`,
      `Aprendizaje: ${parsed.data.moralLesson}.`,
      'Escribe un cuento original con título, narración completa, objetivo educativo y pregunta de comprensión.',
      'Respeta estrictamente el formato JSON solicitado por el sistema.',
    ].join('\n');

    const prediction = await app.predict('/chat', [
      userPrompt,
      [],
      systemPrompt,
      false,
      0.25,
      40,
      1.1,
      1400,
    ]);

    const data = prediction.data as unknown;
    const raw = Array.isArray(data) ? String(data[0] ?? '') : String(data ?? '');
    const story = parseJsonResponse(raw);

    const outputSafety = moderateChildOutput([
      story.title,
      story.story,
      story.learningObjective,
      story.comprehensionQuestion,
    ].join('\n'));
    if (!outputSafety.allowed) {
      return NextResponse.json({ error: 'El resultado no superó la validación local de seguridad o longitud.' }, { status: 422 });
    }

    const wordCount = story.story.split(/\s+/).filter(Boolean).length;
    return NextResponse.json({
      provider: 'Hugging Face ZeroGPU Space',
      model: 'LiquidAI/LFM3-1.7B',
      persisted: false,
      story,
      metrics: {
        wordCount,
        targetWords: '250-350',
        meetsWordTarget: wordCount >= 250 && wordCount <= 350,
        usesAccountToken: Boolean(token),
      },
      notice: 'Resultado experimental. No se guarda en Neon y requiere revisión humana antes de cualquier uso con niños.',
    });
  } catch (error) {
    console.error('hf_story_test_failed', error instanceof Error ? error.name : 'unknown');
    return NextResponse.json({
      error: 'Hugging Face no pudo completar la prueba. El Space puede estar ocupado, sin cuota ZeroGPU o haber cambiado su API.',
    }, { status: 502 });
  }
}
