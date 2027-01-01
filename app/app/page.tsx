import { redirect } from 'next/navigation';
import { headers } from 'next/headers';
import { NextRequest } from 'next/server';
import { Workspace } from '../../components/workspace';
import { configuration } from '../../lib/config/environment';
import { getLiveUser } from '../../lib/live-auth';
import { applicationOrigin } from '../../lib/http';

export const dynamic = 'force-dynamic';

export default async function ConnectedApp({ searchParams }: { searchParams: Promise<{ role?: string; project?: string; tab?: string; view?: string }> }) {
  const params = await searchParams;
  const destination = `/app?${new URLSearchParams(Object.entries(params).filter((entry): entry is [string,string] => typeof entry[1] === 'string')).toString()}`;
  const login = '/login?role=' + (params.role === 'editor' ? 'editor' : 'client') + '&next=' + encodeURIComponent(destination);
  if (!configuration().workspaceReady) redirect(login);
  let user;
  try { user = await getLiveUser(new NextRequest(`${applicationOrigin()}/app`, { headers: await headers() })); }
  catch { redirect(login + '&sign_in=unavailable'); }
  if (!user) redirect(login);
  return <Workspace/>;
}
