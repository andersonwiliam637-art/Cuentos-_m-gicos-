import { getAdminSql } from '@/lib/db/admin';

type SafetyEventType = 'input_blocked' | 'output_blocked' | 'generation_failed' | 'rate_limited';

export async function recordSafetyEvent(input: {
  userId: string;
  eventType: SafetyEventType;
  source: 'story' | 'illustration' | 'activity';
  riskCode?: string;
}) {
  try {
    const sql = getAdminSql();
    await sql`
      insert into public.safety_events(user_id,event_type,source,risk_code)
      values (
        ${input.userId}::uuid,
        ${input.eventType},
        ${input.source},
        ${input.riskCode?.slice(0,80) ?? null}
      )
    `;
  } catch (error) {
    console.error('safety_event_write_failed', {
      source: input.source,
      eventType: input.eventType,
      reason: error instanceof Error ? error.name : 'unknown',
    });
  }
}
