# Kriv

Kriv is an India-focused video editor marketplace. Find editors by city, language or specialty, agree a project, fund it, review a watermarked cut and release payment to unlock the clean final.

Cloudflare Workers hosts the app, Google sign-in creates customer accounts, Neon stores accounts/projects/sessions, and private Cloudflare R2 stores videos. Start with [the account setup guide](SETUP.md) to connect these services. Cloudflare Access is not used.

## Run the demo locally

Requires Node.js 22.13 or newer.

```sh
npm ci
npm run dev
```

Open [Kriv on localhost](http://127.0.0.1:3000). To use the same port as this chat, run `npm run dev -- --port 3100`. Keep that terminal open.

The real app is the default entry. Without provider settings it opens a clear sign-in unavailable message; **Try demo** opens the credential-free sandbox. The demo's **Real app** link returns to the customer flow.

| Route | Purpose |
|---|---|
| `/demo` | Shared entry page with Client and Editor options. No account needed. |
| `/demo?role=client` / `/demo?role=editor` | Role dashboards, actual browser media and simulated payment handoff. |
| `/login` | Shared real sign-in entry; role selection is preserved through Google OAuth. |
| `/dev` | Optional owner configuration status, accessible directly. |
| `/app` | Real users, profiles and projects. Requires a valid Google-backed Kriv session; otherwise redirects to `/login`. |
| `/api/*` | Real, authenticated server operations only. No demo bypass or automatic fallback. |

`KRIV_MODE=demo` selects `/demo`; `live` (the default) selects `/app`. This only chooses the landing page for `/`, not permissions. Switching views never signs someone in, enables payments, migrates sample projects or overwrites real data. Signing out revokes the current session; switching to Demo does not sign out.

## Try a project

For an immediate review, open `/demo`, choose a role, and click **Open media review demo**. This deposits the built-in MP4 files in IndexedDB and opens a funded project with a protected preview. Add a correction at the current playback time, request a revision, and switch to Editor to see and address the same notes. Previous notes remain attached to their original version.

For the complete creation flow:

1. Choose Client, open **Explore editors**, open an editor profile and select **Start a project**.
2. In **Client** view, deposit an MP4 or ZIP, or choose **Use sample footage**.
3. Switch to **Editor**, accept the brief, and observe that the source is still locked.
4. Switch to **Client** and select **Fund demo project**. The editor can now download the deposited source file.
5. In **Editor** view, upload a clean MP4, WebM, JPEG or PNG final. The browser creates a separate watermarked preview at a maximum 640 pixels on the long edge. Video encoding supports clips up to 60 seconds and runs in real time with audio; keep the tab visible. Or choose **Use sample exports**. Submit the version for review.
6. In **Client** view, watch the actual stored preview. The clean final remains locked. Pause and add timestamped corrections, then request a revision. Switch back to the editor to mark notes addressed and deposit version 2. Images support version-specific text notes.
7. Compare review versions, approve the latest cut, then download that version's clean final. Alternatively, open a dispute and simulate a support refund; the client final stays locked.

The demo stores up to 50 project records in local storage (`kriv.demo.projects.v1`) and actual file blobs in IndexedDB (`kriv-demo-media-v1`). Files you select never leave the browser. File signature checks, SHA-256 fingerprints, a 100 MB per-file limit and different preview/final contents are checked before submission. Storage errors are visible and missing files are never silently replaced with samples. Deposited source files and submitted versions survive refresh; unsubmitted editor selections must be reselected after leaving the project. Clearing site storage deletes the demo's files and records.

The role switch demonstrates access rules within one browser; it is not real identity verification, encryption or secure custody. There is no cross-device transfer in demo mode. Real delivery continues to use authenticated API checks and private signed cloud URLs. The demo makes no project, payment, auth or live database API calls. Built-in samples are public artwork from `public/demo-media/`, loaded into the same file-deposit path as custom files. Sample revisions reuse the built-in clip. Demo custom previews use Canvas and MediaRecorder to bake repeated watermarks into separate compressed files. Unsupported decoders/encoders show an error and offer the sample path; no unprotected fallback is delivered. Watermarks discourage reuse but cannot prevent screen capture. Production still needs a trusted media processing worker: the live upload flow currently requires editor-prepared watermarked MP4 exports. Timestamped notes and automatic preview generation currently belong to the demo only.

Older demo project records are preserved and labelled as earlier demos; create a new project to exercise media deposits. Previous SQLite records in `.kriv/` are not imported.

## Code structure

```text
app/
  demo/                     Credential-free sandbox
  dev/                      Optional owner integration status
  app/                      Connected marketplace entry point
  api/                      Authenticated HTTP routes and webhooks
  marketplace.tsx           Marketplace and project-room UI
  live-client.tsx           Direct uploads, profiles and provider checkout
components/
  mode-switch.tsx           Navigation between demo and development
  demo/project-room.tsx     Client/editor perspectives, deposits and version review
  demo/review-hub.tsx       Protected player, timestamped notes and editor responses
  login-entry.tsx           Shared Client / Editor entry
lib/
  config/environment.ts     Server configuration and capability checks
  demo/projects.ts          Pure demo actions and local data validation
  demo/media-rules.ts       File types, role access and versioned delivery rules
  demo/media-storage.ts     Browser-only blob persistence and integrity checks
  demo/preview.ts           Browser watermark and downsample encoder
  demo/seed.ts              Playable showcase using actual stored sample blobs
  server/database/neon.ts   Request-scoped Neon connection adapter
  database.ts               Database boundary used by domain code
  live-auth.ts              Google OAuth with PKCE/nonce, hashed sessions and logout
  live-projects.ts          Real project ownership and state transitions
  live-media.ts             Private R2 uploads and gated delivery
  media-transfer.ts         Browser multipart transfers and retry checkpoints
  server/r2.ts              R2 S3 signing, multipart completion and file checks
  razorpay.ts               Provider payment and hold verification
  payment-worker.ts         Release/refund queue and reconciliation
cloudflare/worker.mjs        Next.js handler plus scheduled processing
db/schema.sql               Idempotent PostgreSQL schema
tests/                      Demo, configuration and API boundary tests
scripts/                    Migration, configuration check and local worker
```

## Configure live mode

Copy `.env.example` to `.env.local` and add settings incrementally. Use `APP_ORIGIN=http://127.0.0.1:3100` if that is your local port, or your public HTTPS origin in a deployment. Keep all credentials server-side; never prefix them with `NEXT_PUBLIC_`.

Run `npm run config:check` to check configuration without printing secret values or contacting providers. The `/dev` badges mean **configuration present**, not verified provider connectivity. A configured but unavailable database produces a visible error in the connected app; `/demo` continues to work.

1. **Neon PostgreSQL.** Create a Neon project and a development branch. Copy its pooled connection string into `DATABASE_URL`, retaining Neon's supplied SSL options. Optionally put the direct connection string into `DATABASE_URL_UNPOOLED` for migrations. Run `npm run db:migrate` from your computer. Keep development and production branches separate. The app uses `@neondatabase/serverless` WebSockets for interactive row-locking transactions, opening and closing each connection within its request. A generic local PostgreSQL server requires Neon's WebSocket proxy; this adapter targets Neon. Use a restricted runtime database role after applying migrations with the owner role.
2. **Google sign-in.** Create a Google OAuth web client with `${APP_ORIGIN}/api/auth/callback` as an exact redirect URI. First sign-in automatically creates a Kriv account. The server verifies state, PKCE, the identity token and nonce, and stores a revocable session hash in Neon. People can create or edit profiles after signing in. The same account can buy and edit on different jobs; the account menu switches dashboards.
3. **Direct R2 file transfer.** Create a private Cloudflare R2 bucket with public access disabled. Set `CLOUDFLARE_ACCOUNT_ID`, `R2_PRIVATE_BUCKET`, `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY`; scope the S3 API credentials to Object Read & Write on this bucket. Run `npm run r2:config` and apply the generated CORS policy for the exact app origin. Uploads use fixed 16 MiB multipart chunks with short-lived signed part URLs. Only the server completes uploads, checking expected size, content type, ETag and file header. Finalized multipart sessions cannot overwrite completed files. Downloads verify recorded metadata and enforce project permissions before issuing temporary links. Same-form retries retain completed chunks in memory; refresh starts a fresh transfer. A Worker R2 binding is not required. See SETUP.md for CLI/dashboard instructions and retention rules. Editors still export a separate burned-in watermarked MP4; automatic watermark generation is not included.
4. **Razorpay Route.** Confirm the marketplace setup, capture settings, merchant terms, held bank settlement, the effective hold status and refund behavior with Razorpay. Set the hold window and commission in the environment. Register `/api/webhooks/razorpay` for payment capture, order paid, transfer events, payment disputes and refund events using your webhook secret. Test Route in the provider’s sandbox, then validate held bank settlement with an approved controlled transaction before launch.
5. **Start the worker.** Run `npm run worker` next to your app, or send a recurring HTTPS `POST` to `/api/ops/worker` with `Authorization: Bearer <KRIV_WORKER_SECRET>`. The worker processes release and refund commands, retries failed operations, and reconciles provider status. Use a process supervisor to keep the worker running. Poll `/api/ops/health` with the independent operations token to surface approaching hold deadlines and unresolved commands.

The database and Google credentials enable sign-in and project setup independently of media and payment setup. Google handles identity, Kriv owns revocable sessions stored in Neon, and Cloudflare hosts the app. Neon Auth and Cloudflare Access are not used as customer authentication providers.

Checkout requires all five service configurations plus `KRIV_PAYMENTS_ENABLED=true`. Leave it `false` until ready for provider testing. Use Razorpay test credentials in development. This flag only blocks new checkout orders; it does not abandon existing release/refund work or stop signed webhooks. The demo remains simulated even when checkout is enabled.

## Cloudflare Workers

OpenNext adapts Next.js to Workers. No R2 bucket, Neon key or Cloudflare login is needed to build or preview the demo locally.

```sh
npm run cf:build
npm run cf:preview
```

Open `http://127.0.0.1:8787/login` or `/demo`. Rebuild after code changes; the Cloudflare preview serves the generated bundle. To test real integrations in the Worker runtime, copy `.dev.vars.example` to `.dev.vars` and fill its server-side settings. These settings are separate from `.env.local`, which is used by `npm run dev`. Do not commit either secrets file. OpenNext may also load Next environment files at build time; build public demos from a clean environment without production secrets.

To publish after local verification:

1. Sign in using `npx wrangler login`.
2. Choose the Worker name in `wrangler.jsonc`; update the self-reference service name to match.
3. Run `npm run cf:deploy`. With no secrets, the deployed site shows sign-in as unavailable and keeps the sandbox available; it does not create working provider accounts.
4. Add `APP_ORIGIN`, `DATABASE_URL`, Google OAuth, the four R2 settings, Razorpay and the two operations secrets using Cloudflare's Worker settings or `npx wrangler secret put SECRET_NAME`. Never paste values into command arguments or commit them to `wrangler.jsonc`.
5. Register the exact deployed Google callback `${APP_ORIGIN}/api/auth/callback`, storage CORS origin and Razorpay webhook `${APP_ORIGIN}/api/webhooks/razorpay`.
6. Leave `KRIV_PAYMENTS_ENABLED=false` until provider verification is complete. Change that server variable deliberately when ready.

The included cron runs once a minute and calls the protected processing route inside the Worker. It does nothing without core credentials. Monitor scheduled errors and `/api/ops/health`. The default worker bundle does not configure shared ISR caching; account and project pages are dynamic with private API responses. No Cloudflare resources are automatically created by running the local demo.

OpenNext warns that Windows support is partial. If a future adapter update fails locally, use WSL or Linux CI for the Cloudflare build. `npm run dev` remains the regular local development workflow.

## Verification

```sh
npm test
npm run typecheck
npm run config:check
npm run integrations:check
npm run cf:build
npx wrangler deploy --dry-run
```

With a credential-free Cloudflare preview running, use `npm run test:smoke` to check actual HTTP routes and sample media. For the Next dev server use `npm run test:smoke -- http://127.0.0.1:3100`.

Tests cover credential-free operation, configuration, checkout gating, OAuth PKCE/nonce/state, secure cookies, anonymous/cross-origin API rejection, R2 signature scope and part validation, file headers, transfer completion retries, revision checks and refund/release exclusivity. `integrations:check` actually checks Neon and R2 when settings are supplied; it does not verify Google browser consent. Passing tests or a local Worker preview does not verify real provider accounts. Before launch, exercise Google login/logout, private uploads, signed playback, held payment, release, dispute and refund with actual providers. Existing GCS upload records remain labelled with their earlier provider and need a deliberate media migration; they are never read from R2 automatically.

## Live operations

Use `POST` with `Authorization: Bearer <KRIV_OPS_SECRET>` to call these routes from an operations environment.

| Route | JSON body or result |
|---|---|
| `/api/ops/enable-editor` | `{ "userId": "…", "linkedAccount": "acc_…", "bankHoldVerified": true }` after KYC and hold-capable bank settlement are verified in Razorpay. |
| `/api/ops/health` | Lists disputes, approaching cutoffs, payment exceptions and pending retries. |
| `/api/ops/resolve-release` | `{ "projectId": "…", "note": "…" }` after reviewing a dispute and confirming the current submitted version should release. |
| `/api/ops/refund` | `{ "projectId": "…", "note": "…" }` for a funded dispute with a confirmed Route transfer. |
| `/api/ops/attach-order` | `{ "projectId": "…", "orderId": "order_…" }` to recover an uncertain order creation. Confirm the order and matching held editor transfer in the provider dashboard before directing the buyer back to checkout. |

The app gates delivery on a verified settlement release and a finalized R2 object's recorded ETag. Upload keys are unique and the browser never receives general write permission. Signed links are bearer links until expiry, including after sign-out. Settlement and storage are independent systems. Review provider-side changes, chargebacks and failed release or refund operations from the operations queue. The live code implements one funded milestone and full refunds. Run production tests with actual provider credentials before enabling customer payments.

## Sample artwork

Built-in ImageGen produced the artwork in `public/media/`. Prompts requested a Mumbai video editor in a dark, amber-lit post-production studio for the hero, and a six-frame portfolio contact sheet featuring a Western Ghats hiker, a DJ, a skincare ad, a wedding, a podcast and a skateboarder. The sample videos in `demo-media/` reuse the generated portfolio stills.
