import { googleOAuthClient } from '../lib/live-auth';
import { query, transaction } from '../lib/database';

// Local workerd probe only; this module is never a deployed app endpoint.
export default { async fetch() {
  const client = googleOAuthClient();
  let tokenResponse = 'unexpected-success';
  try { await client.getToken({ code: 'kriv-invalid-runtime-check', codeVerifier: 'a'.repeat(64) }); }
  catch (error) {
    const response = (error as { response?: { data?: { error?: unknown } } }).response;
    tokenResponse = response?.data?.error === 'invalid_grant' ? 'invalid_grant' : 'unreadable-or-unexpected-response';
  }
  const certs = await client.getFederatedSignonCertsAsync();
  await transaction(async c => { await query('SELECT 1', [], c); });
  return Response.json({ tokenResponse, certificates: Object.keys(certs.certs).length > 0, databaseTransaction: true });
}};
