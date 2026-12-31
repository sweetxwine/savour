-- SAVOUR 0003: the functions the app calls. Unless marked otherwise they run as the caller, so RLS still applies inside.

create function public.recipe_doc(rid uuid) returns jsonb language sql stable set search_path = public, pg_temp as $$
  select to_jsonb(r) - 'search' - 'seq' || jsonb_build_object(
    'ingredients', coalesce((select jsonb_agg(to_jsonb(i) - 'recipe_id' - 'position' order by i.position) from recipe_ingredients i where i.recipe_id = r.id), '[]'),
    'steps', coalesce((select jsonb_agg(to_jsonb(s) - 'recipe_id' - 'position' order by s.position) from recipe_steps s where s.recipe_id = r.id), '[]'),
    'videos', coalesce((select jsonb_agg(jsonb_build_object('provider', v.provider, 'external_id', v.external_id, 'url', v.url, 'title', v.title, 'channel', v.channel, 'embeddable', v.embeddable) order by v.position) from video_references v where v.recipe_id = r.id), '[]'),
    'author', (select jsonb_build_object('id', p.id, 'username', p.username, 'display_name', p.display_name, 'avatar_path', p.avatar_path) from profiles p where p.id = r.owner_id and p.is_public),
    'rating_sum', coalesce(st.rating_sum, 0), 'rating_count', coalesce(st.rating_count, 0), 'comment_count', coalesce(st.comment_count, 0))
  from recipes r left join recipe_stats st on st.recipe_id = r.id where r.id = rid $$;

create function public.get_recipes(ids uuid[]) returns jsonb language sql stable set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(public.recipe_doc(r.id)), '[]') from recipes r where r.id = any (ids[1:100]) and r.deleted_at is null $$;

create function public.get_catalog(known text default null) returns jsonb language sql stable set search_path = public, pg_temp as $$
  select case when m.version = known then jsonb_build_object('version', m.version, 'unchanged', true) else jsonb_build_object('version', m.version,
    'sources', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from culinary_sources x),
    'cuisines', (select coalesce(jsonb_agg(to_jsonb(x) || jsonb_build_object('regions', (select coalesce(jsonb_agg(jsonb_build_object('name', g.name, 'note', g.note) order by g.position), '[]') from cuisine_regions g where g.cuisine_slug = x.slug)) order by x.name), '[]') from cuisines x),
    'ingredients', (select coalesce(jsonb_agg(to_jsonb(x) || jsonb_build_object('aliases', (select coalesce(jsonb_agg(a.alias order by a.alias), '[]') from ingredient_aliases a where a.ingredient_slug = x.slug)) order by x.name), '[]') from ingredients x),
    'substitutions', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from ingredient_substitutions x),
    'relations', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from ingredient_relations x),
    'techniques', (select coalesce(jsonb_agg(to_jsonb(x) || jsonb_build_object(
        'steps', (select coalesce(jsonb_agg(s.body order by s.position), '[]') from technique_steps s where s.technique_slug = x.slug),
        'videos', (select coalesce(jsonb_agg(jsonb_build_object('provider', v.provider, 'external_id', v.external_id, 'url', v.url, 'title', v.title, 'channel', v.channel, 'embeddable', v.embeddable) order by v.position), '[]') from video_references v where v.technique_slug = x.slug)) order by x.name), '[]') from cooking_techniques x),
    'recipes', (select coalesce(jsonb_agg(public.recipe_doc(r.id) order by r.title), '[]') from recipes r where r.owner_id is null and r.visibility = 'public')) end
  from catalog_meta m $$;

