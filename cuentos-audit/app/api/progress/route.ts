import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';

type LearnerRow = {
  id: string;
  nickname: string;
  age: number;
};

type LearnerProgressRow = {
  learner_id: string;
  stories_completed: number;
  activities_attempted: number;
  activities_correct: number;
  updated_at: string;
};

export async function GET() {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });

  const { data: learners, error } = await supabase
    .from('learner_profiles')
    .select('id,nickname,age')
    .order('created_at');

  if (error) return NextResponse.json({ error: 'No se pudieron cargar los perfiles' }, { status: 500 });

  const learnerRows = (learners ?? []) as LearnerRow[];
  const ids = learnerRows.map((learner: LearnerRow) => learner.id);
  if (!ids.length) return NextResponse.json({ progress: [] });

  const { data: progress } = await supabase
    .from('learner_progress')
    .select('learner_id,stories_completed,activities_attempted,activities_correct,updated_at')
    .in('learner_id', ids);

  const progressRows = (progress ?? []) as LearnerProgressRow[];
  return NextResponse.json({
    progress: learnerRows.map((learner: LearnerRow) => ({
      ...learner,
      ...progressRows.find((entry: LearnerProgressRow) => entry.learner_id === learner.id),
    })),
  });
}
