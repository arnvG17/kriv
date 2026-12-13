import { redirect } from 'next/navigation';
import { headers } from 'next/headers';
import { NextRequest } from 'next/server';
import { Marketplace } from '../marketplace';
import { configuration } from '../../lib/config/environment';
import { getLiveUser } from '../../lib/live-auth';
import { applicationOrigin } from '../../lib/http';

export const dynamic = 'force-dynamic';

export default async function ConnectedApp({ searchParams }: { searchParams: Promise<{ role?: string }> }) {
  if (!configuration().workspaceReady) redirect('/login');
  const { role } = await searchParams;
  let user;
  try { user = await getLiveUser(new NextRequest(`${applicationOrigin()}/app`, { headers: await headers() })); }
  catch { redirect('/login?sign_in=unavailable'); }
  if (!user) redirect(`/login?role=${role === 'editor' ? 'editor' : 'client'}`);
  return <Marketplace live initialRole={role === 'editor' ? 'editor' : 'client'} />;
}