-- ───────────────────────── Sync: push ─────────────────────────
create function public.save_recipe(rid uuid, doc jsonb) returns void language plpgsql set search_path = public, pg_temp as $$
declare rec recipes; arr text[];
begin
  if jsonb_array_length(coalesce(doc->'ingredients', '[]')) > 100 or jsonb_array_length(coalesce(doc->'steps', '[]')) > 100
     or jsonb_array_length(coalesce(doc->'videos', '[]')) > 6 then
    raise exception 'That recipe is too large (100 ingredients, 100 steps and 6 videos at most)' using errcode = '22023'; end if;
  rec := jsonb_populate_record(null::recipes, doc - 'ingredients' - 'steps' - 'videos' - 'search');
  insert into recipes (id, owner_id, title, description, image_path, gallery, cuisine_slug, meal_types, categories, tags, diets, equipment, techniques,
      servings, prep_min, cook_min, rest_min, difficulty, provenance, attribution, variation_of, variation_note, art, archived)
  values (rid, auth.uid(), rec.title, coalesce(rec.description, ''), rec.image_path, coalesce(rec.gallery, '{}'), rec.cuisine_slug, coalesce(rec.meal_types, '{}'),
      coalesce(rec.categories, '{}'), coalesce(rec.tags, '{}'), coalesce(rec.diets, '{}'), coalesce(rec.equipment, '{}'), coalesce(rec.techniques, '{}'),
      coalesce(rec.servings, 4), coalesce(rec.prep_min, 0), coalesce(rec.cook_min, 0), coalesce(rec.rest_min, 0), coalesce(rec.difficulty, 1),
      coalesce(rec.provenance, 'user'), coalesce(rec.attribution, ''), rec.variation_of, coalesce(rec.variation_note, ''), rec.art, coalesce(rec.archived, false))
  on conflict (id) do update set title = excluded.title, description = excluded.description, image_path = excluded.image_path, gallery = excluded.gallery,
      cuisine_slug = excluded.cuisine_slug, meal_types = excluded.meal_types, categories = excluded.categories, tags = excluded.tags, diets = excluded.diets,
      equipment = excluded.equipment, techniques = excluded.techniques, servings = excluded.servings, prep_min = excluded.prep_min, cook_min = excluded.cook_min,
      rest_min = excluded.rest_min, difficulty = excluded.difficulty, attribution = excluded.attribution, variation_of = excluded.variation_of,
      variation_note = excluded.variation_note, art = excluded.art, archived = excluded.archived, deleted_at = null;
  delete from recipe_ingredients where recipe_id = rid;
  insert into recipe_ingredients (recipe_id, position, section, ingredient_slug, name, qty, unit, note, optional)
    select rid, t.ord, coalesce(x.section, ''), x.ingredient_slug, x.name, x.qty, coalesce(x.unit, ''), coalesce(x.note, ''), coalesce(x.optional, false)
    from jsonb_array_elements(coalesce(doc->'ingredients', '[]')) with ordinality t(e, ord), jsonb_populate_record(null::recipe_ingredients, t.e) x;
  delete from recipe_steps where recipe_id = rid;
  insert into recipe_steps (recipe_id, position, section, body, timer_seconds, timer_label, uses, image_path)
    select rid, t.ord, coalesce(x.section, ''), x.body, x.timer_seconds, coalesce(x.timer_label, ''), coalesce(x.uses, '{}'), x.image_path
    from jsonb_array_elements(coalesce(doc->'steps', '[]')) with ordinality t(e, ord), jsonb_populate_record(null::recipe_steps, t.e) x;
  delete from video_references where recipe_id = rid;
  insert into video_references (provider, external_id, url, title, channel, recipe_id, embeddable, position)
    select x.provider, x.external_id, x.url, coalesce(x.title, ''), coalesce(x.channel, ''), rid, coalesce(x.embeddable, true), t.ord
    from jsonb_array_elements(coalesce(doc->'videos', '[]')) with ordinality t(e, ord), jsonb_populate_record(null::video_references, t.e) x;
  select * into rec from recipes where id = rid;
  if rec.visibility = 'public' and (not exists (select 1 from recipe_ingredients where recipe_id = rid) or not exists (select 1 from recipe_steps where recipe_id = rid)) then
    raise exception 'A published recipe needs at least one ingredient and one step' using errcode = 'P0001', hint = 'incomplete'; end if;
  insert into recipe_versions (recipe_id, version, snapshot) values (rid, rec.version, recipe_doc(rid) - 'author' - 'rating_sum' - 'rating_count' - 'comment_count');
