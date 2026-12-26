import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createClient } from '@/lib/backend/server';
import { saveEducationalAnswerKey, deleteEducationalActivity } from '@/lib/db/admin';
import { enforceUserRateLimit } from '@/lib/security/rate-limit';
import { moderateChildInput, moderateChildOutput, moderateWithHuggingFace } from '@/lib/safety/content';
import { recordSafetyEvent } from '@/lib/safety/events';
import { generateStructuredResponse, isHuggingFaceTextConfigured } from '@/lib/ai/huggingface';
import { containsLikelyPersonalData, sanitizeExternalPromptText } from '@/lib/ai/pii';

const requestSchema = z.object({
  age: z.number().int().min(4).max(12),
  type: z.enum(['comprehension', 'math', 'science', 'vocabulary', 'logic', 'creativity', 'values']),
  storyId: z.string().uuid().optional(),
  characterId: z.string().uuid().optional(),
  learnerId: z.string().uuid().optional(),
  topic: z.string().trim().min(1).max(300),
}).strict();

const outputSchema = z.object({
  title: z.string().min(1).max(120),
  instructions: z.string().min(1).max(1500),
  question: z.string().min(1).max(600),
  options: z.array(z.string().min(1).max(180)).max(6).default([]),
  answerKey: z.string().min(1).max(500),
  explanation: z.string().min(1).max(800),
});

export async function GET() {
  const db = await createClient();
  const { data: auth } = await db.auth.getUser();
  if (!auth.user) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });

  const { data, error } = await db.from('educational_activities')
    .select('id,activity_type,age,title,instructions,payload,story_id,character_id,created_at')
    .eq('user_id', auth.user.id)
    .order('created_at', { ascending: false })
    .limit(50);

  if (error) return NextResponse.json({ error: 'No se pudieron cargar las actividades' }, { status: 500 });
  type ActivityRow = {
    id: string;
    activity_type: string;
    age: number;
    title: string;
    instructions: string;
    payload: Record<string, unknown> | null;
    story_id: string | null;
    character_id: string | null;
    created_at: string;
  };
  const activityRows = (data ?? []) as ActivityRow[];
  return NextResponse.json({
    activities: activityRows.map((activity) => ({
      ...activity,
      payload: {
        question: activity.payload?.question,
        options: activity.payload?.options ?? [],
      },
    })),
  });
}

