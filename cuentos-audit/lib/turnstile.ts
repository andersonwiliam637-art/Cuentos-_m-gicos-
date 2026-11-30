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
    const allowedHosts = new Set(
      (process.env.TURNSTILE_EXPECTED_HOSTNAMES ?? '')
        .split(',')
        .map((host) => host.trim().toLowerCase())
        .filter(Boolean),
    );
    const hostname = String(result.hostname ?? '').trim().toLowerCase();
    return result.success === true && (allowedHosts.size === 0 || allowedHosts.has(hostname));
  } catch {
    return false;
  }
}
