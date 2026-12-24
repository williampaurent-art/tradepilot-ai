# TradePilot — commercial release gate

Do not open paid public registrations until every required gate below is verified against the production Worker.

## Already present in the codebase

- Supabase email/password authentication and JWT signature verification.
- Per-user D1 identity and one personal workspace per user.
- Workspace-scoped bot CRUD and signal history.
- Free subscription provisioning.
- Cron-based analysis of active customer bots; no broker orders are ever sent.
- Client portal, audit events, partner click attribution and academy progress.

## Required production gates

1. **D1 migrations:** inspect the remote D1 migration ledger and confirm every required migration from `0001_saas_core.sql` through `0011_forecast_expiration_lifecycle.sql` is applied. The repository currently contains two files with the `0010_` prefix; confirm Wrangler's actual migration ordering/ledger rather than assuming a sequence.
2. **Identity:** confirm Supabase email confirmation is enabled; test signup, confirmation, login, refresh, logout and expired/revoked sessions.
3. **Tenant isolation:** create two independent test accounts. Verify that neither can read, update, activate, analyse or delete the other account's bots, signal history, profile, academy progress or partner events.
4. **Billing:** implement a payment provider, signed/idempotent webhook processing, customer portal, cancellation, failed-payment handling, plan entitlements and server-side enforcement. The current account provisioner assigns the Free plan; Pro/Elite billing is not complete.
5. **Telegram:** verify the production destination/chat ID and test delivery to the intended channel. The production health endpoint currently reports `telegramGroupConfigured=false`.
6. **Operations:** confirm Cron freshness, quote freshness, alert deduplication, logging, backups, retention, support contact and incident handling.
7. **Performance claims:** publish only independently measured, out-of-sample results with sample size, fees/spread/slippage caveats and drawdown. Heuristic scores are not win probabilities.
8. **Legal review:** obtain French/EU regulatory review of the product's actual features, positioning, marketing, referrals and any instrument-specific messages before public sales. Do not market CFD/Forex products or imply guaranteed returns.

## Production smoke check

Run with Node.js 22:

```bash
node scripts/saas-production-smoke.mjs
```

Optional target:

```bash
TRADEPILOT_BASE_URL=https://your-domain.example node scripts/saas-production-smoke.mjs
```

The smoke check verifies public service health, D1 binding presence, recent Cron completion, Telegram destination configuration, public Supabase configuration, and unauthenticated access guards. It does **not** replace the two-account isolation test or a real signup/checkout test.
