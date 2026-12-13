import Link from 'next/link';

/** Navigation only. This control never changes server permissions or payment configuration. */
export function ModeSwitch({ mode }: { mode: 'demo' | 'dev' }) {
  return <nav className="mode-switch" aria-label="Workspace mode">
    <Link href="/demo" aria-current={mode === 'demo' ? 'page' : undefined}>Demo</Link>
    <Link href="/app" aria-current={mode === 'dev' ? 'page' : undefined}>Real app</Link>
  </nav>;
}
