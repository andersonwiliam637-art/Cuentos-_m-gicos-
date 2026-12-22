import { NextResponse } from 'next/server';
import { createClient } from '@/lib/backend/server';
import { createStorySchema } from '@/lib/validation/story';
import { generateStory } from '@/lib/ai/story';
import { moderateChildInput, moderateChildOutput, moderateWithHuggingFace } from '@/lib/safety/content';
import { recordSafetyEvent } from '@/lib/safety/events';
import { containsLikelyPersonalData, sanitizeExternalPromptText } from '@/lib/ai/pii';
import { enforceUserRateLimit } from '@/lib/security/rate-limit';

export async function GET() {
  const db = await createClient();
  const { data: auth } = await db.auth.getUser();
  if (!auth.user) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });

  const { data, error } = await db
    .from('stories')
    .select('id,title,protagonist_name,age_range,moral_lesson,is_premium,created_at,updated_at')
    .eq('user_id', auth.user.id)
    .order('created_at', { ascending: false })
    .limit(100);

  if (error) return NextResponse.json({ error: 'No se pudo cargar la biblioteca' }, { status: 500 });
  return NextResponse.json({ stories: data ?? [] });
}

export async function POST(request: Request) {
  const db = await createClient();
  let jobId: string | null = null;

  try {
    const { data: authData, error: authError } = await db.auth.getUser();
    if (authError || !authData.user) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });

    if (!(await enforceUserRateLimit(db, 'story_generation'))) {
      await recordSafetyEvent({ userId: authData.user.id, eventType: 'rate_limited', source: 'story', riskCode: 'story_generation_rate_limit' });
      return NextResponse.json({ error: 'Demasiadas solicitudes. Espera un minuto e inténtalo de nuevo.' }, { status: 429 });
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'JSON inválido' }, { status: 400 });
    }

    const parsed = createStorySchema.safeParse(body);
    if (!parsed.success) return NextResponse.json({ error: 'Datos inválidos', details: parsed.error.flatten() }, { status: 400 });

    // The adult-selected nickname remains in the application boundary. It is not sent to HF.
    const moderationInput = [parsed.data.moralLesson, ...parsed.data.interests];
    if (moderationInput.some(containsLikelyPersonalData)) {
      return NextResponse.json({
        error: 'Quita correos, teléfonos o enlaces del tema. Los datos personales no se envían a los modelos de IA.',
      }, { status: 422 });
    }
    const safeModerationInput = moderationInput.map((value) => sanitizeExternalPromptText(value));
    const localInput = moderateChildInput(safeModerationInput);
    if (!localInput.allowed) {
      await recordSafetyEvent({ userId: authData.user.id, eventType: 'input_blocked', source: 'story', riskCode: localInput.riskCode });
      return NextResponse.json({ error: 'Ese tema no está disponible para Cuentos Mágicos.' }, { status: 422 });
    }

    let providerInput;
    try {
      providerInput = await moderateWithHuggingFace(safeModerationInput.join('\n'));
    } catch {
      return NextResponse.json({ error: 'La comprobación de seguridad no está disponible. Inténtalo de nuevo.' }, { status: 503 });
    }
    if (!providerInput.allowed) {
      await recordSafetyEvent({ userId: authData.user.id, eventType: 'input_blocked', source: 'story', riskCode: providerInput.riskCode });
      return NextResponse.json({ error: 'Ese tema no está disponible para Cuentos Mágicos.' }, { status: 422 });
    }

    const { data: reservation, error: quotaError } = await db.rpc('reserve_story_generation', { p_user_id: authData.user.id });
    const quotaValue = Array.isArray(reservation) ? reservation[0] : reservation;
    const quota = quotaValue && typeof quotaValue === 'object'
      ? quotaValue as Record<string, unknown>
      : null;
    if (quotaError) return NextResponse.json({ error: 'No se pudo reservar la generación' }, { status: 500 });
    if (quota?.allowed !== true || typeof quota.job_id !== 'string') {
      return NextResponse.json({ error: 'Límite de cuentos alcanzado', used: quota?.used, limit: quota?.limit_count }, { status: 403 });
    }

    jobId = quota.job_id;
    const generated = await generateStory(parsed.data);
    const generatedText = [
      generated.title,
      generated.story,
      generated.learningObjective,
      generated.comprehensionQuestion,
    ].join('\n');

    const localOutput = moderateChildOutput(generatedText);
    if (containsLikelyPersonalData(generatedText)) {
      await recordSafetyEvent({
        userId: authData.user.id,
        eventType: 'output_blocked',
        source: 'story',
        riskCode: 'generated_output_contains_contact_data',
      });
      throw new Error('SAFE_OUTPUT_REJECTED');
    }
    const moderationSafeOutput = generatedText
      .split(parsed.data.protagonistName).join('el personaje');
    const providerOutput = await moderateWithHuggingFace(moderationSafeOutput);
    if (!localOutput.allowed || !providerOutput.allowed) {
      await recordSafetyEvent({
        userId: authData.user.id,
        eventType: 'output_blocked',
        source: 'story',
        riskCode: localOutput.allowed ? providerOutput.riskCode : localOutput.riskCode,
      });
      throw new Error('SAFE_OUTPUT_REJECTED');
    }

    const { data: story, error: insertError } = await db.from('stories').insert({
      user_id: authData.user.id,
      title: generated.title,
      protagonist_name: parsed.data.protagonistName,
      age_range: String(parsed.data.age),
      moral_lesson: parsed.data.moralLesson,
      story_content: generated.story,
      is_premium: false,
    }).select('id,title,story_content,created_at').single();

    if (insertError || !story) throw new Error('STORY_INSERT_FAILED');

    const { error: completeError } = await db.rpc('complete_story_generation', { p_job_id: jobId, p_story_id: String(story.id) });
    if (completeError) throw new Error('GENERATION_COMPLETION_FAILED');

    jobId = null;
    return NextResponse.json({
      story,
      learningObjective: generated.learningObjective,
      comprehensionQuestion: generated.comprehensionQuestion,
    });
  } catch (error) {
    if (jobId) {
      const { error: failError } = await db.rpc('fail_story_generation', {
        p_job_id: jobId,
        p_error_code: error instanceof Error ? error.message.slice(0, 120) : 'generation_failed',
      });
      if (failError) console.error('story_generation_reservation_cleanup_failed', { code: failError.code });
    }
    console.error('story_generation_error', error instanceof Error ? error.name : 'unknown');
    return NextResponse.json({ error: 'No se pudo crear el cuento. Inténtalo de nuevo.' }, { status: 500 });
  }
}