end $$;

create function public.sync_apply(op jsonb) returns jsonb language plpgsql set search_path = public, pg_temp as $$
declare
  uid uuid := auth.uid(); entity text := op->>'entity'; eid uuid := (op->>'entity_id')::uuid; kind text := op->>'type';
  base int := (op->>'base_version')::int; patch jsonb := coalesce(op->'payload', '{}');
  allowed text[]; cols text; cur jsonb; res jsonb; stale boolean; extra jsonb;
begin
  if eid is null or kind not in ('upsert','delete') then raise exception 'Malformed operation' using errcode = '22023'; end if;

  if entity = 'recipes' then
    if exists (select 1 from recipes where id = eid and owner_id is distinct from uid) then raise exception 'Not your recipe' using errcode = '42501'; end if;
    select jsonb_build_object('version', version) into cur from recipes where id = eid for update;
    if kind = 'delete' then
      update recipes set deleted_at = now(), visibility = 'private' where id = eid;
      return jsonb_build_object('status', 'applied', 'deleted', true);
    end if;
    if cur is not null and base is distinct from (cur->>'version')::int then
      return jsonb_build_object('status', 'conflict', 'row', recipe_doc(eid)); end if;
    perform save_recipe(eid, patch);
    return jsonb_build_object('status', 'applied', 'row', recipe_doc(eid));
  end if;

  allowed := case entity
    when 'pantry_items' then array['ingredient_slug','name','qty','unit','category','location','purchased_on','expires_on','note','available']
    when 'shopping_lists' then array['name','archived']
    when 'shopping_list_items' then array['list_id','ingredient_slug','name','qty','unit','category','checked','note']
    when 'planned_meals' then array['on_date','slot','recipe_id','title','servings','note']
    when 'cooking_sessions' then array['recipe_id','title','servings','step_count','completed_steps','current_step','status','started_at','finished_at','reflection']
    when 'recipe_notes' then array['recipe_id','step','body','conflict_of']
    when 'collections' then array['name','description','visibility']
    when 'collection_recipes' then array['collection_id','recipe_id']
    when 'recipe_bookmarks' then array['recipe_id']
    when 'user_preferences' then array['diets','cuisines','units','household','assume_staples','keep_awake','timer_sound','timer_notify','onboarded'] end;
  if allowed is null then raise exception 'Unknown record type' using errcode = '22023'; end if;

  execute format('select to_jsonb(t) from %I t where id = $1 and user_id = $2 for update', entity) into cur using eid, uid;

  if kind = 'delete' then
    if cur is not null and cur->>'deleted_at' is null then
      execute format('update %I set deleted_at = now() where id = $1 and user_id = $2', entity) using eid, uid; end if;
    return jsonb_build_object('status', 'applied', 'deleted', true);
  end if;

  select string_agg(quote_ident(c), ', ') into cols from unnest(allowed) c where patch ? c;
  if cols is null then return jsonb_build_object('status', 'applied', 'row', cur); end if;

  if cur is null then
    begin
      execute format('insert into %I as t (id, user_id, %s) select $1, $2, %s from jsonb_populate_record(null::%I, $3) returning to_jsonb(t)', entity, cols, cols, entity)
        into res using eid, uid, patch;
    exception when unique_violation then
      -- The same thing was saved on two devices while offline: keep the one the server already has.
      if entity = 'recipe_bookmarks' then
        select to_jsonb(b) into res from recipe_bookmarks b where user_id = uid and recipe_id = (patch->>'recipe_id')::uuid and deleted_at is null;
      elsif entity = 'collection_recipes' then
        select to_jsonb(c) into res from collection_recipes c where user_id = uid and collection_id = (patch->>'collection_id')::uuid and recipe_id = (patch->>'recipe_id')::uuid and deleted_at is null;
      end if;
      if res is null then raise; end if;
      return jsonb_build_object('status', 'merged', 'row', res, 'replaces', eid);
    end;
    return jsonb_build_object('status', 'applied', 'row', res);
  end if;

  stale := base is distinct from (cur->>'version')::int;
  if stale and entity = 'pantry_items' and patch ? 'qty' and cur->>'deleted_at' is null
     and (cur->>'qty')::numeric is distinct from (patch->>'qty')::numeric then
    return jsonb_build_object('status', 'conflict', 'row', cur);
  end if;
  if stale and entity = 'recipe_notes' and patch ? 'body' and cur->>'deleted_at' is null and cur->>'body' is distinct from patch->>'body' then
    insert into recipe_notes (id, user_id, recipe_id, step, body, conflict_of)
      values (gen_random_uuid(), uid, (cur->>'recipe_id')::uuid, (cur->>'step')::int, patch->>'body', eid) returning to_jsonb(recipe_notes) into extra;
    return jsonb_build_object('status', 'merged', 'row', cur, 'extra', extra);
  end if;
  if stale and entity = 'cooking_sessions' then
    if patch ? 'completed_steps' then
      patch := jsonb_set(patch, '{completed_steps}', (select coalesce(jsonb_agg(distinct v order by v), '[]') from (
        select value v from jsonb_array_elements(patch->'completed_steps') union select value from jsonb_array_elements(cur->'completed_steps')) u)); end if;
    if cur->>'status' = 'done' and patch ? 'status' then patch := jsonb_set(patch, '{status}', '"done"'); end if;
  end if;
  execute format('update %I t set (%s, deleted_at) = (select %s, null::timestamptz from jsonb_populate_record(t, $1)) where id = $2 and user_id = $3 returning to_jsonb(t)', entity, cols, cols)
    into res using patch, eid, uid;
  return jsonb_build_object('status', case when stale then 'merged' else 'applied' end, 'row', res);
