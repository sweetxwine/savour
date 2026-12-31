-- SAVOUR 0001: tables, constraints, indexes.
-- Reference data (ingredients, techniques, cuisines) uses readable slugs as natural keys so that
-- cached copies on devices stay stable across re-seeds. Everything user-created uses UUIDs.

create sequence public.sync_seq;

-- ───────────────────────── Culinary knowledge ─────────────────────────
create table public.culinary_sources (
  slug text primary key, title text not null, publisher text not null, url text not null check (url ~ '^https://')
);
create table public.cuisines (
  slug text primary key, name text not null, country text not null, summary text not null,
  context text not null, dishes text[] not null default '{}', methods text[] not null default '{}',
  source_slug text references public.culinary_sources
);
create table public.cuisine_regions (
  cuisine_slug text not null references public.cuisines on delete cascade,
  position int not null, name text not null, note text not null, primary key (cuisine_slug, position)
);
create table public.ingredients (
  slug text primary key, name text not null, category text not null,
  description text not null, origin text, uses text, flavour text, texture text, aroma text, prep text,
  storage text, storage_source text references public.culinary_sources,
  density_g_ml numeric check (density_g_ml > 0),   -- approximate; lets volume and weight combine
  piece_g numeric check (piece_g > 0),             -- approximate weight of one
  contains text[] not null default '{}',           -- meat, fish, dairy, egg, gluten, nuts, peanut, soy, honey, alcohol
  colour text not null default '#8a7a55'
);
create table public.ingredient_aliases (
  alias text primary key check (alias = lower(alias)),
  ingredient_slug text not null references public.ingredients on delete cascade
);
create index on public.ingredient_aliases (ingredient_slug);
create table public.ingredient_substitutions (
  original text not null references public.ingredients on delete cascade,
  alternative text not null references public.ingredients on delete cascade,
  ratio text not null, reason text not null, flavour text not null, texture text not null,
  implications text not null, limits text not null,
  primary key (original, alternative), check (original <> alternative)
);
create index on public.ingredient_substitutions (alternative);
create table public.ingredient_relations (
  a text not null references public.ingredients on delete cascade,
  b text not null references public.ingredients on delete cascade,
  kind text not null check (kind in ('pairing','similar','texture','regional','traditional')),
  note text not null, primary key (a, b, kind), check (a <> b)
);
create index on public.ingredient_relations (b);
create table public.cooking_techniques (
  slug text primary key, name text not null, summary text not null, equipment text[] not null default '{}',
  preparation text not null, mistakes text[] not null default '{}', tips text[] not null default '{}'
);
create table public.technique_steps (
  technique_slug text not null references public.cooking_techniques on delete cascade,
  position int not null, body text not null, primary key (technique_slug, position)
);
create table public.catalog_meta (id boolean primary key default true check (id), version text not null);

-- ───────────────────────── Identity ─────────────────────────
create table public.profiles (
  id uuid primary key references auth.users on delete cascade,
  username text unique check (username ~ '^[a-z0-9_]{3,24}$'),
  display_name text not null default 'Cook' check (char_length(display_name) between 1 and 60),
  bio text not null default '' check (char_length(bio) <= 400),
  avatar_path text check (char_length(avatar_path) <= 200),
  interests text[] not null default '{}' check (cardinality(interests) <= 12),
  is_public boolean not null default false,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  check (not is_public or username is not null)
);
create table public.user_roles (
  user_id uuid primary key references auth.users on delete cascade,
  role text not null check (role in ('moderator','admin')), granted_at timestamptz not null default now()
);

