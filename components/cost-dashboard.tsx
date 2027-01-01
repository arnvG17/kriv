'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowUpRight, RotateCcw, Scissors } from 'lucide-react';
import { defaultForecast, forecastCost, neonPlans, retentionOptions, scenarioOptions, storageProviders, workerPlans, type ForecastInputs } from '../lib/cost-forecast';

const integer = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
const decimal = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });
const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
const moneySmall = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 });
const volume = (n: number) => n >= 1000 ? decimal.format(n / 1000) + ' TB' : decimal.format(n) + ' GB';
const cost = (usd: number | null, fx: number, precise = false) => usd === null ? '—' : (precise ? moneySmall : money).format(usd * fx);
const status = (a: ForecastInputs, r: ReturnType<typeof forecastCost>) => r.blocked.length ? 'Limit exceeded' : a.worker === 'Free' ? 'Check CPU' : 'Within limits';

function Slider({ label, value, min, max, step = 1, suffix = '', onChange }: { label: string; value: number; min: number; max: number; step?: number; suffix?: string; onChange: (n: number) => void }) {
  return <label className="forecast-slider"><span>{label}<strong>{decimal.format(value)}{suffix}</strong></span><input type="range" min={min} max={max} step={step} value={value} onChange={e => onChange(+e.target.value)}/><small><span>{min}{suffix}</span><span>{integer.format(max)}{suffix}</span></small></label>;
}
function Select<T extends string>({ label, value, values, onChange }: { label: string; value: T; values: readonly T[]; onChange: (v: T) => void }) {
  return <label className="forecast-field">{label}<select value={value} onChange={e => onChange(e.target.value as T)}>{values.map(v => <option key={v}>{v}</option>)}</select></label>;
}
function Numeric({ label, value, onChange, min = 0, max = 1e12, step = 'any' }: { label: string; value: number; onChange: (n: number) => void; min?: number; max?: number; step?: number | 'any' }) {
  return <label className="forecast-field">{label}<input type="number" min={min} max={max} step={step} value={value} onChange={e => { const n = e.target.valueAsNumber; if (Number.isFinite(n)) onChange(Math.max(min, Math.min(max, n))); }}/></label>;
}
function Toggle({ label, value, onChange }: { label: string; value: boolean; onChange: (value: boolean) => void }) {
  return <label className="forecast-toggle"><input type="checkbox" checked={value} onChange={e => onChange(e.target.checked)}/><span>{label}</span></label>;
}
function Trend({ input }: { input: ForecastInputs }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const points = useMemo(() => Array.from({ length: Math.max(12, input.month) }, (_, i) => forecastCost({ ...input, month: i + 1 }).total), [input]);
  useEffect(() => {
    const canvas = ref.current!;
    function draw() {
      const width = canvas.clientWidth, height = canvas.clientHeight;
      if (!width || !height) return;
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = width * ratio; canvas.height = height * ratio;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.scale(ratio, ratio);
      const totals = points.map(n => n === null ? null : n * input.fx);
      const max = Math.max(1, ...totals.filter((n): n is number => n !== null));
      const magnitude = 10 ** Math.floor(Math.log10(max / 3)), step = Math.ceil(max / 3 / magnitude) * magnitude;
      const left = 61, right = width - 12, top = 15, bottom = height - 26;
      const x = (i: number) => left + i * (right - left) / (points.length - 1);
      const y = (v: number) => bottom - v / (step * 3) * (bottom - top);
      ctx.font = '11px Manrope Variable, sans-serif'; ctx.textBaseline = 'middle';
      ctx.strokeStyle = '#d8d3c6'; ctx.fillStyle = '#54514a';
      for (let i = 0; i <= 3; i++) {
        const n = i * step;
        ctx.beginPath(); ctx.moveTo(left, y(n)); ctx.lineTo(right, y(n)); ctx.stroke();
        ctx.fillText(n >= 100000 ? '₹' + decimal.format(n / 100000) + 'L' : n >= 1000 ? '₹' + decimal.format(n / 1000) + 'k' : '₹' + integer.format(n), 1, y(n));
      }
      ctx.fillStyle = '#c7aff0'; ctx.fillRect(x(input.month - 1) - 4, top, 8, bottom - top);
      ctx.textAlign = 'center'; ctx.fillStyle = '#54514a';
      for (const i of [0, Math.round((points.length - 1) / 3), Math.round((points.length - 1) * 2 / 3), points.length - 1]) ctx.fillText('M' + (i + 1), x(i), bottom + 15);
      ctx.strokeStyle = '#20211e'; ctx.lineWidth = 2.5;
      let previous = false;
      ctx.beginPath();
      totals.forEach((v, i) => { if (v === null) { previous = false; return; } if (previous) ctx.lineTo(x(i), y(v)); else ctx.moveTo(x(i), y(v)); previous = true; });
      ctx.stroke();
      const selected = totals[input.month - 1];
      if (selected !== null) { ctx.beginPath(); ctx.arc(x(input.month - 1), y(selected), 5, 0, Math.PI * 2); ctx.fillStyle = '#ff8857'; ctx.fill(); ctx.lineWidth = 1.5; ctx.stroke(); }
      if (totals.every(v => v === null)) { ctx.fillStyle = '#20211e'; ctx.fillText('Selected plan exceeds limits', (left + right) / 2, (top + bottom) / 2); }
    }
    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [points, input.fx, input.month]);
  return <canvas ref={ref} className="forecast-chart" role="img" aria-label={'Monthly cost trend, month ' + points.length + ': ' + cost(points.at(-1) ?? null, input.fx)}/>;
}

function Matrix({ input }: { input: ForecastInputs }) {
  const [open, setOpen] = useState(false);
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [page, setPage] = useState(0);
  const labels: Record<string, string> = { users: 'Active users', rate: 'Projects / 100 MAU', profile: 'File profile', retention: 'Retention', downloads: 'Download ratio', provider: 'Storage', worker: 'Workers', neon: 'Neon', month: 'Forecast month' };
  const rows = useMemo(() => {
    if (!open) return [];
    const result: { input: ForecastInputs; cost: ReturnType<typeof forecastCost> }[] = [];
    for (const users of scenarioOptions.users) for (const rate of scenarioOptions.rate)
      for (const profile of scenarioOptions.profile) for (const retention of scenarioOptions.retention)
      for (const downloads of scenarioOptions.downloads) for (const provider of storageProviders)
      for (const worker of workerPlans) for (const neon of neonPlans) for (const month of scenarioOptions.month) {
        const a = { ...defaultForecast, users, rate, profile, retention, downloads, provider, worker, neon, month, fx: input.fx, r2Rate: input.r2Rate };
        if (Object.entries(filters).some(([k, v]) => v && String(a[k as keyof ForecastInputs]) !== v)) continue;
        result.push({ input: a, cost: forecastCost(a) });
      }
    return result;
  }, [open, filters, input.r2Rate, input.fx]);
  const pages = Math.max(1, Math.ceil(rows.length / 25));
  const current = Math.min(page, pages - 1);
  return <details className="forecast-panel forecast-matrix" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>All 11,664 original scenarios <ArrowUpRight size={20}/></summary>
    {open && <><p className="forecast-muted">Original core-stack combinations, priced at your selected FX and R2 rates. Proposed services use the live calculator above.</p>
      <div className="forecast-filters">{Object.entries(scenarioOptions).map(([key, values]) => <label className="forecast-field" key={key}>{labels[key]}<select value={filters[key] || ''} onChange={e => { setFilters(old => ({ ...old, [key]: e.target.value })); setPage(0); }}><option value="">All</option>{values.map(v => <option key={v} value={v}>{v}</option>)}</select></label>)}</div>
      <div className="forecast-pagination"><span>{integer.format(rows.length)} scenarios</span><button onClick={() => setPage(Math.max(0, current - 1))} disabled={!current}>Previous</button><span>{current + 1} / {pages}</span><button onClick={() => setPage(current + 1)} disabled={current + 1 >= pages}>Next</button></div>
      <div className="forecast-table-wrap"><table><thead><tr>{['MAU', 'Projects/100', 'Media', 'Retention', 'Downloads', 'Storage', 'Workers', 'Neon', 'Month', 'Status', 'Monthly cost'].map(h => <th key={h}>{h}</th>)}</tr></thead><tbody>{rows.slice(current * 25, current * 25 + 25).map(({ input: a, cost: r }, i) => <tr key={i}><td>{integer.format(a.users)}</td><td>{a.rate}</td><td>{a.profile}</td><td>{a.retention}</td><td>{a.downloads}×</td><td>{a.provider === 'Backblaze B2' ? 'B2' : 'R2'}</td><td>{a.worker}</td><td>{a.neon}</td><td>{a.month}</td><td>{status(a, r)}</td><td>{cost(r.total, a.fx)}</td></tr>)}</tbody></table></div></>}
  </details>;
}

export function CostDashboard() {
  const [input, setInput] = useState(defaultForecast);
  const set = <K extends keyof ForecastInputs>(key: K, value: ForecastInputs[K]) => setInput(old => ({ ...old, [key]: value }));
  const r = forecastCost(input);
  const annual = Array.from({ length: 12 }, (_, i) => forecastCost({ ...input, month: i + 1 }).total);
  const year = annual.some(v => v === null) ? null : annual.reduce<number>((sum, n) => sum + (n ?? 0), 0);
  const stacks = storageProviders.flatMap(provider => workerPlans.flatMap(worker => (input.databaseProvider === 'Neon' ? neonPlans : [input.neon]).map(neon => {
    const a = { ...input, provider, worker, neon };
    return { a, r: forecastCost(a) };
  }))).sort((a, b) => (a.r.total ?? Infinity) - (b.r.total ?? Infinity));
  const workerBlocked = r.blocked.some(reason => reason.startsWith('Workers'));
  const databaseBlocked = r.blocked.some(reason => reason.startsWith('Neon'));
  const storageName = input.provider === 'Backblaze B2' ? 'Backblaze B2' : 'Cloudflare R2';
  const dbName = input.databaseProvider === 'Neon' ? `Neon ${input.neon}` : input.databaseProvider === 'Supabase' ? 'Supabase Pro' : 'AWS RDS';
  const services: { name: string; usd: number | null; color: string }[] = [
    { name: `Cloudflare Workers · ${input.worker}`, usd: workerBlocked ? null : r.workers, color: 'orange' },
    { name: dbName, usd: databaseBlocked ? null : r.database, color: 'purple' },
    { name: storageName, usd: r.storage + r.transfer + r.api, color: 'lime' },
    { name: input.auth, usd: r.auth, color: 'paper' },
    { name: input.payments === 'Simulated' ? 'Simulated payments' : input.payments, usd: r.paymentInr / input.fx, color: 'orange' },
    ...(input.stream ? [{ name: 'Cloudflare Stream', usd: r.stream, color: 'purple' }] : []),
    ...(input.images ? [{ name: 'Cloudflare Images', usd: r.images, color: 'orange' }] : []),
    ...(input.moderation !== 'Off' ? [{ name: 'OCR, NLP & ASR', usd: r.moderation, color: 'purple' }] : []),
    ...(input.waf !== 'Off / Free' ? [{ name: `Cloudflare WAF · ${input.waf}`, usd: r.waf, color: 'lime' }] : []),
    ...(input.sentryBudget > 0 ? [{ name: 'Sentry', usd: r.sentry, color: 'paper' }] : []),
  ];
  const bill: { service: string; charge: string; usage: string; usd: number | null }[] = [
    { service: `Cloudflare Workers · ${input.worker}`, charge: 'App hosting, requests & CPU', usage: `${integer.format(r.calls)} calls · ${decimal.format(r.cpu / 1e6)}M CPU ms`, usd: workerBlocked ? null : r.workerRuntime },
    { service: 'Cloudflare Observability', charge: 'Log ingestion & retention', usage: `${decimal.format(r.logs)} GB ingested`, usd: workerBlocked ? null : r.workerLogs },
    { service: dbName, charge: 'Database compute, records & network', usage: `${decimal.format(r.db)} GB database · ${input.databaseProvider === 'Neon' ? decimal.format(r.cu) + ' CU-h' : 'estimated plan'} · ${decimal.format(r.dbOut)} GB egress`, usd: databaseBlocked ? null : r.database },
    { service: storageName, charge: 'Private file storage', usage: `${volume(r.stored)} retained`, usd: r.storage },
    { service: storageName, charge: 'Media downloads', usage: `${volume(r.downloads)} delivered`, usd: r.transfer },
    { service: storageName, charge: 'Storage API operations', usage: `${integer.format(r.writes)} write/list · ${integer.format(r.reads)} read calls`, usd: r.api },
    { service: input.auth, charge: 'Authentication & permissions', usage: `${integer.format(input.users)} active users`, usd: r.auth },
    { service: 'Cloudflare Stream', charge: 'Video storage & watermark', usage: input.stream ? `${integer.format(r.streamStored)} stored minutes` : 'Disabled', usd: r.streamStorage },
    { service: 'Cloudflare Stream', charge: 'Signed playback delivery', usage: input.stream ? `${integer.format(r.streamDelivered)} delivered minutes` : 'Disabled', usd: r.streamDelivery },
    { service: 'Cloudflare Images', charge: 'Image storage & overlay', usage: input.images ? `${integer.format(r.imageStored)} stored images` : 'Disabled', usd: r.imageStorage },
    { service: 'Cloudflare Images', charge: 'Image delivery', usage: input.images ? `${integer.format(r.imageDelivered)} deliveries` : 'Disabled', usd: r.imageDelivery },
    { service: input.payments === 'Simulated' ? 'Simulated payments' : input.payments, charge: 'Payment gateway', usage: input.payments === 'Simulated' ? 'Test transactions' : `${money.format(r.gross)} processed`, usd: r.paymentGatewayInr / input.fx },
    { service: input.payments === 'Simulated' ? 'Simulated payments' : input.payments, charge: 'Transfers & payout fees', usage: input.payments === 'Simulated' ? 'Simulated payouts' : `${money.format(r.payout)} editor payouts`, usd: r.paymentPayoutInr / input.fx },
    { service: 'OpenCV, PaddleOCR & NLP', charge: 'Scan compute (estimate)', usage: input.moderation !== 'Off' ? `${integer.format(r.scanMinutes)} scanned minutes` : 'Disabled', usd: r.ocr },
    { service: 'Whisper', charge: 'Audio transcription', usage: input.moderation === 'OCR + NLP + Whisper' ? `${integer.format(r.scanMinutes)} minutes` : 'Disabled', usd: r.whisper },
    { service: 'Cloudflare WAF & Turnstile', charge: 'Security plan', usage: input.waf === 'Off / Free' ? 'Free / off' : `${input.waf} monthly plan`, usd: r.waf },
    { service: 'Sentry', charge: 'Monitoring budget (estimate)', usage: input.sentryBudget ? 'Monthly allowance' : 'Disabled / no paid plan', usd: r.sentry },
  ];
  const planned = input.databaseProvider !== 'Neon' || input.auth !== 'Google OAuth' || input.stream || input.images || input.payments !== 'Simulated' || input.moderation !== 'Off' || input.waf !== 'Off / Free' || input.sentryBudget > 0;
  return <main className="forecast-page">
    <header className="role-masthead forecast-masthead"><a className="role-logo" href="/" aria-label="Kriv home"><Scissors/>kriv<span>.</span></a><a className="forecast-back" href="/"><ArrowLeft size={16}/> Home</a></header>
    <section className="forecast-intro"><div><h1>What does it <span>cost?</span></h1><p>Model Kriv’s infrastructure, media, payments and security in Indian rupees.</p></div><button className="forecast-action" onClick={() => setInput(defaultForecast)}><RotateCcw size={16}/> Reset</button></section>
    <div className="forecast-layout">
      <aside className="forecast-panel forecast-controls">
        <h2>Workload</h2>
        <Slider label="Monthly active users" value={input.users} min={0} max={Math.max(100000, Math.ceil(input.users / 100000) * 100000)} step={100} onChange={v => set('users', v)}/>
        <Numeric label="Exact active users" value={input.users} min={0} max={1000000} step={1} onChange={v => set('users', Math.round(v))}/>
        <div className="forecast-presets">{[100, 1000, 10000, 50000, 100000].map(v => <button key={v} className={input.users === v ? 'active' : ''} onClick={() => set('users', v)}>{integer.format(v)}</button>)}</div>
        <Slider label="Projects per 100 users" value={input.rate} min={0} max={100} onChange={v => set('rate', v)}/>
        <p className="forecast-rate-help">New projects started each month per 100 active users. At your current settings, that is approximately <strong>{integer.format(r.projects)} projects/month.</strong></p>
        <Slider label="Download / upload ratio" value={input.downloads} min={0} max={12} step={.1} suffix="×" onChange={v => set('downloads', v)}/>
        <Select label="File profile" value={input.profile} values={scenarioOptions.profile} onChange={v => set('profile', v)}/>
        <Select label="Media retention" value={input.retention} values={retentionOptions} onChange={v => set('retention', v)}/>
        <Slider label="Forecast month" value={input.month} min={1} max={36} onChange={v => set('month', v)}/>
        <Numeric label="Opening media (GB)" value={input.inventory} onChange={v => set('inventory', v)}/>
        <h2>Core stack</h2>
        <Select label="Cloudflare Workers" value={input.worker} values={workerPlans} onChange={v => set('worker', v)}/>
        <Select label="Database & ledger" value={input.databaseProvider} values={['Neon','Supabase','AWS RDS']} onChange={v => set('databaseProvider', v)}/>
        {input.databaseProvider === 'Neon' ? <Select label="Neon plan" value={input.neon} values={neonPlans} onChange={v => set('neon', v)}/> : <>
          {input.databaseProvider === 'AWS RDS' && <><Numeric label="RDS instance $/hour (estimate)" value={input.rdsHourly} onChange={v => set('rdsHourly', v)}/><Numeric label="RDS storage $/GB-month (estimate)" value={input.rdsStorageRate} onChange={v => set('rdsStorageRate', v)}/></>}
          <Numeric label="Extra DB compute/network $/month" value={input.databaseComputeBudget} onChange={v => set('databaseComputeBudget', v)}/>
        </>}
        <Select label="Private object storage" value={input.provider} values={storageProviders} onChange={v => set('provider', v)}/>
        <div className="forecast-pair"><Numeric label="INR per USD" value={input.fx} min={.0001} onChange={v => set('fx', v)}/><Numeric label="R2 $/GB-month" value={input.r2Rate} onChange={v => set('r2Rate', v)}/></div>
        <h2>Proposed stack</h2>
        <button className="forecast-action forecast-suggested" onClick={() => setInput(old => ({ ...old, provider: 'Cloudflare R2 Standard', stream: true, images: true, payments: 'Razorpay Route', auth: 'Clerk Pro', moderation: 'OCR + NLP + Whisper', waf: 'Pro', sentryBudget: 26 }))}>Enable proposed stack <ArrowUpRight size={16}/></button>
        <Toggle label="Cloudflare Stream + watermark profiles" value={input.stream} onChange={v => set('stream', v)}/>
        {input.stream && <><Numeric label="Preview minutes / project" value={input.previewMinutes} onChange={v => set('previewMinutes', v)}/><Numeric label="Full preview views" value={input.previewViews} onChange={v => set('previewViews', v)}/></>}
        <Toggle label="Cloudflare Images + overlay" value={input.images} onChange={v => set('images', v)}/>
        {input.images && <><Numeric label="Images / project" value={input.imagesPerProject} onChange={v => set('imagesPerProject', v)}/><Numeric label="Deliveries / image" value={input.imageViews} onChange={v => set('imageViews', v)}/></>}
        <Select label="Escrow payment provider" value={input.payments} values={['Simulated','Razorpay Route','Cashfree Easy Split','Stripe Connect']} onChange={v => set('payments', v)}/>
        {input.payments !== 'Simulated' && <><Numeric label="Average project value (₹)" value={input.averageProjectValue} onChange={v => set('averageProjectValue', v)}/><Slider label="Editor payout share" value={input.creatorShare} min={0} max={100} suffix="%" onChange={v => set('creatorShare', v)}/>
          {input.payments === 'Cashfree Easy Split' && <div className="forecast-pair"><Numeric label="Gateway fee %" value={input.cashfreeGateway} max={100} onChange={v => set('cashfreeGateway', v)}/><Numeric label="Split fee %" value={input.cashfreeSplit} max={100} onChange={v => set('cashfreeSplit', v)}/></div>}
          {input.payments === 'Stripe Connect' && <Numeric label="Active payout accounts" value={input.stripeActiveAccounts} onChange={v => set('stripeActiveAccounts', v)}/>}
        </>}
        <Select label="Authentication + backend RBAC" value={input.auth} values={['Google OAuth','Clerk Pro','Supabase Auth']} onChange={v => set('auth', v)}/>
        <Select label="Anti-circumvention checks" value={input.moderation} values={['Off','OCR + NLP','OCR + NLP + Whisper']} onChange={v => set('moderation', v)}/>
        {input.moderation !== 'Off' && <><Numeric label="Scanned minutes / project" value={input.scanMinutes} onChange={v => set('scanMinutes', v)}/><Numeric label="OCR/NLP compute $/min (estimate)" value={input.scanCost} onChange={v => set('scanCost', v)}/></>}
        <Select label="Cloudflare WAF + Turnstile" value={input.waf} values={['Off / Free','Pro','Business']} onChange={v => set('waf', v)}/>
        <Numeric label="Sentry budget $/month (estimate)" value={input.sentryBudget} onChange={v => set('sentryBudget', v)}/>
      </aside>
      <div className="forecast-main">
        <section className="forecast-total" aria-live="polite"><div className="forecast-total-top"><span>{planned ? 'Proposed stack' : 'Current-stack estimate'}</span><span>MONTH {input.month}</span></div><p className="forecast-overline">Estimated monthly operating cost (₹)</p><h2>{r.total === null ? 'Plan limit exceeded' : cost(r.total, input.fx)}</h2><p>{integer.format(input.users)} active users · {integer.format(r.projects)} new projects/month</p><div className="forecast-kpis"><div><small>Per active user</small><strong>{r.total !== null && input.users ? cost(r.total / input.users, input.fx, true) : '—'}</strong></div><div><small>Per project</small><strong>{r.total !== null && r.projects ? cost(r.total / r.projects, input.fx, true) : '—'}</strong></div><div><small>First year</small><strong>{cost(year, input.fx)}</strong></div></div></section>
        {r.blocked.length > 0 && <div className="forecast-alert" role="status">Exceeds {r.blocked.join(', ')}. Select an eligible plan.</div>}
        {r.blocked.length === 0 && input.worker === 'Free' && <div className="forecast-alert">Workers Free requires a CPU-per-invocation check.</div>}
        <div className="forecast-split">
          <section className="forecast-panel"><h2>Cost over time</h2><p className="forecast-muted">Monthly, with constant workload</p><Trend input={input}/></section>
          <section className="forecast-panel"><h2>Cost by provider</h2><p className="forecast-muted">Monthly charge & share of the total</p><div className="forecast-cost-list">{services.map(({ name, usd, color }) => <div key={name}><span>{name}</span><strong>{cost(usd, input.fx, true)}{r.total && usd !== null ? <small className="forecast-share">{decimal.format(usd / r.total * 100)}%</small> : null}</strong><div className="forecast-track"><i className={color} style={{ width: r.total && usd !== null ? usd / r.total * 100 + '%' : '0%' }}/></div></div>)}</div><div className="forecast-provider-total"><span>Monthly total</span><strong>{cost(r.total, input.fx, true)}</strong></div></section>
        </div>
        <section className="forecast-panel forecast-usage"><div><span>New projects</span><strong>{integer.format(r.projects)}</strong></div><div><span>Media stored</span><strong>{volume(r.stored)}</strong></div><div><span>Media downloads</span><strong>{volume(r.downloads)}</strong></div><div><span>Project GMV</span><strong>{money.format(r.gross)}</strong></div></section>
        <section className="forecast-panel"><h2>Itemized monthly bill</h2><p className="forecast-muted">Every modeled service, its usage or pricing basis, and its monthly charge in rupees before tax.</p><div className="forecast-table-wrap"><table className="forecast-bill"><thead><tr><th>Service</th><th>Charge</th><th>Estimated usage</th><th>Share</th><th>Cost / month</th></tr></thead><tbody>{bill.map(row => <tr key={row.service + row.charge}><td><strong>{row.service}</strong></td><td>{row.charge}</td><td>{row.usage}</td><td>{r.total && row.usd !== null ? decimal.format(row.usd / r.total * 100) + '%' : '—'}</td><td>{cost(row.usd, input.fx, true)}</td></tr>)}</tbody><tfoot><tr><th colSpan={3}>Total monthly cost</th><th>{r.total ? '100%' : '—'}</th><th>{cost(r.total, input.fx, true)}</th></tr></tfoot></table></div><p className="forecast-muted forecast-bill-note">Zero charges represent free allowances or disabled services. The total includes payment fees when enabled. Values are rounded individually.</p></section>
        <section className="forecast-panel"><h2>Compare core plans</h2><p className="forecast-muted">Current workload and selected proposed services. Select a price to switch plans.</p><div className="forecast-table-wrap"><table><thead><tr><th>Storage</th><th>Workers</th><th>Database</th><th>Plan status</th><th>Monthly cost</th></tr></thead><tbody>{stacks.map(({ a, r: stack }) => <tr key={a.provider + a.worker + a.neon} className={a.provider === input.provider && a.worker === input.worker && a.neon === input.neon ? 'selected' : ''}><td>{a.provider === 'Backblaze B2' ? 'Backblaze B2' : 'R2 Standard'}</td><td>{a.worker}</td><td>{a.databaseProvider === 'Neon' ? 'Neon ' + a.neon : a.databaseProvider}</td><td>{status(a, stack)}</td><td>{stack.total === null ? '—' : <button className="forecast-price-button" onClick={() => setInput(a)}>{cost(stack.total, a.fx)}</button>}</td></tr>)}</tbody></table></div></section>
        <section className="forecast-panel"><h2>Technology & coverage</h2><p className="forecast-muted">Current and proposed components from Kriv's architecture.</p><div className="forecast-table-wrap"><table className="forecast-tech"><thead><tr><th>Domain</th><th>Technology</th><th>Forecast treatment</th></tr></thead><tbody>
          <tr><td>Application</td><td>Next.js, React, Workers</td><td>Hosting and logs</td></tr>
          <tr><td>Database & ledger</td><td>Neon / Supabase / AWS RDS</td><td>Selectable database budget</td></tr>
          <tr><td>Private file storage</td><td>B2 / R2</td><td>Storage, downloads, API</td></tr>
          <tr><td>Preview & watermark</td><td>Cloudflare Stream, Images, watermark profile / overlay</td><td>Minutes and image delivery; included watermark processing assumption</td></tr>
          <tr><td>Escrow payments</td><td>Razorpay Route / Cashfree Easy Split / Stripe Connect</td><td>Transaction and payout fees</td></tr>
          <tr><td>Auth & permissions</td><td>Google OAuth / Clerk / Supabase Auth, backend RBAC</td><td>Auth subscription and user overages</td></tr>
          <tr><td>Anti-circumvention</td><td>Regex + light NLP, OpenCV + PaddleOCR, Whisper</td><td>Compute estimate and audio transcription</td></tr>
          <tr><td>Security</td><td>Cloudflare WAF, Turnstile, Zod / Pydantic, Helmet, Sentry</td><td>WAF and monitoring budget; open-source library fees ₹0</td></tr>
        </tbody></table></div></section>
      </div>
    </div>
    <Matrix input={input}/>
    <details className="forecast-panel forecast-notes"><summary>Assumptions & pricing sources</summary><p>Estimates before tax. Core workload follows the original forecast. Stream and Images are optional additive services with private source and final files retained. Watermarking, backend permission checks and validation libraries assume existing compute. Paid add-ons, custom KYC, OCR infrastructure, backups and regional network costs may require additional budget. RDS and Sentry rates are adjustable planning allowances; Supabase uses one Pro project and extra compute budget. Clerk assumes all MAU are retained users. Stripe uses platform-managed domestic pricing, one payout per project, and an editable active-account count. Cashfree split charges are illustrative and editable. Razorpay uses 2% gateway + 0.25% transferred. Creator payouts are pass-through funds; only fees count as costs. Real payment availability and terms depend on provider approval. Rolling retention requires implementation. Actual invoices and production metrics were unavailable.</p><div className="forecast-sources">{[
      ['Workers','https://developers.cloudflare.com/workers/platform/pricing/'],['Logs','https://developers.cloudflare.com/observability/pricing/'],['Neon','https://neon.com/pricing'],['RDS','https://aws.amazon.com/rds/postgresql/pricing/'],['Supabase','https://supabase.com/pricing'],['B2','https://www.backblaze.com/cloud-storage/pricing'],['R2','https://developers.cloudflare.com/r2/pricing/'],['Stream','https://developers.cloudflare.com/stream/pricing/'],['Images','https://developers.cloudflare.com/images/pricing/'],['Razorpay','https://razorpay.com/route/'],['Cashfree','https://www.cashfree.com/payment-gateway-charges/'],['Stripe','https://stripe.com/in/connect/pricing'],['Clerk','https://clerk.com/pricing'],['Whisper','https://developers.openai.com/api/docs/models/whisper-1'],['WAF','https://www.cloudflare.com/plans/'],['Turnstile','https://developers.cloudflare.com/turnstile/plans/'],['Sentry','https://sentry.io/pricing/'],['RBI','https://rbi.org.in/'],
      ].map(([name,url]) => <a key={name} href={url} target="_blank" rel="noreferrer">{name} <ArrowUpRight size={12}/></a>)}</div></details>
  </main>;
}

