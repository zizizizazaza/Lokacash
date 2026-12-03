# Loka round exchange

Independent Cloudflare Worker and D1 application with LokaCash Privy email OTP. The market, portfolio, founder dashboard and receipt pages share one origin. The local-development command is `npm ci && npm run dev` (Node 22+). Use the Account page to sign in and explicitly link an anonymous workspace.

The Worker verifies ES256 Privy access tokens against the LokaCash tenant JWKS, issuer and audience. An HTTP-only cookie lasts until that token expires. No ChatGPT session or signing secret is used. The Privy application identifier is public. Allow the final HTTPS origin in that application's dashboard.

To publish, configure GitHub production secrets `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` for Workers deployment and D1 management. Use the **Deploy Loka round exchange** workflow on the intended revision after it is available in the repository's default branch. Alternatively, set the D1 database ID in wrangler.jsonc and run `npm run deploy` from an authenticated checkout. Deploying to a new account creates an empty database. Existing records and receipts on a different origin require a separate data migration and proof of ownership; browser cookies do not transfer between domains.