-- ───────────────────────── Recipes ─────────────────────────
create table public.recipes (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid references auth.users on delete cascade,        -- null only for curated editorial recipes
  slug text unique,
  title text not null check (char_length(btrim(title)) between 1 and 140),
  description text not null default '' check (char_length(description) <= 2000),
  image_path text check (char_length(image_path) <= 200),
  gallery text[] not null default '{}' check (cardinality(gallery) <= 6),
  cuisine_slug text references public.cuisines on delete set null,
  meal_types text[] not null default '{}', categories text[] not null default '{}',
  tags text[] not null default '{}' check (cardinality(tags) <= 20),
  diets text[] not null default '{}', equipment text[] not null default '{}', techniques text[] not null default '{}',
  servings numeric not null default 4 check (servings > 0 and servings <= 500),
  prep_min int not null default 0 check (prep_min between 0 and 10080),
  cook_min int not null default 0 check (cook_min between 0 and 10080),
  rest_min int not null default 0 check (rest_min between 0 and 43200),
  difficulty int not null default 1 check (difficulty between 1 and 3),
  visibility text not null default 'private' check (visibility in ('private','public')),
  provenance text not null default 'user' check (provenance in ('curated','user','imported','demo')),
  attribution text not null default '' check (char_length(attribution) <= 500),
  variation_of uuid references public.recipes on delete set null,
  variation_note text not null default '' check (char_length(variation_note) <= 300),
  art jsonb check (octet_length(art::text) <= 4000),            -- drawing hints for the dish illustration
  archived boolean not null default false,
  moderation_status text not null default 'ok' check (moderation_status in ('ok','hidden')),
  version int not null default 1, seq bigint not null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  published_at timestamptz, deleted_at timestamptz,
  search tsvector generated always as (
    setweight(to_tsvector('simple', title), 'A') || setweight(to_tsvector('simple', description), 'C')) stored,
  check ((owner_id is null) = (provenance = 'curated'))
);
create index recipes_owner_seq on public.recipes (owner_id, seq);
create index recipes_public_new on public.recipes (published_at desc) where visibility = 'public' and deleted_at is null;
create index recipes_cuisine on public.recipes (cuisine_slug) where visibility = 'public';
create index recipes_variation on public.recipes (variation_of) where variation_of is not null;
create index recipes_search on public.recipes using gin (search);

create table public.recipe_ingredients (
  recipe_id uuid not null references public.recipes on delete cascade, position int not null,
  section text not null default '' check (char_length(section) <= 80),
  ingredient_slug text references public.ingredients on delete set null,
  name text not null check (char_length(btrim(name)) between 1 and 120),
  qty numeric check (qty > 0 and qty < 1000000), unit text not null default '' check (char_length(unit) <= 20),
  note text not null default '' check (char_length(note) <= 200), optional boolean not null default false,
  primary key (recipe_id, position)
);
create index on public.recipe_ingredients (ingredient_slug);
create table public.recipe_steps (
  recipe_id uuid not null references public.recipes on delete cascade, position int not null,
  section text not null default '' check (char_length(section) <= 80),
  body text not null check (char_length(btrim(body)) between 1 and 3000),
  timer_seconds int check (timer_seconds between 1 and 604800),
  timer_label text not null default '' check (char_length(timer_label) <= 60),
  uses int[] not null default '{}', image_path text check (char_length(image_path) <= 200),
  primary key (recipe_id, position)
);
create table public.recipe_versions (
  recipe_id uuid not null references public.recipes on delete cascade, version int not null,
  snapshot jsonb not null, created_at timestamptz not null default now(), primary key (recipe_id, version)
);
create table public.recipe_stats (
  recipe_id uuid primary key references public.recipes on delete cascade,
  rating_sum int not null default 0, rating_count int not null default 0, comment_count int not null default 0
);
create table public.video_references (
  id uuid primary key default gen_random_uuid(),
  provider text not null check (provider in ('youtube','vimeo','dailymotion','other')),
  external_id text, url text not null check (url ~ '^https://' and char_length(url) <= 500),
  title text not null default '' check (char_length(title) <= 200),
  channel text not null default '' check (char_length(channel) <= 120),
  recipe_id uuid references public.recipes on delete cascade,
  technique_slug text references public.cooking_techniques on delete cascade,
  embeddable boolean not null default true, position int not null default 0,
  created_at timestamptz not null default now(),
  check (recipe_id is not null or technique_slug is not null)
);
create index on public.video_references (recipe_id);
create index on public.video_references (technique_slug);

