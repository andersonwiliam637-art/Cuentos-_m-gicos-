import { createHash, createHmac, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import postgres from 'postgres';

const REGION = process.env.AWS_REGION || 'us-east-1';
const MIGRATIONS = [
  '000_roles.sql',
  '001_application_schema.sql',
  '002_payment_intents_and_entitlements.sql',
  '003_guardian_consent_audit.sql',
];

function required(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(name + '_NOT_CONFIGURED');
  return value;
}

function quoteSqlLiteral(value) {
  return "'" + value.replaceAll("'", "''") + "'";
}

function stripOuterTransaction(source) {
  const leading = source.match(/^(?:(?:\\s+)|(?:--[^\\n]*(?:\\n|$))|(?:\\*[\\s\\S]*?\\*\\/))*/);
  const prefix = leading?.[0] ?? '';
  let body = source.slice(prefix.length);
  if (/^begin\\s*;/i.test(body)) body = body.replace(/^begin\\s*;/i, '');
  body = body.replace(/\\s*commit\\s*;\\s*$/i, '\\n');
  return prefix + body;
}

function sha256(value) {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function hmac(key, value) {
  return createHmac('sha256', key).update(value, 'utf8').digest();
}

async function getTaskCredentials() {
  const relative = process.env.AWS_CONTAINER_CREDENTIALS_RELATIVE_URI;
  if (!relative || !relative.startsWith('/')) {
    throw new Error('ECS_TASK_ROLE_CREDENTIALS_NOT_AVAILABLE');
  }
  const response = await fetch('http://169.254.170.2' + relative, {
    signal: AbortSignal.timeout(5000),
    cache: 'no-store',
  });
  if (!response.ok) throw new Error('ECS_TASK_ROLE_CREDENTIALS_HTTP_' + response.status);
  const credentials = await response.json();
  if (!credentials.AccessKeyId || !credentials.SecretAccessKey || !credentials.Token) {
    throw new Error('ECS_TASK_ROLE_CREDENTIALS_INVALID');
  }
  return credentials;
}

async function secretsManagerRequest(target, input) {
  const credentials = await getTaskCredentials();
  const host = 'secretsmanager.' + REGION + '.amazonaws.com';
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\\.\\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const body = JSON.stringify(input);
  const canonicalHeaders = [
    ['content-type', 'application/x-amz-json-1.1'],
    ['host', host],
    ['x-amz-date', amzDate],
    ['x-amz-security-token', credentials.Token.trim()],
    ['x-amz-target', target],
  ].map(([key, value]) => key + ':' + String(value).trim() + '\\n').join('');
  const signedHeaders = 'content-type;host;x-amz-date;x-amz-security-token;x-amz-target';
  const canonicalRequest = [
    'POST',
    '/',
    '',
    canonicalHeaders,
    signedHeaders,
    sha256(body),
  ].join('\\n');
  const scope = dateStamp + '/' + REGION + '/secretsmanager/aws4_request';
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    scope,
    sha256(canonicalRequest),
  ].join('\\n');

  const dateKey = hmac('AWS4' + credentials.SecretAccessKey, dateStamp);
  const regionKey = hmac(dateKey, REGION);
  const serviceKey = hmac(regionKey, 'secretsmanager');
  const signingKey = hmac(serviceKey, 'aws4_request');
  const signature = createHmac('sha256', signingKey).update(stringToSign, 'utf8').digest('hex');
  const authorization = 'AWS4-HMAC-SHA256 Credential=' + credentials.AccessKeyId + '/' + scope +
    ', SignedHeaders=' + signedHeaders + ', Signature=' + signature;

  const response = await fetch('https://' + host + '/', {
    method: 'POST',
    headers: {
      'content-type': 'application/x-amz-json-1.1',
      'x-amz-date': amzDate,
      'x-amz-security-token': credentials.Token,
      'x-amz-target': target,
      authorization,
    },
    body,
    signal: AbortSignal.timeout(15000),
    cache: 'no-store',
  });
  const responseText = await response.text();
  if (!response.ok) {
    throw new Error(target.replace('secretsmanager.', '') + '_FAILED_HTTP_' + response.status);
  }
  try {
    return JSON.parse(responseText);
  } catch {
    throw new Error('SECRETS_MANAGER_INVALID_RESPONSE');
  }
}

async function readSecretJson(secretArn) {
  const response = await secretsManagerRequest('secretsmanager.GetSecretValue', {
    SecretId: secretArn,
    VersionStage: 'AWSCURRENT',
  });
  if (typeof response.SecretString !== 'string') throw new Error('SECRET_STRING_NOT_AVAILABLE');
  try {
    return JSON.parse(response.SecretString);
  } catch {
    throw new Error('SECRET_JSON_INVALID');
  }
}

function existingPassword(secretValue, fieldName, expectedUser, expectedHost) {
  const value = secretValue?.[fieldName];
  if (typeof value !== 'string' || !value.startsWith('postgres')) return null;
  try {
    const url = new URL(value);
    const user = decodeURIComponent(url.username);
    const password = decodeURIComponent(url.password);
    if (!['postgres:', 'postgresql:'].includes(url.protocol)) return null;
    if (user !== expectedUser || url.hostname !== expectedHost || !password || password.startsWith('REPLACE')) return null;
    return password;
  } catch {
    return null;
  }
}

function connectionUrl(user, password, host, port, database) {
  return 'postgresql://' + encodeURIComponent(user) + ':' + encodeURIComponent(password) +
    '@' + host + ':' + port + '/' + encodeURIComponent(database) + '?sslmode=require';
}

async function main() {
  const host = required('RDS_MASTER_HOST');
  const username = required('RDS_MASTER_USERNAME');
  const masterPassword = required('RDS_MASTER_PASSWORD');
  const port = Number(process.env.RDS_MASTER_PORT || 5432);
  const database = process.env.RDS_MASTER_DATABASE || 'cuentos_magicos';
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('RDS_MASTER_PORT_INVALID');

  const appSecretArn = required('APPLICATION_DATABASE_SECRET_ARN');
  const serviceSecretArn = required('SERVICE_DATABASE_SECRET_ARN');

  const [appSecret, serviceSecret] = await Promise.all([
    readSecretJson(appSecretArn),
    readSecretJson(serviceSecretArn),
  ]);

  const appPassword = existingPassword(appSecret, 'DATABASE_URL', 'cm_app', host)
    ?? randomBytes(32).toString('base64url');
  const servicePassword = existingPassword(serviceSecret, 'DATABASE_SERVICE_URL', 'cm_service', host)
    ?? randomBytes(32).toString('base64url');

  const sql = postgres({
    host,
    port,
    database,
    username,
    password: masterPassword,
    ssl: 'require',
    max: 1,
    connect_timeout: 20,
    idle_timeout: 10,
    prepare: false,
  });

  try {
    await sql.unsafe(`
      create table if not exists public.schema_migrations (
        filename text primary key,
        applied_at timestamptz not null default now()
      )
    `);
    await sql.unsafe("select pg_advisory_lock(hashtextextended('cuentos-magicos-schema-migrations', 0))");

    for (const filename of MIGRATIONS) {
      const [applied] = await sql`
        select filename from public.schema_migrations where filename = ${filename}
      `;
      if (applied) continue;

      const migrationPath = path.join(process.cwd(), 'rds', 'migrations', filename);
      const source = await readFile(migrationPath, 'utf8');
      const migrationSql = stripOuterTransaction(source);

      await sql.begin(async (tx) => {
        await tx.unsafe(migrationSql);
        if (filename === '000_roles.sql') {
          await tx.unsafe('alter role cm_app with password ' + quoteSqlLiteral(appPassword));
          await tx.unsafe('alter role cm_service with password ' + quoteSqlLiteral(servicePassword));
        }
        await tx`
          insert into public.schema_migrations(filename)
          values (${filename})
        `;
      });
    }

    // Reassert the limited runtime-role passwords on retries, then persist only their
    // connection URLs in Secrets Manager. The RDS master credential never enters the app task.
    await sql.unsafe('alter role cm_app with password ' + quoteSqlLiteral(appPassword));
    await sql.unsafe('alter role cm_service with password ' + quoteSqlLiteral(servicePassword));

    const appUrl = connectionUrl('cm_app', appPassword, host, port, database);
    const serviceUrl = connectionUrl('cm_service', servicePassword, host, port, database);

    await secretsManagerRequest('secretsmanager.PutSecretValue', {
      SecretId: appSecretArn,
      SecretString: JSON.stringify({ DATABASE_URL: appUrl }),
    });
    await secretsManagerRequest('secretsmanager.PutSecretValue', {
      SecretId: serviceSecretArn,
      SecretString: JSON.stringify({ DATABASE_SERVICE_URL: serviceUrl }),
    });

    const [checks] = await sql`
      select
        to_regclass('public.profiles') is not null as profiles_ready,
        to_regclass('public.stories') is not null as stories_ready,
        to_regclass('public.guardian_consent_events') is not null as guardian_consent_ready,
        to_regclass('public.payment_intents') is not null as payment_intents_ready
    `;
    if (!checks?.profiles_ready || !checks?.stories_ready || !checks?.guardian_consent_ready || !checks?.payment_intents_ready) {
      throw new Error('DATABASE_SCHEMA_VALIDATION_FAILED');
    }

    const applied = await sql`select filename from public.schema_migrations order by filename`;
    console.log('database_migrations_complete', applied.map((row) => row.filename).join(','));
  } finally {
    try {
      await sql.unsafe("select pg_advisory_unlock(hashtextextended('cuentos-magicos-schema-migrations', 0))");
    } catch {
      // Connection teardown releases a session-level advisory lock.
    }
    await sql.end({ timeout: 5 });
  }
}

main().catch((error) => {
  console.error('database_migration_failed', {
    name: error instanceof Error ? error.name : 'UnknownError',
    code: error && typeof error === 'object' && 'code' in error ? String(error.code) : undefined,
  });
  process.exitCode = 1;
});
