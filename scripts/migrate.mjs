import { readFile } from 'node:fs/promises';
import pg from 'pg';

if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL before applying the schema.');
const database = new pg.Client({ connectionString: process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL, connectionTimeoutMillis: 8000 });
await database.connect();
try {
  await database.query(await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8'));
  console.log('Kriv PostgreSQL schema is ready.');
} finally {
  await database.end();
}
