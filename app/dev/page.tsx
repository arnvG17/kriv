import Link from 'next/link';
import { ArrowUpRight, Check, Circle, FlaskConical, PlugZap } from 'lucide-react';
import { ModeSwitch } from '../../components/mode-switch';
import { configuration } from '../../lib/config/environment';

export const dynamic = 'force-dynamic';

export default function DevelopmentWorkspace() {
  const config = configuration();
  return <main className="setup-shell">
    <header className="setup-header"><Link href="/demo" className="setup-logo">kriv.</Link><ModeSwitch mode="dev" /></header>
    <section className="setup-hero">
      <span className="eyebrow"><PlugZap size={18} /> Owner setup status</span>
      <h1>Connect Kriv.<br /><em>Ready to create.</em></h1>
      <p>This page helps you connect the services behind Kriv. Clients and editors enter through the sign-in page.</p>
      <div className="room-actions">
        {config.workspaceReady ? <Link className="button button-dark" href="/app">Open connected app <ArrowUpRight size={18} /></Link>
          : <span className="setup-tag">Add database + sign-in credentials to connect</span>}
        <Link className="button button-outline" href="/demo"><FlaskConical size={18} /> Try the demo</Link>
      </div>
    </section>
    <section className="setup-services" aria-label="Integration configuration">
      {config.services.map(service => <article className="panel setup-service" key={service.id}>
        <div className="room-panel-heading"><h2>{service.name}</h2><span className={`setup-tag ${service.configured ? 'configured' : ''}`}>
          {service.configured ? <Check size={15} /> : <Circle size={15} />}{service.configured ? 'Configured' : 'Needs setup'}
        </span></div><p>{service.description}</p>
      </article>)}
      <article className="panel setup-service"><h2>Cloudflare Workers</h2><p>Deployment adapter and scheduled worker are included. Run the Cloudflare preview before deploying to your account.</p></article>
    </section>
    <aside className="panel setup-note"><h2>{config.checkoutReady ? 'Checkout is enabled' : 'Checkout is disabled'}</h2>
      <p>{config.checkoutReady ? 'The connected app can create provider payment orders. Use Razorpay test credentials during development.' : 'Sign-in and project setup can work independently. Payments stay blocked until all required services are configured and payments are explicitly enabled on the server.'}</p>
      <p>“Configured” means settings are present, not that a provider connection has been verified. Setup instructions are in the project README.</p>
    </aside>
  </main>;
}