export async function POST(request: Request) {
  const db = await createClient();
  const { data: auth, error: authError } = await db.auth.getUser();
  if (authError || !auth.user) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
  if (!isHuggingFaceTextConfigured()) return NextResponse.json({ error: 'Proveedor de IA no configurado' }, { status: 503 });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'JSON inválido' }, { status: 400 });
  }
  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: 'Datos inválidos', details: parsed.error.flatten() }, { status: 400 });

  if (!(await enforceUserRateLimit(db, 'activity_generation'))) {
    await recordSafetyEvent({ userId: auth.user.id, eventType: 'rate_limited', source: 'activity', riskCode: 'activity_generation_rate_limit' });
    return NextResponse.json({ error: 'Demasiadas solicitudes. Espera un minuto.' }, { status: 429 });
  }

  const { age, type, topic, storyId, characterId, learnerId } = parsed.data;
  if (containsLikelyPersonalData(topic)) {
    return NextResponse.json({
      error: 'Quita correos, teléfonos o enlaces del tema. Los datos personales no se envían a los modelos de IA.',
    }, { status: 422 });
  }
  const safeTopic = sanitizeExternalPromptText(topic, 300);
  const localInput = moderateChildInput([safeTopic]);
  if (!localInput.allowed) {
    await recordSafetyEvent({ userId: auth.user.id, eventType: 'input_blocked', source: 'activity', riskCode: localInput.riskCode });
    return NextResponse.json({ error: 'Ese tema no está disponible para Cuentos Mágicos.' }, { status: 422 });
  }

  try {
    const providerInput = await moderateWithHuggingFace(safeTopic);
    if (!providerInput.allowed) {
      await recordSafetyEvent({ userId: auth.user.id, eventType: 'input_blocked', source: 'activity', riskCode: providerInput.riskCode });
      return NextResponse.json({ error: 'Ese tema no está disponible para Cuentos Mágicos.' }, { status: 422 });
    }

    if (storyId) {
      const { data } = await db.from('stories').select('id').eq('id', storyId).eq('user_id', auth.user.id).single();
      if (!data) return NextResponse.json({ error: 'Cuento no encontrado' }, { status: 404 });
    }
    if (characterId) {
      const { data } = await db.from('characters').select('id').eq('id', characterId).eq('user_id', auth.user.id).single();
      if (!data) return NextResponse.json({ error: 'Personaje no encontrado' }, { status: 404 });
    }
    if (learnerId) {
      const { data } = await db.from('learner_profiles').select('id,age').eq('id', learnerId).eq('user_id', auth.user.id).single();
      if (!data) return NextResponse.json({ error: 'Perfil de aprendizaje no encontrado' }, { status: 404 });
      if (data.age !== age) return NextResponse.json({ error: 'La edad no coincide con el perfil' }, { status: 400 });
    }

    const { data: monthlyReservation, error: monthlyReservationError } = await db.rpc('reserve_monthly_ai_usage', { p_bucket: 'activity' });
    const monthlyQuotaValue = Array.isArray(monthlyReservation) ? monthlyReservation[0] : monthlyReservation;
    const monthlyQuota = monthlyQuotaValue && typeof monthlyQuotaValue === 'object'
      ? monthlyQuotaValue as Record<string, unknown>
      : null;
    if (monthlyReservationError) {
      console.error('activity_monthly_quota_reservation_failed', { code: monthlyReservationError.code });
      return NextResponse.json({ error: 'No se pudo validar el cupo mensual. Inténtalo de nuevo.' }, { status: 503 });
    }
    if (monthlyQuota?.allowed !== true) {
      return NextResponse.json({
        error: 'Alcanzaste el límite mensual de actividades de tu plan.',
        used: monthlyQuota?.used,
        limit: monthlyQuota?.limit_count,
      }, { status: 403 });
    }

    const response = await generateStructuredResponse({
      system: 'Eres un docente de primaria que diseña actividades seguras, inclusivas y apropiadas para la edad. No solicites datos personales.',
      prompt: [
        'Crea una actividad educativa segura para una edad de ' + age + ' años.',
        'Tipo: ' + type + '.',
        'Tema: ' + safeTopic + '.',
        'No solicites datos personales.',
        'No incluyas contenido sexual, violento, discriminatorio ni manipulador.',
        'Devuelve JSON con title, instructions, question, options, answerKey y explanation.',
      ].join('\n'),
      maxTokens: 1200,
      temperature: 0.45,
    });

    const generated = outputSchema.parse(response);
    const outputForModeration = JSON.stringify({
      title: generated.title,
      instructions: generated.instructions,
      question: generated.question,
      options: generated.options,
      answerKey: generated.answerKey,
      explanation: generated.explanation,
    });

    const localOutput = moderateChildOutput(outputForModeration);
    if (containsLikelyPersonalData(outputForModeration)) {
      await recordSafetyEvent({
        userId: auth.user.id,
        eventType: 'output_blocked',
        source: 'activity',
        riskCode: 'generated_activity_contains_contact_data',
      });
      return NextResponse.json({ error: 'La actividad generada no pasó la revisión de seguridad.' }, { status: 422 });
    }
    const providerOutput = await moderateWithHuggingFace(outputForModeration);
    if (!localOutput.allowed || !providerOutput.allowed) {
      await recordSafetyEvent({
        userId: auth.user.id,
        eventType: 'output_blocked',
        source: 'activity',
        riskCode: localOutput.allowed ? providerOutput.riskCode : localOutput.riskCode,
      });
      return NextResponse.json({ error: 'La actividad generada no pasó la revisión de seguridad.' }, { status: 422 });
    }

    const payload = { question: generated.question, options: generated.options };
    const { data: activity, error: activityError } = await db.from('educational_activities').insert({
      user_id: auth.user.id,
      story_id: storyId ?? null,
      character_id: characterId ?? null,
      learner_id: learnerId ?? null,
      activity_type: type,
      age,
      title: generated.title,
      instructions: generated.instructions,
      payload,
    }).select('id,activity_type,age,title,instructions,payload,story_id,character_id,created_at').single();

    if (activityError || !activity || typeof activity.id !== 'string') throw new Error('ACTIVITY_INSERT_FAILED');
    const activityId = activity.id;

    try {
      await saveEducationalAnswerKey({
        activityId,
        answerKey: generated.answerKey,
        explanation: generated.explanation,
      });
    } catch (keyError) {
      await deleteEducationalActivity(activityId, auth.user.id);
      throw keyError;
    }

    return NextResponse.json({
      activity: { ...activity, payload: { question: generated.question, options: generated.options } },
    }, { status: 201 });
  } catch (error) {
    console.error('activity_generation_error', error instanceof Error ? error.name : 'unknown');
    return NextResponse.json({ error: 'No se pudo generar la actividad' }, { status: 500 });
  }
}
