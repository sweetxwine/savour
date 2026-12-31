# Savour

A world of food, at your fingertips. Savour is an installable, offline-first kitchen companion: it knows what is in your pantry, works out what you can cook, guides you through it, and keeps your recipes, plans and lists with you. An encyclopedia and a small community sit around that.

## Run it

You need [Node.js](https://nodejs.org) 20 or later and a Supabase project (see [deployment](docs/deployment.md)).

```
npm install
cp .env.example .env.local   # then fill in your project URL and publishable key
npm run build:light
npm run serve                # http://localhost:3000
```

Port 3000 matters: it is Supabase's default Site URL, so the link in the confirmation email comes back to the right place.

## Web recipes

Besides its own recipes, Savour fetches about 1,600 more from TheMealDB and the Wikibooks Cookbook, straight into the browser's storage. See [web recipes](docs/web-recipes.md) for how it works, credits and limits.

## Change it

```
npm run dev          # Vite, http://localhost:3000
npm run build        # production build into dist/
npm run build:light  # the same app built with esbuild and Tailwind only
npm test             # unit tests
```

Settings live in `.env.local` (copy `.env.example`). Only the project URL and the **publishable** key belong there. A service-role key must never be used in this app.

| Folder | What is in it |
|---|---|
| `src/lib` | Logic with no screens: quantities, matching, timers, validation, offline store, sync, dish drawing |
| `src/ui`, `src/screens` | Design system and pages |
| `content/` | Recipes, ingredients, techniques and cuisines as plain text. Edit these, then `npm run seed` and `npm run plates` |
| `supabase/migrations` | The database, in order |
| `tests/` | Unit, database and browser tests |

## Read next

[Architecture](docs/architecture.md), [Database and security](docs/database.md), [Offline and sync](docs/sync.md), [Testing](docs/testing.md), [Deployment, backup and restore](docs/deployment.md), [Status and known limitations](docs/status.md)
