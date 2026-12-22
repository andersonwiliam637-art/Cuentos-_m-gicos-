import 'server-only';
import {
  CognitoIdentityProviderClient,
  ConfirmSignUpCommand,
  InitiateAuthCommand,
  RespondToAuthChallengeCommand,
  RevokeTokenCommand,
  ResendConfirmationCodeCommand,
  SignUpCommand,
  type AuthenticationResultType,
} from '@aws-sdk/client-cognito-identity-provider';
import { CognitoJwtVerifier } from 'aws-jwt-verify';
import type { JwtPayload } from 'aws-jwt-verify/jwt-model';
import { cookies } from 'next/headers';

const REGION = process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION || 'us-east-1';
const USER_POOL_ID = process.env.COGNITO_USER_POOL_ID || '';
const CLIENT_ID = process.env.COGNITO_CLIENT_ID || '';
const ID_COOKIE = 'cm_id_token';
const REFRESH_COOKIE = 'cm_refresh_token';

let client: CognitoIdentityProviderClient | undefined;
let verifier: ReturnType<typeof CognitoJwtVerifier.create> | undefined;

function getClient() {
  if (!USER_POOL_ID || !CLIENT_ID) throw new Error('COGNITO_NOT_CONFIGURED');
  client ??= new CognitoIdentityProviderClient({ region: REGION });
  return client;
}

function getVerifier() {
  if (!USER_POOL_ID || !CLIENT_ID) throw new Error('COGNITO_NOT_CONFIGURED');
  verifier ??= CognitoJwtVerifier.create({
    userPoolId: USER_POOL_ID,
    tokenUse: 'id',
    clientId: CLIENT_ID,
  });
  return verifier;
}

function normalizeEmail(email: string) {
  return email.trim().toLowerCase();
}

function cookieOptions(maxAge: number) {
  const secureSetting = process.env.AUTH_COOKIE_SECURE;
  const secure = secureSetting === undefined
    ? process.env.NODE_ENV === 'production'
    : secureSetting === 'true';

  return {
    httpOnly: true,
    secure,
    sameSite: 'lax' as const,
    path: '/',
    maxAge,
  };
}

async function selectEmailOtp(email: string, session?: string) {
  const first = await getClient().send(new InitiateAuthCommand({
    ClientId: CLIENT_ID,
    AuthFlow: 'USER_AUTH',
    Session: session,
    AuthParameters: {
      USERNAME: normalizeEmail(email),
      PREFERRED_CHALLENGE: 'EMAIL_OTP',
    },
  }));

  if (first.AuthenticationResult?.IdToken) {
    return { authenticated: first.AuthenticationResult };
  }

  if (first.ChallengeName === 'SELECT_CHALLENGE' && first.Session) {
    const selected = await getClient().send(new RespondToAuthChallengeCommand({
      ClientId: CLIENT_ID,
      ChallengeName: 'SELECT_CHALLENGE',
      Session: first.Session,
      ChallengeResponses: {
        USERNAME: normalizeEmail(email),
        ANSWER: 'EMAIL_OTP',
      },
    }));
    if (selected.AuthenticationResult?.IdToken) {
      return { authenticated: selected.AuthenticationResult };
    }
    if (selected.ChallengeName === 'EMAIL_OTP' && selected.Session) {
      return { challenge: selected.Session };
    }
    throw new Error('COGNITO_UNEXPECTED_CHALLENGE');
  }

  if (first.ChallengeName === 'EMAIL_OTP' && first.Session) {
    return { challenge: first.Session };
  }
  throw new Error('COGNITO_EMAIL_OTP_UNAVAILABLE');
}

export async function startEmailOtp(email: string, intent: 'login' | 'register' = 'login') {
  const normalizedEmail = normalizeEmail(email);

  if (intent === 'register') {
    try {
      const signUp = await getClient().send(new SignUpCommand({
        ClientId: CLIENT_ID,
        Username: normalizedEmail,
        UserAttributes: [{ Name: 'email', Value: normalizedEmail }],
      }));
      return { kind: 'signup' as const, session: signUp.Session ?? '' };
    } catch (error) {
      const name = error instanceof Error ? error.name : '';
      if (name === 'UsernameExistsException') {
        try {
          await getClient().send(new ResendConfirmationCodeCommand({
            ClientId: CLIENT_ID,
            Username: normalizedEmail,
          }));
          return { kind: 'signup' as const, session: '' };
        } catch (resendError) {
          const resendName = resendError instanceof Error ? resendError.name : '';
          if (resendName === 'NotAuthorizedException') throw new Error('ACCOUNT_ALREADY_EXISTS');
          throw resendError;
        }
      }
      throw error;
    }
  }

  try {
    const result = await selectEmailOtp(normalizedEmail);
    if ('authenticated' in result && result.authenticated) {
      return { kind: 'authenticated' as const, tokens: result.authenticated };
    }
    if ('challenge' in result) return { kind: 'login' as const, session: result.challenge };
    throw new Error('COGNITO_EMAIL_OTP_UNAVAILABLE');
  } catch (error) {
    const name = error instanceof Error ? error.name : '';
    if (name === 'UserNotFoundException' || name === 'ResourceNotFoundException') {
      throw new Error('ACCOUNT_NOT_FOUND');
    }
    throw error;
  }
}

