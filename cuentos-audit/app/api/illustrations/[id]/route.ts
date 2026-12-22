import { NextResponse } from 'next/server';
import { createClient } from '@/lib/backend/server';
import { getStoryArtUrl } from '@/lib/storage/story-art';

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const db = await createClient();
  const { data: auth } = await db.auth.getUser();
  if (!auth.user) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });

  const { id } = await params;
  const { data: illustration, error } = await db.from('illustrations')
    .select('id,image_url,generation_status,story_id,position')
    .eq('id', id)
    .single();

  if (error || !illustration) return NextResponse.json({ error: 'Ilustración no encontrada' }, { status: 404 });

  // RLS on the illustrations row is the ownership check; image keys are never
  // exposed as public object URLs.
  if (typeof illustration.image_url !== 'string' || !illustration.image_url) {
    return NextResponse.json({ illustration });
  }

  try {
    const signedUrl = await getStoryArtUrl(illustration.image_url);
    return NextResponse.json({ illustration: { ...illustration, signedUrl } });
  } catch (cause) {
    console.error('illustration_signed_url_failed', cause instanceof Error ? cause.name : 'unknown');
    return NextResponse.json({ error: 'No se pudo obtener la imagen' }, { status: 500 });
  }
}