end $$;

create function public.sync_push(ops jsonb) returns jsonb language plpgsql set search_path = public, pg_temp as $$
declare uid uuid := auth.uid(); op jsonb; res jsonb; out jsonb := '[]'; oid uuid;
begin
  if uid is null then raise exception 'Sign in first' using errcode = '28000'; end if;
  if jsonb_typeof(ops) <> 'array' or jsonb_array_length(ops) > 100 or octet_length(ops::text) > 2000000 then
    raise exception 'Too much to sync at once' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended(uid::text, 0));   -- one push per person at a time keeps seq ordered
  for op in select value from jsonb_array_elements(ops) loop
    begin
      oid := (op->>'op_id')::uuid;
      select result into res from sync_operations where user_id = uid and op_id = oid;
      if found then res := res || '{"replayed": true}';
      else
        res := sync_apply(op);
        if res->>'status' in ('applied','merged') then insert into sync_operations (user_id, op_id, result) values (uid, oid, res); end if;
      end if;
    exception when others then res := jsonb_build_object('status', 'rejected', 'code', sqlstate, 'message', sqlerrm);
    end;
    out := out || jsonb_build_array(res || jsonb_build_object('op_id', op->>'op_id'));
  end loop;
  return out;
end $$;

-- ───────────────────────── Sync: pull ─────────────────────────
create function public.sync_pull(since bigint default 0) returns jsonb language plpgsql stable set search_path = public, pg_temp as $$
declare uid uuid := auth.uid(); t text; rows jsonb; hi bigint; top bigint := since; out jsonb := '{}';
begin
  if uid is null then raise exception 'Sign in first' using errcode = '28000'; end if;
  foreach t in array array['pantry_items','shopping_lists','shopping_list_items','planned_meals','cooking_sessions','recipe_notes',
      'collections','collection_recipes','recipe_bookmarks','user_preferences'] loop
    execute format('select coalesce(jsonb_agg(to_jsonb(x)), ''[]''), max(seq) from %I x where user_id = $1 and seq > $2 and ($2 > 0 or deleted_at is null)', t) into rows, hi using uid, since;
    out := out || jsonb_build_object(t, rows); top := greatest(top, coalesce(hi, 0));
  end loop;
  select coalesce(jsonb_agg(case when deleted_at is null then recipe_doc(id) else jsonb_build_object('id', id, 'deleted_at', deleted_at) end), '[]'), max(seq)
    into rows, hi from recipes where owner_id = uid and seq > since and (since > 0 or deleted_at is null);
  out := out || jsonb_build_object('recipes', rows); top := greatest(top, coalesce(hi, 0));
  return jsonb_build_object('cursor', top, 'entities', out,
    'profile', (select to_jsonb(p) from profiles p where id = uid), 'role', (select role from user_roles where user_id = uid));
