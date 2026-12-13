import { Marketplace } from '../marketplace';
import { LoginEntry } from '../../components/login-entry';

export default async function DemoPage({ searchParams }: { searchParams: Promise<{ role?: string }> }) {
  const { role } = await searchParams;
  return role === 'client' || role === 'editor' ? <Marketplace live={false} initialRole={role}/> : <LoginEntry demo/>;
}
