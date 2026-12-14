import { LoginEntry } from '../../components/login-entry';
import { configuration } from '../../lib/config/environment';
export const dynamic = 'force-dynamic';
export default async function LoginPage({ searchParams }: { searchParams: Promise<{ sign_in?: string; next?: string }> }) {
  const { sign_in, next } = await searchParams;
  return <LoginEntry connected={configuration().workspaceReady} signInStatus={sign_in} next={next}/>;
}