-- ───────────────────────── Personal kitchen (all synchronised) ─────────────────────────
-- Shared shape: id (made on the device), user_id, version (conflict detection), seq (pull cursor),
-- deleted_at (tombstone so other devices learn about deletions).
create table public.pantry_items (
  id uuid primary key, user_id uuid not null references auth.users on delete cascade,
  ingredient_slug text references public.ingredients on delete set null,
  name text not null check (char_length(btrim(name)) between 1 and 120),
  qty numeric check (qty >= 0 and qty < 1000000), unit text not null default '' check (char_length(unit) <= 20),
  category text not null default 'Other' check (char_length(category) <= 40),
  location text not null default 'Cupboard' check (char_length(location) <= 40),
  purchased_on date, expires_on date, note text not null default '' check (char_length(note) <= 500),
  available boolean not null default true,
  version int not null default 1, seq bigint not null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz
);
create table public.shopping_lists (
  id uuid primary key, user_id uuid not null references auth.users on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 80), archived boolean not null default false,
  version int not null default 1, seq bigint not null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz,
  unique (id, user_id)
);
create table public.shopping_list_items (
  id uuid primary key, user_id uuid not null, list_id uuid not null,
  ingredient_slug text references public.ingredients on delete set null,
  name text not null check (char_length(btrim(name)) between 1 and 120),
  qty numeric check (qty >= 0 and qty < 1000000), unit text not null default '' check (char_length(unit) <= 20),
  category text not null default 'Other' check (char_length(category) <= 40),
  checked boolean not null default false, note text not null default '' check (char_length(note) <= 300),
  version int not null default 1, seq bigint not null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz,
  foreign key (list_id, user_id) references public.shopping_lists (id, user_id) on delete cascade
);
create index on public.shopping_list_items (list_id, user_id);
create table public.planned_meals (
  id uuid primary key, user_id uuid not null references auth.users on delete cascade,
  on_date date not null, slot text not null check (char_length(btrim(slot)) between 1 and 40),
  recipe_id uuid references public.recipes on delete set null,
  title text not null check (char_length(btrim(title)) between 1 and 140),
  servings numeric check (servings > 0 and servings <= 500), note text not null default '' check (char_length(note) <= 500),
  version int not null default 1, seq bigint not null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz
);
create index on public.planned_meals (recipe_id);
create table public.cooking_sessions (
  id uuid primary key, user_id uuid not null references auth.users on delete cascade,
  recipe_id uuid references public.recipes on delete set null, title text not null check (char_length(title) between 1 and 140),
  servings numeric not null check (servings > 0 and servings <= 500), step_count int not null default 0,
  completed_steps int[] not null default '{}', current_step int not null default 0,
  status text not null default 'active' check (status in ('active','done','abandoned')),
  started_at timestamptz not null, finished_at timestamptz, reflection text not null default '' check (char_length(reflection) <= 2000),
  version int not null default 1, seq bigint not null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz
);
create index on public.cooking_sessions (recipe_id);
create table public.recipe_notes (
  id uuid primary key, user_id uuid not null references auth.users on delete cascade,
  recipe_id uuid references public.recipes on delete cascade, step int,
  body text not null check (char_length(btrim(body)) between 1 and 4000), conflict_of uuid,
  version int not null default 1, seq bigint not null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz
);
create index on public.recipe_notes (recipe_id);
create table public.collections (
  id uuid primary key, user_id uuid not null references auth.users on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  description text not null default '' check (char_length(description) <= 500),
  visibility text not null default 'private' check (visibility in ('private','public')),
  version int not null default 1, seq bigint not null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz,
  unique (id, user_id)
);
create table public.collection_recipes (
  id uuid primary key, user_id uuid not null, collection_id uuid not null,
  recipe_id uuid not null references public.recipes on delete cascade,
  version int not null default 1, seq bigint not null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz,
  foreign key (collection_id, user_id) references public.collections (id, user_id) on delete cascade
);
create unique index collection_recipes_once on public.collection_recipes (collection_id, recipe_id) where deleted_at is null;
create index on public.collection_recipes (collection_id, user_id);
create index on public.collection_recipes (recipe_id);
create table public.recipe_bookmarks (
  id uuid primary key, user_id uuid not null references auth.users on delete cascade,
  recipe_id uuid not null references public.recipes on delete cascade,
  version int not null default 1, seq bigint not null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz
);
create unique index recipe_bookmarks_once on public.recipe_bookmarks (user_id, recipe_id) where deleted_at is null;
create index on public.recipe_bookmarks (recipe_id);
create table public.user_preferences (
  id uuid primary key, user_id uuid not null unique references auth.users on delete cascade, check (id = user_id),
  diets text[] not null default '{}', cuisines text[] not null default '{}',
  units text not null default 'metric' check (units in ('metric','imperial')),
  household int not null default 2 check (household between 1 and 50),
  assume_staples boolean not null default true, keep_awake boolean not null default true,
  timer_sound boolean not null default true, timer_notify boolean not null default false,
  onboarded boolean not null default false,
  version int not null default 1, seq bigint not null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz
);
do $$ declare t text; begin
  foreach t in array array['pantry_items','shopping_lists','shopping_list_items','planned_meals','cooking_sessions',
    'recipe_notes','collections','collection_recipes','recipe_bookmarks'] loop
    execute format('create index %I on public.%I (user_id, seq)', t||'_user_seq', t);
  end loop; end $$;

