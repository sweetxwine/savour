# Testing

| Command | What it does | Needs |
|---|---|---|
| `npm test` | 31 unit tests: quantities, conversion, matching, shopping, timers, validation, import, queue rules, markup safety | nothing |
| `npm run test:db` | 31 tests of the real migrations as several different users: privacy, ownership, publishing, ratings, moderation, photos, idempotency, conflicts | Postgres 15 or 16 |
| `npm run test:e2e` | 12 browser tests against a production build and a real Postgres | Postgres, and `npx playwright install chromium` |
| `npm run typecheck` | TypeScript in strict mode | `npm install` |

Database tests read `PGHOST`, `PGPORT` and `PGUSER` and recreate a database called `savour_test`. Point them only at a throwaway server.

The browser tests use `tests/e2e/backend.mjs` in place of Supabase's HTTP layer. Sign-in is simplified there, but every data request runs in Postgres as the signed-in user with the same policies and functions as production.

Journeys A to F are the six in the brief. G covers two devices in conflict, H lost replies and repeated disconnection, I refused changes and sign-out, J moderation and account deletion, L a tap straight after typing in search, K layout at four widths, headings and control labels on 23 screens.
