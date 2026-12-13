import { Pool, type PoolClient, type QueryResultRow } from '@neondatabase/serverless';
import { required } from '../../http';

export type DatabaseClient = PoolClient;

/** Never share WebSocket connections across Cloudflare requests. */
function createPool() {
  return new Pool({ connectionString: required('DATABASE_URL'), max: 1, connectionTimeoutMillis: 8000 });
}

export async function query<T extends QueryResultRow = QueryResultRow>(sql: string, values: unknown[] = [], client?: DatabaseClient) {
  if (client) return client.query<T>(sql, values);
  const pool = createPool();
  try { return await pool.query<T>(sql, values); }
  finally { await pool.end(); }
}

/** Interactive transactions preserve row locks and atomic payment-state changes. */
export async function transaction<T>(work: (client: DatabaseClient) => Promise<T>) {
  const pool = createPool();
  try {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally { client.release(); }
  } finally { await pool.end(); }
}
