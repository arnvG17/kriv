import { LoginEntry } from '../../components/login-entry';
import { configuration } from '../../lib/config/environment';
import { dummyLoginEnabled } from '../../lib/dummy-auth';
export const dynamic = 'force-dynamic';
export default async function LoginPage({ searchParams }: { searchParams: Promise<{ sign_in?: string; next?: string; role?: string; reason?: string }> }) {
  const { sign_in, next, role, reason } = await searchParams;
  const selectedRole = role === 'editor' || role === 'client' ? role : next?.includes('role=editor') ? 'editor' : next ? 'client' : undefined;
  return <LoginEntry connected={configuration().workspaceReady} signInStatus={sign_in} failureReason={reason} next={next} role={selectedRole} dummy={dummyLoginEnabled()}/>;
}
