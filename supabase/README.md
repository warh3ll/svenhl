# Supabase

The database behind SVENHL Fantasy, in the Supabase project `svenhl`
(`zronmcnonwxrcxepftpl`). The plan is in [docs/fantasy-plan.md](../docs/fantasy-plan.md). The rest of
the site doesn't use it.

- `migrations/` holds the schema as SQL files, applied in name order. Never edit a migration that
  has been applied: add a new file instead.
- `config.jsonc` holds the project's settings, such as sign-in redirect URLs and email.

## Test locally

```sh
npm run db:test
```

This applies every migration to an in-memory Postgres and checks the access rules, views,
constraints and the sync's fantasy step (`scripts/fantasy.mjs`). It needs no Supabase project, no
Docker and no internet.

## Change the hosted project

The Supabase CLI is a dev dependency. Once per computer, log in and link this folder to the
project:

```sh
npx supabase login
npx supabase link --project-ref zronmcnonwxrcxepftpl
```

Then, for a new migration:

```sh
npx supabase migration new <name>              # creates the file to write
npx supabase db push --dry-run --remote        # shows what would be applied
npx supabase db push --yes --remote            # applies it
```

## Prices

pg_cron runs `public.ensure_fantasy_prices()` at 7 minutes past every hour. It writes the current
week's prices and, from Sunday 12:00 Swedish time, the next week's, once the sync has stored
every game they count (`fantasy_sync_status`). A week starts on Monday at 08:00 Swedish time.
To see the latest runs:

```sh
npx supabase db query --remote --read-only "select status, return_message, start_time from cron.job_run_details order by start_time desc limit 5"
```

Cap hits go into `player_cap_hits` once a season, from a SQL file kept outside the repo. They are
private: never commit them, and never show them on the site.

```sh
npx supabase db query --remote --file <path to cap-hits.sql>
```

Prices already written don't change when cap hits are added later; only the next week's do.

## Sign-in

Users sign in on `/fantasy` (or `/sv/fantasy`) with an email link or code; there are no passwords.
The auth settings are in `config.jsonc`, which matches the hosted project:

```sh
npx supabase config diff          # what a push would change
npx supabase config push --yes    # applies it
```

- **Return addresses:** the site URL is `https://svenhl.com`, and the fantasy pages and the local
  dev server (`npm run dev`, port 8080) are allowed as places a sign-in link returns to.
- **Mail server:** Resend (`smtp.resend.com`, from `hej@svenhl.com`), set under Authentication →
  Emails → SMTP Settings in the dashboard. It isn't declared in `config.jsonc`, so a push leaves
  it alone, and neither is the email limit (30 an hour with Resend). Without it, Supabase's
  built-in sender only emails members of the Supabase team, at most 2 emails an hour, with its
  default text.
- **Email texts:** `templates/magic_link.html` (existing accounts) and `templates/confirmation.html`
  (first sign-in) hold both the link and the code. They're set by `auth.email.template` in
  `config.jsonc`, so change them there and push. A free project can only change them while it
  sends through its own mail server.
- **Deleting an account:** `public.delete_my_account()`, called by the signed-in user from the
  fantasy page. It deletes the user and, through the foreign keys, their teams.

## Keys

- **Publishable key:** public, used by the site's build (`VITE_SUPABASE_PUBLISHABLE_KEY`).
- **Secret key:** only for the sync. It's the GitHub secret `SUPABASE_SECRET_KEY`, and for runs on
  your own computer it goes in `.env.local`, which git ignores:
  `node --env-file=.env.local scripts/sync.mjs`. Never commit it or ship it to the browser.