end $$;

-- ───────────────────────── Publishing and discovery ─────────────────────────
create function public.publish_recipe(rid uuid, make_public boolean) returns jsonb language plpgsql set search_path = public, pg_temp as $$
begin
  update recipes set visibility = case when make_public then 'public' else 'private' end where id = rid and owner_id = auth.uid() and deleted_at is null;
  if not found then raise exception 'Recipe not found' using errcode = '42501'; end if;
  return recipe_doc(rid);
end $$;

create function public.discover_recipes(filters jsonb default '{}', page int default 0) returns jsonb language plpgsql stable set search_path = public, pg_temp as $$
declare q text := nullif(btrim(filters->>'q'), ''); tsq tsquery; result jsonb; sort text := coalesce(filters->>'sort', 'new');
begin
  if q is not null then
    select to_tsquery('simple', string_agg(quote_literal(w) || ':*', ' & ')) into tsq from regexp_split_to_table(lower(left(q, 80)), '[^[:alnum:]]+') w where w <> ''; end if;
  select coalesce(jsonb_agg(card), '[]') into result from (
    select jsonb_build_object('id', r.id, 'slug', r.slug, 'title', r.title, 'description', r.description, 'image_path', r.image_path, 'art', r.art, 'cuisine_slug', r.cuisine_slug,
      'meal_types', r.meal_types, 'diets', r.diets, 'servings', r.servings, 'prep_min', r.prep_min, 'cook_min', r.cook_min, 'rest_min', r.rest_min, 'difficulty', r.difficulty,
      'provenance', r.provenance, 'owner_id', r.owner_id, 'published_at', r.published_at, 'rating_sum', coalesce(s.rating_sum, 0), 'rating_count', coalesce(s.rating_count, 0),
      'author', case when p.id is null then null else jsonb_build_object('id', p.id, 'username', p.username, 'display_name', p.display_name, 'avatar_path', p.avatar_path) end) card
    from recipes r left join recipe_stats s on s.recipe_id = r.id left join profiles p on p.id = r.owner_id and p.is_public
    where r.visibility = 'public' and r.deleted_at is null and not r.archived and r.moderation_status = 'ok'
      and (tsq is null or r.search @@ tsq or exists (select 1 from recipe_ingredients i where i.recipe_id = r.id and i.name ilike '%' || replace(replace(q, '%', ''), '_', '') || '%'))
      and (filters->>'cuisine' is null or r.cuisine_slug = filters->>'cuisine')
      and (filters->>'meal' is null or filters->>'meal' = any (r.meal_types))
      and (filters->>'technique' is null or filters->>'technique' = any (r.techniques))
      and (filters->>'difficulty' is null or r.difficulty = (filters->>'difficulty')::int)
      and (filters->>'max_prep' is null or r.prep_min <= (filters->>'max_prep')::int)
      and (filters->>'max_total' is null or r.prep_min + r.cook_min + r.rest_min <= (filters->>'max_total')::int)
      and (filters->>'diet' is null or filters->>'diet' = any (r.diets))
      and (filters->>'ingredient' is null or exists (select 1 from recipe_ingredients i where i.recipe_id = r.id and i.ingredient_slug = filters->>'ingredient'))
      and (filters->>'creator' is null or p.username = filters->>'creator')
      and (filters->>'community' is null or r.owner_id is not null)
      and (filters->>'min_rating' is null or (s.rating_count > 0 and s.rating_sum::numeric / s.rating_count >= (filters->>'min_rating')::numeric))
    order by case when sort = 'rating' then s.rating_sum::numeric / nullif(s.rating_count, 0) end desc nulls last, case when sort = 'rating' then s.rating_count end desc nulls last,
      case when sort = 'quick' then r.prep_min + r.cook_min + r.rest_min end, case when sort = 'title' then r.title end, r.published_at desc nulls last, r.id
    limit 20 offset greatest(page, 0) * 20) c;
  return result;
