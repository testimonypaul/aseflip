# ASE-PLAY Names Telegram Bot

Bot username: [@ASEPlayNamesBot](https://t.me/ASEPlayNamesBot)

This is a separate Cloudflare Worker for the ASE-PLAY native Asentum Names Marketplace. It does not change the ASE-PLAY Pages frontend.

## Current starter features

- Telegram webhook with Telegram's secret-token header validation.
- `/start`, `/help`, `/market`, `/watch`, `/unwatch`, `/my_names`, `/alerts`, and `/offers`.
- Reads active listings from the deployed testnet marketplace contract.
- Validates a watched name against the native Asentum registry before saving it.
- Scans finalized Asentum blocks for marketplace events.
- Delivers queued sale, offer and opt-in new-listing notifications.
- Deduplicates Telegram updates and chain events; retries failed notification sends.
- Does not store wallet private keys, sign transactions, or move ASE/names.

## Cloudflare setup

1. Create a D1 database named `ase-play-names-bot`.
2. The D1 database ID and `migrations_dir = "migrations"` are already configured in `wrangler.toml`.
3. Open the D1 Console and run the four SQL migration files **one at a time, in ascending order**:
   - `migrations/0001_core_users_and_watchlists.sql`
   - `migrations/0002_webhook_update_deduplication.sql`
   - `migrations/0003_marketplace_chain_scanner.sql`
   - `migrations/0004_notification_delivery_queue.sql`
4. Verify them with:
   ```sql
   SELECT version, name, applied_at FROM bot_schema_migrations ORDER BY version;
   ```
   You should see versions `0001` through `0004`. Do not run the old combined `schema.sql`; it has been replaced by these migrations.
5. Create a Worker connected to this GitHub repository and branch `feature/telegram-names-bot`, with the Worker project root set to `telegram-bot`.
6. Set the deploy command to `npm run deploy` (install command: `npm install`; no separate build step).
7. Add these three Worker secrets (never commit them):
   - `BOT_TOKEN`: the token issued by @BotFather.
   - `TELEGRAM_WEBHOOK_SECRET`: a random string of 32+ characters using only A-Z, a-z, 0-9, underscore or hyphen.
   - `BOT_SETUP_SECRET`: another long random secret used only to authorize webhook setup.
8. Add the cron trigger `*/1 * * * *` if the Git integration does not apply the trigger from `wrangler.toml`.
9. Deploy the Worker.

For future database changes, add the next numbered SQL file in `migrations/` and record its version in `bot_schema_migrations`. Never edit an already-applied migration; create a new one instead.

## Register the Telegram webhook

After deployment, call:

```bash
curl -X POST "https://YOUR-WORKER.workers.dev/admin/set-webhook" \
  -H "Authorization: Bearer YOUR_BOT_SETUP_SECRET"
```

The Worker calls Telegram's `setWebhook` using `BOT_TOKEN` and `TELEGRAM_WEBHOOK_SECRET`. Telegram must return `ok: true`.

Then open [@ASEPlayNamesBot](https://t.me/ASEPlayNamesBot), send `/start`, then try `/market`.

## Commands

- `/start`
- `/help`
- `/market`
- `/watch name`
- `/unwatch name`
- `/my_names`
- `/alerts`
- `/alerts sales on|off`
- `/alerts offers on|off`
- `/alerts listings on|off`
- `/offers`

## Alert semantics

- The first scheduled scan stores the current finalized block as a baseline. It intentionally does not send historical alerts.
- New scans read finalized block receipts from `https://testnet.asentum.com`.
- Sale and offer alerts are sent to users who track the exact registered name.
- New-listing alerts are opt-in and disabled by default.
- The scanner recognizes the marketplace's `NameSold`, `OfferAccepted`, `OfferMade`, and `NameListed` events.
- All off-chain notifications are queued in D1 and deduplicated by transaction hash and event index.

## Important next steps

- Test the Worker webhook with `/start` and `/market`.
- Test watchlist validation with a registered disposable name.
- Make a small test listing and confirm the matching finalized chain event produces exactly one Telegram alert.
- Add wallet-ownership proof before supporting wallet-based portfolio tracking.
- Add a Telegram Mini App for wallet-approved buy/sell actions. Do not ask users for a seed phrase or private key.
- Add rate limits and retention cleanup for old processed updates/events before inviting the public.
