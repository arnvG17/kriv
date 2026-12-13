# Security

## Report a vulnerability

Use [GitHub's private vulnerability reporting form](https://github.com/arnvG17/kriv/security/advisories/new) for security issues. Include the affected commit, reproduction steps and impact. Do not put credentials, customer media or vulnerability details in public issues or pull requests.

## Credentials and customer data

Keep real values in ignored `.env.local` / `.dev.vars` files for development and server-side secret storage for deployments. The committed `.env.example` and `.dev.vars.example` files must contain placeholders only. Never add `NEXT_PUBLIC_` to a secret.

Do not commit private keys, provider credentials, database exports or customer media. `.gitignore` does not remove files already committed. If a credential is exposed, revoke or rotate it immediately, then remove it from repository history as needed.

Run `npm test` and `npm run typecheck` before submitting changes. GitHub CI runs these checks without production secrets. Review dependency update pull requests before merging; no automatic merge or deployment is configured.
