const TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

type TurnstileVerifyResponse = {
  success?: boolean;
  hostname?: string;
};

export async function verifyTurnstileToken(token: FormDataEntryValue | null): Promise<boolean> {
  const enforced = (process.env.TURNSTILE_ENFORCED ?? 'false').trim().toLowerCase() === 'true';
  if (!enforced) return true;

  const secret = (process.env.TURNSTILE_SECRET_KEY ?? '').trim();
  if (!secret || typeof token !== 'string' || !token.trim()) return false;

  const configuredHosts = (process.env.TURNSTILE_EXPECTED_HOSTNAMES ?? '')
    .split(',')
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean);
  let allowedHosts = new Set(configuredHosts);

  if (allowedHosts.size === 0 && process.env.APP_PUBLIC_URL) {
    try {
      allowedHosts = new Set([new URL(process.env.APP_PUBLIC_URL).hostname.toLowerCase()]);
    } catch {
      return false;
    }
  }
  if (allowedHosts.size === 0) return false;

  try {
    const response = await fetch(TURNSTILE_VERIFY_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ secret, response: token.trim() }),
      cache: 'no-store',
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return false;
    const result = await response.json() as TurnstileVerifyResponse;
    const hostname = String(result.hostname ?? '').trim().toLowerCase();
    return result.success === true && allowedHosts.has(hostname);
  } catch {
    return false;
  }
}
