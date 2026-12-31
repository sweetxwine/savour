# Architecture

```
Screens ──> store.ts (memory) ──> IndexedDB: records + outbox, one transaction
                                        │
                                   sync.ts ──> Supabase functions (sync_push / sync_pull) ──> Postgres with RLS
Discover, comments, ratings ──────────> Supabase functions directly (need a connection)
```

The device is the source of truth for anything personal. A screen never waits for the network to save. Community features are the opposite: the server decides, and the app says so when it is offline.

## Decisions worth knowing

- **Local store instead of TanStack Query.** Personal data is read from memory and IndexedDB, so a request cache would be a second copy of the truth. The few remote reads use a 10-line hook (`useAsync`).
- **A small Supabase client (`api.ts`) and IndexedDB wrapper (`idb.ts`)** rather than `supabase-js` and Dexie. Savour uses a handful of endpoints, needs precise control over what counts as "offline", and stays under 100 KB of compressed JavaScript on first load. The environment this was built in also could not install packages. Swapping in `supabase-js` means changing one file.
- **Plain controlled forms with Zod** rather than React Hook Form. Only the recipe editor is large, and it needs draft storage and row reordering more than a form library.
- **Exact fractions (`quantity.ts`).** Amounts are BigInt fractions while being scaled, converted or added. Rounding happens only for display.
- **Deterministic matching (`kitchen.ts`).** Every result can be explained line by line: have, short, check, assumed or missing. A swap is offered but never counted as having the ingredient.
- **No edge functions.** Every server operation is a Postgres function running as the signed-in user, so row-level security applies inside it. The exceptions are listed in the database document.
- **Drawn dishes (`plate.ts`).** There was no licensed photography to ship, so Savour draws dishes from data. Curated recipes are rendered to WebP at build time. A cook's own recipe is drawn live from its ingredients until they add a photo. The recipe page says the picture is an illustration.

## Design system

Tokens are in `src/styles.css`: forest, pine, ivory and cream, with maize as the only action accent and beet for warnings. Headings are Gelasio, interface text is Fira Sans (both SIL Open Font License). The recurring idea is the plate rim: a segmented ring that shows how many ingredients you have, or how many steps you have done.
