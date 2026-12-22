# Supabase

The database behind SVENHL Fantasy. The plan is in [docs/fantasy-plan.md](../docs/fantasy-plan.md).
The rest of the site doesn't use it.

`migrations/` holds the schema as SQL files, applied in name order. Never edit a migration that
has been applied: add a new file instead.

## Test locally

```sh
npm run db:test
```

This applies every migration to an in-memory Postgres and checks the access rules, views and
constraints. It needs no Supabase project and no Docker.

## Apply to the Supabase project

With the Supabase CLI, run from the repo root:

```sh
npx supabase init                         # once; keeps the existing migrations
npx supabase link --project-ref <ref>     # the ref is in the project's URL
npx supabase db push                      # applies the migrations not yet applied
```

You can also paste a migration into the SQL editor in the Supabase dashboard. The CLI is better,
because it records which migrations have run.
