import { redirect } from 'next/navigation';
import { configuration } from '../lib/config/environment';

export const dynamic = 'force-dynamic';

export default function Home() {
  redirect(configuration().defaultPath);
}
