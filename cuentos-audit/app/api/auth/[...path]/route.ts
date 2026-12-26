import { NextResponse } from 'next/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type RouteContext = {
  params: Promise<{ path: string[] }>;
};

const HOP_BY_HOP_HEADERS = [
  'connection',
  'content-length',
  'content-encoding',
  'transfer-encoding',
  'host',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'upgrade',
];

async function proxyNeonAuth(request: Request, context: RouteContext) {
  const baseUrl = process.env.NEON_AUTH_BASE_URL?.trim();
  if (!baseUrl) {
    return NextResponse.json({ error: 'Autenticación no configurada.' }, { status: 503 });
  }

  const { path = [] } = await context.params;
  if (path.some((segment) => segment === '.' || segment === '..' || segment.includes('/'))) {
    return NextResponse.json({ error: 'Ruta de autenticación inválida.' }, { status: 400 });
  }

  const target = new URL(`${baseUrl.replace(/\/$/, '')}/${path.map(encodeURIComponent).join('/')}`);
  target.search = new URL(request.url).search;

  const headers = new Headers(request.headers);
  for (const name of HOP_BY_HOP_HEADERS) headers.delete(name);
  headers.delete('x-forwarded-host');
  headers.delete('x-forwarded-proto');
  headers.delete('forwarded');

  const method = request.method.toUpperCase();
  const hasBody = !['GET', 'HEAD'].includes(method);
  const body = hasBody ? await request.arrayBuffer() : undefined;

  let upstream: Response;
  try {
    upstream = await fetch(target, {
      method,
      headers,
      body,
      cache: 'no-store',
      redirect: 'manual',
      signal: AbortSignal.timeout(15000),
    });
  } catch (error) {
    console.error('neon_auth_proxy_upstream_failed', {
      name: error instanceof Error ? error.name : 'unknown',
    });
    return NextResponse.json({ error: 'No se pudo conectar con Neon Auth.' }, { status: 502 });
  }

  const responseHeaders = new Headers();
  upstream.headers.forEach((value, name) => {
    if (!HOP_BY_HOP_HEADERS.includes(name.toLowerCase()) && name.toLowerCase() !== 'set-cookie') {
      responseHeaders.set(name, value);
    }
  });
  responseHeaders.set('Cache-Control', 'no-store');

  const getSetCookie = Reflect.get(upstream.headers, 'getSetCookie') as (() => string[]) | undefined;
  const cookies = getSetCookie ? getSetCookie.call(upstream.headers) : [];
  for (const cookie of cookies) {
    responseHeaders.append('Set-Cookie', cookie.replace(/;\s*Domain=[^;]*/gi, ''));
  }

  const noBody = method === 'HEAD' || upstream.status === 204 || upstream.status === 304;
  const responseBody = noBody ? null : await upstream.arrayBuffer();
  return new NextResponse(responseBody, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: responseHeaders,
  });
}

export const GET = proxyNeonAuth;
export const POST = proxyNeonAuth;
export const PUT = proxyNeonAuth;
export const PATCH = proxyNeonAuth;
export const DELETE = proxyNeonAuth;
export const OPTIONS = proxyNeonAuth;
export const HEAD = proxyNeonAuth;
