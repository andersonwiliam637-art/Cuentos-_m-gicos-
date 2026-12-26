import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { enforceUserRateLimit } from '@/lib/supabase/rate-limit';
import { moderateChildOutput } from '@/lib/safety/content';
import { recordSafetyEvent } from '@/lib/safety/events';

export const runtime = 'nodejs';

const sampleStory = {
  title: 'Luma y la semilla valiente',
  protagonistName: 'Luma',
  ageRange: '7',
  moralLesson: 'La paciencia y la ayuda de los demás hacen crecer cosas maravillosas.',
  content: `Una mañana, Luma encontró una semilla pequeñita junto al camino. La guardó con cuidado en la palma de su mano y decidió plantarla en una maceta del jardín.

—¿Cuándo tendrá flores? —preguntó.

Su abuela sonrió y le explicó que las plantas necesitan tiempo, agua, luz y cariño. Luma llenó la maceta con tierra, hizo un pequeño agujero y dejó allí la semilla. Después la cubrió suavemente.

Cada mañana le llevaba un poquito de agua. Pasaron varios días y no ocurrió nada. Luma comenzó a impacientarse.

—Tal vez la semilla no quiere crecer —dijo con tristeza.

Entonces llegó su amigo Tomás. Juntos observaron la maceta y notaron que estaba en un rincón con poca luz. La llevaron cerca de la ventana y acordaron cuidarla por turnos.

Unos días después apareció un brote verde. Luma dio un salto de alegría. ¡La semilla estaba despertando!

Con el paso de las semanas, el brote creció y mostró una flor amarilla que parecía un pequeño sol. Luma invitó a Tomás y a su abuela a verla.

—Lo conseguimos entre todos —dijo.

La abuela respondió:

—La naturaleza nos enseña que las cosas importantes necesitan paciencia. Y cuando compartimos el trabajo, la alegría también se multiplica.

Desde aquel día, Luma cuidó su jardín y recordó que cada pequeño esfuerzo puede convertirse en algo hermoso.`,
};

export async function POST() {
  if (process.env.VERCEL_ENV !== 'preview' || process.env.SAMPLE_STORY_TEST_ENABLED !== 'true') {
    return NextResponse.json({ error: 'La función de cuentos de muestra solo está disponible en pruebas.' }, { status: 404 });
  }

  const client = await createClient();
  let jobId: string | null = null;

  try {
    const { data: auth, error: authError } = await client.auth.getUser();
    if (authError || !auth.user) {
      return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
    }

    if (!(await enforceUserRateLimit(client, 'story_generation'))) {
      await recordSafetyEvent({
        userId: auth.user.id,
        eventType: 'rate_limited',
        source: 'story',
        riskCode: 'sample_story_rate_limit',
      });
      return NextResponse.json({ error: 'Demasiadas solicitudes. Inténtalo de nuevo en un minuto.' }, { status: 429 });
    }

    const outputSafety = moderateChildOutput(`${sampleStory.title}\n${sampleStory.content}\n${sampleStory.moralLesson}`);
    if (!outputSafety.allowed) {
      return NextResponse.json({ error: 'El cuento de muestra no superó la validación de seguridad.' }, { status: 422 });
    }

    const { data: reservationData, error: reservationError } = await client.rpc(
      'reserve_story_generation',
      { p_user_id: auth.user.id },
    );
    const reservation = Array.isArray(reservationData) ? reservationData[0] : reservationData;

    if (reservationError) throw new Error('STORY_RESERVATION_FAILED');
    if (!reservation?.allowed || !reservation.job_id) {
      return NextResponse.json({
        error: 'Has alcanzado el límite de cuentos de tu plan.',
        used: reservation?.used,
        limit: reservation?.limit_count,
      }, { status: 403 });
    }

    jobId = reservation.job_id;

    const { data: story, error: insertError } = await client.from('stories').insert({
      user_id: auth.user.id,
      title: sampleStory.title,
      protagonist_name: sampleStory.protagonistName,
      age_range: sampleStory.ageRange,
      moral_lesson: sampleStory.moralLesson,
      story_content: sampleStory.content,
      is_premium: false,
    }).select('id,title,protagonist_name,age_range,moral_lesson,story_content,created_at').single();

    if (insertError || !story) throw new Error(`SAMPLE_STORY_INSERT_FAILED:${insertError?.code ?? 'unknown'}`);

    const { error: completionError } = await client.rpc('complete_story_generation', {
      p_job_id: jobId,
      p_story_id: story.id,
    });
    if (completionError) throw new Error('STORY_COMPLETION_FAILED');

    jobId = null;
    return NextResponse.json({
      story,
      notice: 'Cuento de muestra guardado en tu biblioteca. Este ejemplo es preescrito; no fue generado por IA.',
    });
  } catch (error) {
    if (jobId) {
      const { error: cleanupError } = await client.rpc('fail_story_generation', {
        p_job_id: jobId,
        p_error_code: error instanceof Error ? error.message.slice(0, 100) : 'sample_story_failed',
      });
      if (cleanupError) {
        console.error('sample_story_reservation_cleanup_failed', { code: cleanupError.code });
      }
    }
    console.error('sample_story_creation_failed', {
      name: error instanceof Error ? error.name : 'unknown',
    });
    return NextResponse.json({ error: 'No se pudo guardar el cuento de muestra. Inténtalo de nuevo.' }, { status: 500 });
  }
}
