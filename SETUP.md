# Connect Kriv to your accounts

Kriv is one marketplace: Cloudflare Workers runs the app, Google identifies people, Neon stores accounts and projects, and private Cloudflare R2 stores videos. `/login` is the customer entrance. `/dev` is an optional owner setup screen, not another product.

## 1. Local settings

Requires Node.js 22.13+. Run `npm ci`. Copy `.env.example` to `.env.local`, set `APP_ORIGIN=http://127.0.0.1:3100` and `KRIV_MODE=live`, then run `npm run dev -- --port 3100`.

Open http://127.0.0.1:3100/login. Without credentials it clearly says sign-in is unavailable. `/demo` remains a separate browser-only sandbox. Keep secrets in ignored local files or provider secret stores, never in chat or source control.

## 2. Neon

Create a Neon project and development branch. Set pooled `DATABASE_URL` and optionally direct `DATABASE_URL_UNPOOLED` for migrations. Retain Neon's supplied SSL settings. Run `npm run db:migrate`.

The repeatable migration adds R2 upload tracking while preserving earlier records as `gcs`. Old GCS files need a separate migration; they are never silently reinterpreted as R2 objects. Use separate Neon branches and R2 buckets for development and production.

## 3. Google sign-in and account creation

In Google Cloud Console, configure Google Auth Platform for an external audience, supply the app name and support email, and create a **Web application** OAuth client. Add your Google accounts as test users while the consent screen is in Testing.

Register this exact redirect URI:

```text
http://127.0.0.1:3100/api/auth/callback
```

Set `GOOGLE_OAUTH_CLIENT_ID` and `GOOGLE_OAUTH_CLIENT_SECRET` in `.env.local`, then restart Next. Choose Client or Editor at `/login` and continue with Google. First sign-in creates the account automatically; later logins use the same account. No Kriv password or separate signup form is needed. The account menu switches between Client and Editor dashboards.

The server checks state, PKCE, identity-token signature, audience, verified email and nonce. Neon stores a hash of the random session token; the token lives in an HTTP-only cookie. HTTPS uses secure `__Host-` cookies. Sessions expire after 14 days. Sign-out revokes the current session. Role choice changes the dashboard; project membership controls permissions.

For deployment, add `${APP_ORIGIN}/api/auth/callback` using the exact HTTPS site origin. `localhost`, `127.0.0.1`, and different ports are different addresses.

## 4. Private Cloudflare R2

Enable R2 in Cloudflare and create a private bucket such as `kriv-videos-dev`. Keep its **r2.dev URL disabled** and do not attach a public custom domain. Create R2 **S3 API credentials**, selecting Object Read & Write permission for this bucket only. Use the Access Key ID and Secret Access Key, not a generic Cloudflare bearer token.

Set these server settings:

```dotenv
CLOUDFLARE_ACCOUNT_ID=<your 32-character account ID>
R2_PRIVATE_BUCKET=kriv-videos-dev
R2_ACCESS_KEY_ID=<bucket-scoped S3 access key>
R2_SECRET_ACCESS_KEY=<bucket-scoped S3 secret>
```

Run `npm run r2:config` to generate CORS for your exact `APP_ORIGIN`. It only writes ignored local files. Paste `.kriv/r2-cors.dashboard.json` into the bucket's Settings → CORS policy, or after `npx wrangler login` run:

```powershell
npx wrangler r2 bucket cors set kriv-videos-dev --file .kriv/r2-cors.json
```

The policy allows GET, HEAD and PUT and exposes ETag for multipart completion. Replacing an existing policy removes its other rules: merge other required origins first. CORS does not make the bucket public. A Worker R2 binding is unnecessary because Kriv uses the S3 API, which also works from the local Next server.

Keep incomplete multipart cleanup enabled. Kriv reservations last 24 hours; R2's default incomplete-upload cleanup is seven days and can be shortened to a day. Retain completed project files according to your delivery and dispute policy.

### How video transfers work

1. The server checks the signed-in user's project membership, role, project stage and review version.
2. It creates a private multipart upload. The browser sends fixed 16 MiB parts directly to R2 using individual 15-minute signed URLs.
3. Interrupted transfers retry. Submitting again in the same mounted form reuses the same selected File and completed parts. Refreshing or choosing another File starts a new transfer.
4. Only the server completes the upload. It checks size, content type, multipart ETag and MP4/ZIP header before recording the file in Neon. Finalized multipart sessions cannot be reused to replace the video.
5. Authorized downloads use short-lived links: 15 minutes for previews, 3 minutes for source/final. Source access requires funding; clean final access requires verified payment release. Signed links remain usable until expiry even after sign-out.

Limits are 2 GiB for source/final and 200 MiB for previews. Source accepts MP4 or ZIP; preview and final accept MP4. No video bytes pass through the Next server during browser upload.

## 5. Connection checks

```powershell
npm run config:check
npm run integrations:check
```

The first command checks configuration only. The second actually connects to Neon, checks the current account/media schema, and checks the R2 bucket and CORS without uploading customer files. Bucket-scoped credentials may not allow reading CORS; inspect it in Cloudflare if so. Neither command prints secret values. Test actual Google consent, login and logout in the browser.

## 6. Cloudflare Workers

For Worker preview, copy `.dev.vars.example` to `.dev.vars` and fill its settings separately from `.env.local`. Use `APP_ORIGIN=http://127.0.0.1:8787` and register that exact callback and CORS origin for provider testing.

```powershell
npm run cf:build
npm run cf:preview
```

OpenNext has partial Windows support; use WSL or Linux CI if necessary. Build public demos in a clean environment without production secrets in local files.

To deploy, run `npx wrangler login`, check the Worker name and self-reference in `wrangler.jsonc`, then run `npm run cf:deploy`. Add runtime settings through Worker Secrets and Variables or `npx wrangler secret put NAME`. Include APP_ORIGIN, DATABASE_URL, Google credentials, and all four R2 settings. Local `.env.local` does not provision production secrets. Update Google callback registration and R2 CORS for the deployed HTTPS origin.

## Payments and launch

Login, profiles, projects and source deposits work independently of payment setup. Editors still need verified funding for source access and a valid held payment for review/final uploads.

The existing Razorpay Route integration needs your approved merchant setup, linked editor accounts, test keys, public webhook, approved hold window and independent worker/operations secrets. Keep `KRIV_PAYMENTS_ENABLED=false` until provider tests pass. See README for operational endpoints and the scheduled release/refund worker.

Before accepting customers, test two Google accounts through login/logout, source upload, held payment, editor download, distinct preview/final upload, revision, release, clean-final download, dispute and refund. Live editors currently supply an already watermarked preview. Automatic watermark generation and timestamped review notes remain demo-only; trusted media processing and scanning are still required before opening uploads publicly.

The integration code does not mean production accounts, provider credentials or customer payments have already been verified.
