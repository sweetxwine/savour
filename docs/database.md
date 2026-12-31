# Database and security

Migrations are in `supabase/migrations` and must be applied in order. 0004 and 0005 are generated from `content/` by `npm run seed`. On a database that is already seeded, ship content changes as a new migration.

## How the schema differs from the brief

| Brief | Here | Why |
|---|---|---|
| `creator_profiles` | `profiles` with `is_public` | One person, one profile. Private settings live in `user_preferences` |
| `cooking_history` | `cooking_sessions` with status `done` | History is a finished session, with its reflection |
| `meal_plans` | `planned_meals` with a date | A plan is just the meals on some dates |
| `recipe_categories`, `recipe_tags` | array columns on `recipes` | Short labels with no data of their own |
| `recipe_variations` | `variation_of`, `variation_note` | One parent per recipe, original never touched |
| `recipe_media` | `image_path`, `gallery`, step `image_path` | Files live in Storage |
| `ingredient_nutrition` | not created | No sourced values to put in it yet |
| flavour and storage tables | columns on `ingredients` | One-to-one with the ingredient |
| added | `sync_operations`, `recipe_stats`, `user_roles`, `catalog_meta` | Idempotent sync, rating totals, roles, content version |

## Rules every request passes through

- Row-level security is on for every table. Signed-out visitors have no access to any table or function.
- Personal tables: the owner only. List items and collection entries carry the owner in their foreign key, so they cannot be attached to someone else's list.
- `guard_recipe` overrides ownership, provenance, publication date and moderation status sent by a client, and removes drawing hints that contain anything but words, colours and numbers.
- Publishing requires a public profile and at least one ingredient and step.
- Ratings: one per person per recipe, 1 to 5, never on your own recipe. Individual ratings are private, totals are public.
- Comments: 1,000 characters, 10 per 10 minutes. Reports: 20 a day, one open per item.
- The `media` bucket is private. A photo is readable by its owner, and by others only while it appears on something that owner has published. JPEG, PNG and WebP up to 3 MB. The app redraws photos before upload, which also strips location data.

## Functions with elevated rights

`is_moderator`, `media_is_shared` (yes/no answers), `get_creator` (public fields and counts), `moderation_queue` and `moderate_report` (check the caller's role first, and log), `delete_account` (caller's own account). Supabase's security advisor lists these as warnings because signed-in users may call them. That is intended.

## Making someone a moderator

Run in the SQL editor. There is deliberately no way to do this from the app.

```sql
insert into user_roles (user_id, role) select id, 'moderator' from auth.users where email = 'person@example.com';
```

## Deletion and retention

- Personal records are soft-deleted (`deleted_at`) so other devices hear about it. They can be purged once every device has synced; 90 days is a sensible age.
- Deleted recipes become private and soft-deleted. Every saved version is kept in `recipe_versions`.
- `sync_operations` can be trimmed after 30 days.
- Deleting an account removes everything through cascades. The client removes photos first.
