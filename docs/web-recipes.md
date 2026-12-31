# Web recipes

| Source | What | Terms |
|---|---|---|
| [TheMealDB](https://www.themealdb.com/api.php) | About 790 recipes with photos, 590 with a YouTube link | Free key `1` for development and personal projects. Its documentation asks apps that ship publicly to become supporters |
| [Wikibooks Cookbook](https://en.wikibooks.org/wiki/Cookbook:Table_of_Contents) | About 810 recipes from "Recipes with images" | Text CC BY-SA 4.0. Each photo has its own licence |

Counted on 31 December 2026 by running the app's own reader over both sources.

## How it works

- `src/lib/web-sync.ts` fetches both lists in the background, a few seconds after the app opens, and again after 30 days. It waits if the device asks to save data. A source that suddenly returns less than half of what is stored does not replace it.
- `src/lib/web.ts` turns each source into an ordinary recipe. It is plain text in, plain text out. No HTML from a source is ever shown as HTML.
- Recipes are in the `web` store of the device's database, photos in `pictures` (made smaller first, about 50 KB each). Photos are kept as they are seen, or all at once from Offline storage.
- **Nothing is sent to Supabase.** Saves, notes, plans, collections and cooking sessions about a web recipe stay on the device (`aboutWeb` in `store.ts`). They do not reach other devices, and signing out removes them after a warning. "Make my own version" is the exception: it creates a recipe of the cook's own, with the source credited.
- Videos stay on YouTube, whose terms do not allow copies.

## Honest gaps

- Neither source is tested by Savour. TheMealDB gives no serving count, times or effort. Savour says so and scales from 4.
- Diet labels come only from the source's own category, never from guessing at ingredients.
- Photos that are not under a free licence are left out, and a drawn plate is shown.

## Before launching widely

Become a TheMealDB supporter and set `VITE_MEALDB_KEY`. The key is visible in the browser, as every `VITE_` value is, so ask TheMealDB if they mind.

If a host is added, change `isWebPhoto` in `src/lib/webid.ts` and `connect-src` in `public/_headers` together.