end $$;

create function public.recipe_social(rid uuid, page int default 0) returns jsonb language sql stable set search_path = public, pg_temp as $$
  select jsonb_build_object('my_rating', (select stars from recipe_ratings where recipe_id = rid and user_id = auth.uid()),
    'stats', (select to_jsonb(s) from recipe_stats s where recipe_id = rid),
    'comments', coalesce((select jsonb_agg(x.c) from (select jsonb_build_object('id', c.id, 'body', c.body, 'created_at', c.created_at, 'mine', c.user_id = auth.uid(), 'status', c.status,
        'author', case when p.id is null then null else jsonb_build_object('username', p.username, 'display_name', p.display_name, 'avatar_path', p.avatar_path) end) c
      from recipe_comments c left join profiles p on p.id = c.user_id where c.recipe_id = rid order by c.created_at desc limit 20 offset greatest(page, 0) * 20) x), '[]'),
    'variations', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'title', v.title, 'note', v.variation_note)) from recipes v
      where v.variation_of = rid and v.visibility = 'public' and v.deleted_at is null), '[]')) $$;

-- Runs with elevated rights only to count followers; it returns public profile fields and nothing else.
create function public.get_creator(uname text) returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('id', p.id, 'username', p.username, 'display_name', p.display_name, 'bio', p.bio, 'avatar_path', p.avatar_path, 'interests', p.interests,
    'followers', (select count(*) from creator_follows f where f.creator_id = p.id), 'following', (select count(*) from creator_follows f where f.follower_id = p.id),
    'i_follow', exists (select 1 from creator_follows f where f.creator_id = p.id and f.follower_id = auth.uid()),
    'recipe_count', (select count(*) from recipes r where r.owner_id = p.id and r.visibility = 'public' and r.deleted_at is null and r.moderation_status = 'ok' and not r.archived),
    'collections', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'description', c.description,
        'count', (select count(*) from collection_recipes cr join recipes r on r.id = cr.recipe_id where cr.collection_id = c.id and cr.deleted_at is null and r.visibility = 'public' and r.moderation_status = 'ok' and r.deleted_at is null and not r.archived)) order by c.created_at desc)
      from collections c where c.user_id = p.id and c.visibility = 'public' and c.deleted_at is null), '[]'))
  from profiles p where p.username = lower(uname) and p.is_public and auth.uid() is not null $$;

create function public.list_creators() returns jsonb language sql stable set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(to_jsonb(x)), '[]') from (select p.username, p.display_name, p.avatar_path, p.bio, count(*)::int recipe_count from profiles p
    join recipes r on r.owner_id = p.id and r.visibility = 'public' and r.deleted_at is null and r.moderation_status = 'ok' and not r.archived
    where p.is_public group by p.id order by max(r.published_at) desc limit 12) x $$;

create function public.get_public_collection(cid uuid) returns jsonb language sql stable set search_path = public, pg_temp as $$
  select jsonb_build_object('id', c.id, 'name', c.name, 'description', c.description, 'owner', (select jsonb_build_object('username', p.username, 'display_name', p.display_name) from profiles p where p.id = c.user_id and p.is_public),
    'recipes', coalesce((select jsonb_agg(recipe_doc(r.id) order by cr.created_at) from collection_recipes cr join recipes r on r.id = cr.recipe_id where cr.collection_id = c.id and cr.deleted_at is null and r.deleted_at is null), '[]'))
  from collections c where c.id = cid and c.deleted_at is null $$;

