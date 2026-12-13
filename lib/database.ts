// Domain modules use this boundary; only the adapter knows the database provider.
export { query, transaction } from './server/database/neon';
export type { DatabaseClient } from './server/database/neon';
