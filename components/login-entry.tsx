import Link from 'next/link';
import { ArrowUpRight, Clapperboard, Sparkles, ShieldCheck } from 'lucide-react';

export function LoginEntry({ demo, connected = false, signInStatus }: { demo: boolean; connected?: boolean; signInStatus?: string }) {
  const destination = (role: string) => demo ? `/demo?role=${role}` : connected ? `/api/auth/login?role=${role}` : '/login?sign_in=unavailable';
  return <main className="entry-shell">
    <header className="setup-header"><Link href="/" className="setup-logo">kriv.</Link><Link className="button button-outline" href={demo ? '/login' : '/demo'}>{demo ? 'Real sign in' : 'Try demo'}</Link></header>
    <section className="entry-intro"><span className="eyebrow">GOOD PEOPLE. GREAT CUTS.</span><h1>Your next big thing.<br /><em>Starts with a cut.</em></h1><p>One place to brief, create, review and get paid. Which side of the timeline are you on?</p></section>
    {!demo && signInStatus === 'failed' && <p className="error" role="alert">Google sign-in did not complete. Choose your role below to try again.</p>}
    {!demo && (!connected || signInStatus === 'unavailable') && <p className="error" role="alert">Sign-in is temporarily unavailable. Please try again later. You can explore the demo while we connect the service.</p>}
    <div className="entry-roles">
      <Link href={destination('client')} className="entry-role client"><Sparkles size={36}/><span className="eyebrow">I HAVE THE VISION</span><h2>I’m a client.</h2><p>Find your editor. Share footage. Leave frame-specific feedback and approve the final.</p><strong>{demo ? 'Enter client demo' : 'Client sign in with Google'} <ArrowUpRight/></strong></Link>
      <Link href={destination('editor')} className="entry-role editor"><Clapperboard size={36}/><span className="eyebrow">I MAKE THE MAGIC</span><h2>I’m an editor.</h2><p>Your briefs, source files, deliveries and revision notes. All in your own workspace.</p><strong>{demo ? 'Enter editor demo' : 'Editor sign in with Google'} <ArrowUpRight/></strong></Link>
    </div>
    <p className="entry-footnote"><ShieldCheck size={18}/>{demo ? 'No account needed. Real local files and review tools; simulated roles and payments.' : 'Your first Google sign-in creates your Kriv account. The same account can hire editors and take editing jobs.'}</p>
  </main>;
}