export async function verifyEmailOtp(input: {
  email: string;
  code: string;
  session: string;
  kind: 'signup' | 'login';
}): Promise<{ authenticated: true } | { authenticated: false; nextChallengeSession: string }> {
  if (!/^[0-9]{6,8}$/.test(input.code)) throw new Error('INVALID_OTP_FORMAT');
  const sdk = getClient();
  const email = normalizeEmail(input.email);

  if (input.kind === 'signup') {
    const confirmation = await sdk.send(new ConfirmSignUpCommand({
      ClientId: CLIENT_ID,
      Username: email,
      ConfirmationCode: input.code,
      Session: input.session || undefined,
    }));
    const signIn = await selectEmailOtp(email, confirmation.Session);
    if ('authenticated' in signIn && signIn.authenticated) {
      await writeAuthCookies(signIn.authenticated);
      return { authenticated: true };
    }
    if ('challenge' in signIn) {
      return { authenticated: false, nextChallengeSession: signIn.challenge };
    }
    throw new Error('COGNITO_FIRST_SIGNIN_FAILED');
  }

  const result = await sdk.send(new RespondToAuthChallengeCommand({
    ClientId: CLIENT_ID,
    ChallengeName: 'EMAIL_OTP',
    Session: input.session,
    ChallengeResponses: {
      USERNAME: email,
      EMAIL_OTP: input.code,
    },
  }));
  if (!result.AuthenticationResult?.IdToken) throw new Error('COGNITO_AUTHENTICATION_FAILED');
  await writeAuthCookies(result.AuthenticationResult);
  return { authenticated: true };
}

export async function writeAuthCookies(tokens: AuthenticationResultType) {
  const store = await cookies();
  if (!tokens.IdToken || !tokens.RefreshToken) throw new Error('COGNITO_TOKEN_RESPONSE_INCOMPLETE');
  await store.set(ID_COOKIE, tokens.IdToken, cookieOptions(tokens.ExpiresIn ?? 3600));
  await store.set(REFRESH_COOKIE, tokens.RefreshToken, cookieOptions(60 * 60 * 24 * 30));
}

export async function clearAuthCookies() {
  const store = await cookies();
  const refreshToken = store.get(REFRESH_COOKIE)?.value;
  if (refreshToken && CLIENT_ID) {
    try {
      await getClient().send(new RevokeTokenCommand({ Token: refreshToken, ClientId: CLIENT_ID }));
    } catch {
      // Cookie revocation still proceeds if Cognito's revocation endpoint is unavailable.
    }
  }
  for (const name of [ID_COOKIE, REFRESH_COOKIE]) {
    try {
      await store.set(name, '', { ...cookieOptions(0), expires: new Date(0) });
    } catch {
      // Cookie mutation is unavailable in a read-only Server Component context.
    }
  }
}

async function refreshIdToken(refreshToken: string) {
  const response = await getClient().send(new InitiateAuthCommand({
    ClientId: CLIENT_ID,
    AuthFlow: 'REFRESH_TOKEN_AUTH',
    AuthParameters: { REFRESH_TOKEN: refreshToken },
  }));
  const auth = response.AuthenticationResult;
  if (!auth?.IdToken) throw new Error('COGNITO_REFRESH_FAILED');
  const store = await cookies();
  try {
    await store.set(ID_COOKIE, auth.IdToken, cookieOptions(auth.ExpiresIn ?? 3600));
  } catch {
    // Server Components cannot mutate cookies. The fresh token remains valid for this request.
  }
  return auth.IdToken;
}

export async function verifyIdToken(token: string): Promise<JwtPayload> {
  return getVerifier().verify(token);
}

export type AppUser = {
  id: string;
  email: string | null;
  email_verified: boolean;
  user_metadata: Record<string, unknown>;
};

export async function getCurrentUser(): Promise<AppUser | null> {
  const store = await cookies();
  const token = store.get(ID_COOKIE)?.value;
  const refresh = store.get(REFRESH_COOKIE)?.value;
  if (!token) return null;

  try {
    const payload = await verifyIdToken(token);
    const id = String(payload.sub || '');
    if (!id || payload.email_verified !== true) return null;
    return {
      id,
      email: typeof payload.email === 'string' ? payload.email : null,
      email_verified: true,
      user_metadata: {},
    };
  } catch {
    if (!refresh) return null;
    try {
      const refreshed = await refreshIdToken(refresh);
      const payload = await verifyIdToken(refreshed);
      const id = String(payload.sub || '');
      if (!id || payload.email_verified !== true) return null;
      return {
        id,
        email: typeof payload.email === 'string' ? payload.email : null,
        email_verified: true,
        user_metadata: {},
      };
    } catch {
      try { await clearAuthCookies(); } catch { /* Read-only request context. */ }
      return null;
    }
  }
}
