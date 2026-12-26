import 'server-only';
import postgres from 'postgres';
import { getCurrentUser } from '@/lib/auth/cognito';

export type AppUser = {
  id: string;
  email: string | null;
  user_metadata: Record<string, unknown>;
};

type DbRow = Record<string, unknown>;
type Result<T = unknown> = { data: T; error: null } | { data: null; error: { message: string; code?: string } };
type Operation = 'select' | 'insert' | 'update' | 'delete';
type Filter = { column: string; operator: 'eq' | 'in'; value: unknown };

const ALLOWED_TABLES = new Set([
  'profiles',
  'stories',
  'illustrations',
  'subscriptions',
  'story_usage',
  'story_generation_jobs',
  'characters',
  'educational_activities',
  'activity_attempts',
  'learner_profiles',
  'learner_progress',
  'payment_customers',
  'payment_orders',
  'payment_events',
  'safety_events',
  'api_rate_limits',
  'ai_monthly_usage',
]);

const RPC_ARGUMENTS: Record<string, string[]> = {
  check_rate_limit: ['p_bucket'],
  reserve_monthly_ai_usage: ['p_bucket'],
  reserve_story_generation: ['p_user_id'],
  complete_story_generation: ['p_job_id', 'p_story_id'],
  fail_story_generation: ['p_job_id', 'p_error_code'],
  reserve_illustration: ['p_story_id', 'p_character_id', 'p_prompt'],
  update_character: ['p_character_id', 'p_name', 'p_description', 'p_visual_traits', 'p_interests'],
  record_activity_attempt: ['p_activity_id', 'p_is_correct', 'p_feedback'],
  refresh_current_user_plan: [],
};

function database() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL_NOT_CONFIGURED');
  const globalForDatabase = globalThis as typeof globalThis & { __cuentosSql?: ReturnType<typeof postgres> };
  globalForDatabase.__cuentosSql ??= postgres(url, {
    max: 10,
    idle_timeout: 20,
    connect_timeout: 10,
    prepare: false,
  });
  return globalForDatabase.__cuentosSql;
}

function assertIdentifier(value: string) {
  if (!/^[a-z_][a-z0-9_]*$/i.test(value)) throw new Error('INVALID_SQL_IDENTIFIER');
  return value;
}

function columns(value: string) {
  if (value.trim() === '*') return '*';
  return value.split(',').map((item) => {
    const column = item.trim();
    assertIdentifier(column);
    return column;
  }).join(', ');
}

async function withUserContext<T>(userId: string, action: (tx: postgres.TransactionSql) => Promise<T>): Promise<T> {
  const sql = database();
  return sql.begin(async (tx) => {
    await tx.unsafe(
      "select set_config('app.user_id', $1, true), set_config('app.user_role', 'authenticated', true)",
      [userId],
    );
    return action(tx);
  }) as Promise<T>;
}

class QueryBuilder implements PromiseLike<{ data: unknown; error: null | { message: string; code?: string } }> {
  private operation: Operation = 'select';
  private selectedColumns = '*';
  private insertValues: Record<string, unknown> | null = null;
  private updateValues: Record<string, unknown> | null = null;
  private filters: Filter[] = [];
  private ordering: { column: string; ascending: boolean } | null = null;
  private rowLimit: number | null = null;
  private returning = false;
  private singleRow = false;

  constructor(private readonly userId: string, private readonly table: string) {
    if (!ALLOWED_TABLES.has(table)) throw new Error('TABLE_NOT_ALLOWED');
  }

  select(fields = '*') {
    this.selectedColumns = columns(fields);
    if (this.operation !== 'select') this.returning = true;
    return this;
  }

  insert(values: Record<string, unknown>) {
    this.operation = 'insert';
    this.insertValues = values;
    return this;
  }

  update(values: Record<string, unknown>) {
    this.operation = 'update';
    this.updateValues = values;
    return this;
  }

  delete() {
    this.operation = 'delete';
    return this;
  }

  eq(column: string, value: unknown) {
    this.filters.push({ column: assertIdentifier(column), operator: 'eq', value });
    return this;
  }

  in(column: string, value: unknown[]) {
    this.filters.push({ column: assertIdentifier(column), operator: 'in', value });
    return this;
  }

  order(column: string, options?: { ascending?: boolean }) {
    this.ordering = { column: assertIdentifier(column), ascending: options?.ascending ?? true };
    return this;
  }

  limit(value: number) {
    if (!Number.isInteger(value) || value < 0 || value > 1000) throw new Error('INVALID_QUERY_LIMIT');
    this.rowLimit = value;
    return this;
  }

  async single(): Promise<Result<DbRow>> {
    const result = await this.execute();
    if (result.error) return result as Result<DbRow>;
    const rows = Array.isArray(result.data) ? result.data : [];
    if (rows.length !== 1) {
      return { data: null, error: { message: 'Expected exactly one row', code: 'PGRST116' } };
    }
    return { data: rows[0] as DbRow, error: null };
  }

