# Kriv

One connected workspace for clients and video editors. Google provides real sign-in, Neon stores accounts/projects/review notes, and private Backblaze B2 stores the actual files. There is no browser-only workspace or sample-data fallback.

Only payments are simulated. The two checkpoints follow a held-settlement workflow:

1. After the editor accepts and real source footage is stored, the client completes test checkout. Neon records the test payment as held and the editor can download footage and upload edits.
2. Publishing a cut does not release payment. The client must approve the latest version. The server verifies that the corresponding clean final still exists with the recorded size/type/ETag, then atomically records approval and the simulated editor payout. The client can download that approved final.

This is an application simulation of [Razorpay Route's held-settlement sequence](https://razorpay.com/route/), not a Razorpay checkout or an actual escrow account. No cards, banks, provider orders, transfers, or real-money operations are used. Live checkout and provider mutations are disabled in code. Existing provider-backed records are preserved and cannot be converted to simulated funding.

## Run

Requires Node.js 22.13 or newer.

```powershell
npm ci
# Fill the required settings in .env.local; see SETUP.md.
npm run db:migrate
npm run dev -- --port 3100
```

Open `http://127.0.0.1:3100/app`. The app requires a real Google session. Without configuration it displays an honest unavailable state. [SETUP.md](SETUP.md) has the exact Google and B2 steps for local development and **https://kriv.kriv.workers.dev**; keep credentials out of chat and source control. The existing Neon database stays connected.

## Use

Temporary testing: **Dummy login** on `/login` creates a private client/editor pair for this browser, with real Neon records, real B2 transfers and virtual escrow. The dummy editor is ready to hire. Use Account → Switch to dummy client/editor to test both sides without Google. Test access lasts 24 hours; keep the same browser profile and switch through Account. Dummy editors are hidden from real accounts and other dummy workspaces. Disable this entry by setting `KRIV_DUMMY_LOGIN_ENABLED=false` in the Worker configuration when testing ends.

In a project using simulated checkout with no source footage, the client can choose **Use mock source footage** in Files. This attaches a bundled test clip and lets the project proceed through test checkout while the editor's source download follows the normal project access rules.

- Sign in with Google. The first sign-in creates the account automatically.
- Editors use the account menu to publish their real profile and portfolio link. No payment onboarding is required for simulated escrow.
- Clients choose an editor, create a project, and upload MP4/ZIP source files. Multiple source files are supported.
- The editor accepts the brief; the client completes the explicitly labelled simulated checkout.
- The editor downloads actual footage, edits in Premiere/DaVinci/etc., then uploads two MP4 exports: a review copy with an editor-prepared burned-in watermark, and a separate clean final.
- Review the uploaded cut, add timestamped notes, request a revision, and switch between submitted versions. Notes remain attached to their original version.
- Approve the latest final to release the test payout and unlock its download. Missing or changed storage objects block approval.

Every project has a stable URL with **Review / Files / Brief / Activity** tabs. The same Google account can hire on some projects and edit others; permissions come from project ownership, not a role toggle. Use two Google accounts to test the full exchange.

Uploads use fixed 16 MiB multipart chunks sent directly to private storage. B2 is the default; older R2 files retain their provider. New uploads record the bucket/endpoint and B2 file version, and approved downloads use that recorded version. Source/final limit: 2 GiB per file. Review copy limit: 200 MiB. MP4 decoding depends on the export; use browser-compatible H.264/AAC. Same-form retries reuse completed parts; refreshing requires reselecting files and a new transfer. Automatic watermark generation is not implemented; the UI requests the editor's actual review export. A watermark does not prevent screen capture.

## Configuration and verification

```powershell
npm run config:check
npm run integrations:check
npm test
npm run typecheck
npm run build
```

Configuration checks do not contact providers. Integration checks connect to Neon and check the current schema, selected storage bucket, B2 privacy, and CORS; actual Google consent and cross-device media exchange require configured accounts and browser testing. Run `npm run storage:config -- --apply --origin=https://kriv.kriv.workers.dev` after adding B2 credentials to merge the production CORS policy. Tests use isolated mocks and never replace application data sources.

With an unconfigured local server running, `npm run test:smoke -- http://127.0.0.1:3100` checks login, retired route redirects, API isolation, and the absence of sample files. `/demo` and `/dev` only redirect to `/app`. `KRIV_MODE` no longer changes the application.

## Structure

```text
components/workspace.tsx       Connected projects, review, files, and test checkout
components/login-entry.tsx     Single Google entry
app/live-client.tsx            Direct multipart uploads and editor profiles
app/api/                      Authenticated project, review, and media operations
lib/live-auth.ts              OAuth PKCE/nonce/state and hashed, revocable sessions
lib/live-projects.ts          Real directory, ownership, versions, and project state
lib/escrow.ts                 Two-checkpoint simulation with storage-verified approval
lib/review-notes.ts           Persistent version/timestamp feedback
lib/live-media.ts             Private transfer and delivery authorization
lib/server/storage.ts         B2/R2 multipart adapter and versioned signed links
lib/server/database/neon.ts   Request-scoped connection/transaction adapter
db/schema.sql                 Repeatable migration preserving existing records
tests/                        Escrow, authorization, auth, and transfer checks
```

The existing OpenNext/Cloudflare configuration is retained. Build and preview with `npm run cf:build` and `npm run cf:preview`; `.dev.vars` supplies Worker runtime settings separately from `.env.local`. Provider credentials and deployment are not created by building the project. The landing page's labelled illustrative artwork is not presented as an editor's portfolio.