-- One row per operation the server has already applied: replays return the stored answer.
create table public.sync_operations (
  user_id uuid not null references auth.users on delete cascade, op_id uuid not null,
  result jsonb not null, applied_at timestamptz not null default now(), primary key (user_id, op_id)
);

-- ───────────────────────── Community (server-authoritative) ─────────────────────────
create table public.recipe_ratings (
  user_id uuid not null references auth.users on delete cascade, recipe_id uuid not null references public.recipes on delete cascade,
  stars int not null check (stars between 1 and 5), created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  primary key (user_id, recipe_id)                                -- one rating per person per recipe
);
create index on public.recipe_ratings (recipe_id);
create table public.recipe_comments (
  id uuid primary key default gen_random_uuid(), recipe_id uuid not null references public.recipes on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  body text not null check (char_length(btrim(body)) between 1 and 1000),
  status text not null default 'ok' check (status in ('ok','hidden')), created_at timestamptz not null default now()
);
create index on public.recipe_comments (recipe_id, created_at desc);
create index on public.recipe_comments (user_id, created_at desc);
create table public.creator_follows (
  follower_id uuid not null references auth.users on delete cascade, creator_id uuid not null references public.profiles on delete cascade,
  created_at timestamptz not null default now(), primary key (follower_id, creator_id), check (follower_id <> creator_id)
);
create index on public.creator_follows (creator_id);
create table public.content_reports (
  id uuid primary key default gen_random_uuid(), reporter_id uuid not null references auth.users on delete cascade,
  recipe_id uuid references public.recipes on delete cascade, comment_id uuid references public.recipe_comments on delete cascade,
  reason text not null check (reason in ('spam','harassment','inappropriate','misleading','copyright','dangerous')),
  detail text not null default '' check (char_length(detail) <= 1000),
  status text not null default 'open' check (status in ('open','actioned','dismissed')), created_at timestamptz not null default now(),
  check (num_nonnulls(recipe_id, comment_id) = 1)
);
create unique index content_reports_once on public.content_reports (reporter_id, coalesce(recipe_id, comment_id)) where status = 'open';
create index on public.content_reports (status, created_at);
create index on public.content_reports (recipe_id);
create index on public.content_reports (comment_id);
create table public.moderation_events (
  id bigint generated always as identity primary key, moderator_id uuid references auth.users on delete set null,
  report_id uuid references public.content_reports on delete set null, action text not null, target text not null,
  note text not null default '', created_at timestamptz not null default now()
);
create index on public.moderation_events (moderator_id);
create index on public.moderation_events (report_id);