  then<TResult1 = { data: unknown; error: null | { message: string; code?: string } }, TResult2 = never>(
    onfulfilled?: ((value: { data: unknown; error: null | { message: string; code?: string } }) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): PromiseLike<TResult1 | TResult2> {
    return this.execute().then(onfulfilled, onrejected);
  }

  private buildWhere(values: unknown[]) {
    const fragments: string[] = [];
    for (const filter of this.filters) {
      const column = assertIdentifier(filter.column);
      if (filter.operator === 'eq') {
        values.push(filter.value);
        fragments.push(column + ' = $' + values.length);
      } else {
        values.push(filter.value);
        fragments.push(column + ' = any($' + values.length + ')');
      }
    }
    return fragments.length ? ' where ' + fragments.join(' and ') : '';
  }

  private buildQuery() {
    const values: unknown[] = [];
    const table = 'public.' + assertIdentifier(this.table);
    let query = '';

    if (this.operation === 'select') {
      query = 'select ' + this.selectedColumns + ' from ' + table + this.buildWhere(values);
      if (this.ordering) query += ' order by ' + this.ordering.column + (this.ordering.ascending ? ' asc' : ' desc');
      if (this.rowLimit !== null) {
        values.push(this.rowLimit);
        query += ' limit $' + values.length;
      }
    } else if (this.operation === 'insert') {
      const row = this.insertValues ?? {};
      const keys = Object.keys(row);
      if (!keys.length) throw new Error('INSERT_REQUIRES_VALUES');
      keys.forEach(assertIdentifier);
      values.push(...keys.map((key) => row[key]));
      const placeholders = keys.map((_, index) => '$' + (index + 1));
      query = 'insert into ' + table + ' (' + keys.join(', ') + ') values (' + placeholders.join(', ') + ')';
      if (this.returning) query += ' returning ' + this.selectedColumns;
    } else if (this.operation === 'update') {
      const row = this.updateValues ?? {};
      const keys = Object.keys(row);
      if (!keys.length) throw new Error('UPDATE_REQUIRES_VALUES');
      keys.forEach(assertIdentifier);
      values.push(...keys.map((key) => row[key]));
      const assignments = keys.map((key, index) => key + ' = $' + (index + 1));
      query = 'update ' + table + ' set ' + assignments.join(', ') + this.buildWhere(values);
      if (this.returning) query += ' returning ' + this.selectedColumns;
    } else {
      query = 'delete from ' + table + this.buildWhere(values);
      if (this.returning) query += ' returning ' + this.selectedColumns;
    }
    return { query, values };
  }

  private async execute(): Promise<{ data: unknown; error: null | { message: string; code?: string } }> {
    try {
      const { query, values } = this.buildQuery();
      const rows = await withUserContext(this.userId, async (tx) => tx.unsafe(query, values as postgres.ParameterOrJSON<never>[]));
      return { data: rows, error: null };
    } catch (error) {
      const cause = error as { message?: string; code?: string };
      return { data: null, error: { message: cause.message ?? 'Database query failed', code: cause.code } };
    }
  }
}

async function executeRpc(userId: string, name: string, args: Record<string, unknown>) {
  const allowedArgs = RPC_ARGUMENTS[name];
  if (!allowedArgs) return { data: null, error: { message: 'RPC not allowed', code: '42883' } };
  const parameters = allowedArgs.map((key) => args[key] ?? null);
  const placeholders = parameters.map((_, index) => '$' + (index + 1)).join(', ');
  const returnsRows = [
    'reserve_monthly_ai_usage',
    'reserve_story_generation',
    'reserve_illustration',
    'update_character',
  ].includes(name);
  const query = returnsRows
    ? 'select * from public.' + name + '(' + placeholders + ')'
    : 'select public.' + name + '(' + placeholders + ')';

  try {
    const data = await withUserContext(userId, async (tx) => tx.unsafe(query, parameters as postgres.ParameterOrJSON<never>[]));
    if (name === 'check_rate_limit') {
      const record = Array.isArray(data) ? data[0] as Record<string, unknown> | undefined : undefined;
      return { data: record ? Object.values(record)[0] === true : false, error: null };
    }
    if (name === 'complete_story_generation' || name === 'fail_story_generation') {
      return { data: null, error: null };
    }
    return { data, error: null };
  } catch (error) {
    const cause = error as { message?: string; code?: string };
    return { data: null, error: { message: cause.message ?? 'RPC failed', code: cause.code } };
  }
}

const planRefreshState = globalThis as typeof globalThis & { __cuentosPlanRefresh?: Map<string, number> };

export async function createClient() {
  const user = await getCurrentUser();
  if (user) {
    planRefreshState.__cuentosPlanRefresh ??= new Map<string, number>();
    const now = Date.now();
    const lastRefresh = planRefreshState.__cuentosPlanRefresh.get(user.id) ?? 0;
    if (now - lastRefresh >= 30_000) {
      const result = await executeRpc(user.id, 'refresh_current_user_plan', {});
      if (!result.error) planRefreshState.__cuentosPlanRefresh.set(user.id, now);
    }
  }
  return {
    auth: {
      getUser: async (): Promise<{ data: { user: AppUser | null }; error: null }> => ({
        data: { user },
        error: null,
      }),
    },
    from: (table: string) => new QueryBuilder(user?.id ?? '', table),
    rpc: async (name: string, args: Record<string, unknown> = {}) => {
      if (!user) return { data: null, error: { message: 'Not authenticated', code: '401' } };
      return executeRpc(user.id, name, args);
    },
  };
}

// Typed façade consumed by API routes. The authenticated id is bound at query creation.
export type AppDatabaseClient = Awaited<ReturnType<typeof createClient>>;
