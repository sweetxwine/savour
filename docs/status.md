# Status and known limitations

## Implemented and tested

Sign-up, sign-in, sign-out, onboarding, pantry, matching, swaps, shopping lists, meal plans, recipe editor with drafts and photos, scaling, versions, private and public recipes, import and export, Cook Mode with timers and notes, history, collections, encyclopedia, creator profiles, follows, ratings, comments, reports, moderation, account deletion, web recipes with photos and videos, offline use, sync, conflicts, layout from 340 to 1280 px. Evidence is in [testing](testing.md).

The live database was compared with the tested one (content, functions, policies, columns, constraints, grants: identical) and checked with two temporary users in a transaction that was rolled back.

## Implemented, not fully tested

- **Supabase's own sign-in service and email links** (confirmation, password reset). The owner has signed up and in on the live site. Password reset has not been tried.
- **`npm run dev` and `npm run build` with Vite.** Configured, but packages could not be installed where this was built. The shipped `dist/` comes from `npm run build:light`.
- **Video playback.** Links and titles came from search results. They were not played.
- **Real phones, Safari and Firefox.** Tests ran in Chromium.
- Screen-awake and notifications depend on the device. The app reports whether the screen lock is held.

## Awaiting configuration

An email provider of your own, and a TheMealDB supporter key before a wide launch. See [deployment](deployment.md).

## Not implemented

- Background alerts when the app is closed. That needs a push service.
- Nutrition values. None are shown because none are sourced yet.
- A filter by category. Meal, cuisine, technique, diet, time, effort, ingredient and rating are there.
- Popularity beyond ratings. No view or save counts are collected or shown.

## About the content

The 24 recipes, 77 ingredients and other entries were written by an AI for this project and have not been cooked in a test kitchen. Cook through them before presenting them as tested. Food safety figures come from the US agencies cited in the app. Cup weights and typical weights are approximate.