create function public.update_profile(patch jsonb) returns jsonb language plpgsql set search_path = public, pg_temp as $$
declare p profiles;
begin
  select * into p from profiles where id = auth.uid();
  if not found then raise exception 'Sign in first' using errcode = '28000'; end if;
  p := jsonb_populate_record(p, patch - 'id' - 'created_at' - 'updated_at');
  update profiles set username = nullif(lower(btrim(p.username)), ''), display_name = btrim(p.display_name), bio = p.bio, avatar_path = p.avatar_path,
    interests = p.interests, is_public = p.is_public where id = auth.uid() returning * into p;
  return to_jsonb(p);
exception when unique_violation then raise exception 'That username is taken' using errcode = 'P0001', hint = 'username_taken';
end $$;

-- ───────────────────────── Moderation (elevated, checks the caller's role itself) ─────────────────────────
create function public.moderation_queue() returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not is_moderator() then raise exception 'Moderators only' using errcode = '42501'; end if;
  return jsonb_build_object(
    'reports', coalesce((select jsonb_agg(to_jsonb(x)) from (select c.id, c.reason, c.detail, c.created_at, c.recipe_id, c.comment_id, r.title recipe_title, r.moderation_status recipe_status, m.body comment_body, m.recipe_id comment_recipe_id
      from content_reports c left join recipes r on r.id = c.recipe_id left join recipe_comments m on m.id = c.comment_id where c.status = 'open' order by c.created_at limit 100) x), '[]'),
    'log', coalesce((select jsonb_agg(to_jsonb(x)) from (select e.id, e.action, e.target, e.note, e.created_at, p.display_name moderator from moderation_events e left join profiles p on p.id = e.moderator_id order by e.id desc limit 50) x), '[]'));
end $$;
create function public.moderate_report(report uuid, action text, note text default '') returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare c content_reports;
begin
  if not is_moderator() then raise exception 'Moderators only' using errcode = '42501'; end if;
  if action not in ('dismiss','hide','restore') then raise exception 'Unknown action' using errcode = '22023'; end if;
  select * into c from content_reports where id = report for update;
  if not found then raise exception 'Report not found' using errcode = 'P0002'; end if;
  if action <> 'dismiss' then
    update recipes set moderation_status = case action when 'hide' then 'hidden' else 'ok' end where id = c.recipe_id;
    update recipe_comments set status = case action when 'hide' then 'hidden' else 'ok' end where id = c.comment_id;
  end if;
  update content_reports set status = case action when 'dismiss' then 'dismissed' else 'actioned' end where id = report;
  insert into moderation_events (moderator_id, report_id, action, target, note)
    values (auth.uid(), report, action, coalesce('recipe ' || c.recipe_id, 'comment ' || c.comment_id), left(coalesce(note, ''), 500));
end $$;

-- Removes the account and, through cascades, everything it owns. Photos are removed by the client first.
create function public.delete_account() returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '28000'; end if;
  delete from auth.users where id = auth.uid();
end $$;

do $$ declare f text; begin
  foreach f in array array['recipe_doc(uuid)','get_recipes(uuid[])','get_catalog(text)','save_recipe(uuid,jsonb)','sync_apply(jsonb)','sync_push(jsonb)','sync_pull(bigint)',
    'publish_recipe(uuid,boolean)','discover_recipes(jsonb,int)','recipe_social(uuid,int)','get_creator(text)','list_creators()','get_public_collection(uuid)','update_profile(jsonb)',
    'moderation_queue()','moderate_report(uuid,text,text)','delete_account()'] loop
    execute 'revoke execute on function public.' || f || ' from public, anon';
    execute 'grant execute on function public.' || f || ' to authenticated';
  end loop; end $$;
