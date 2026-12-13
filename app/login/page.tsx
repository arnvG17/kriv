import { LoginEntry } from '../../components/login-entry';
import { configuration } from '../../lib/config/environment';
export const dynamic = 'force-dynamic';
export default async function LoginPage({ searchParams }: { searchParams: Promise<{ sign_in?: string }> }) {
  const { sign_in } = await searchParams;
  return <LoginEntry demo={false} connected={configuration().workspaceReady} signInStatus={sign_in}/>;
}
