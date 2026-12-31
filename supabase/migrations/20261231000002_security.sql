-- SAVOUR 0002: triggers that protect integrity, then row-level security.

create function public.is_moderator() returns boolean language sql stable security definer set search_path = public, pg_temp as
$$ select exists (select 1 from user_roles where user_id = auth.uid()) $$;

-- Versions, cursors and timestamps always come from the server.
create function public.touch_row() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if tg_op = 'INSERT' then new.version := 1; new.created_at := now();
  else new.version := old.version + 1; new.created_at := old.created_at; end if;
  new.updated_at := now(); new.seq := nextval('public.sync_seq');
  return new;
end $$;
do $$ declare t text; begin
  foreach t in array array['recipes','pantry_items','shopping_lists','shopping_list_items','planned_meals','cooking_sessions',
    'recipe_notes','collections','collection_recipes','recipe_bookmarks','user_preferences'] loop
    execute format('create trigger touch before insert or update on public.%I for each row execute function public.touch_row()', t);
  end loop; end $$;

-- What an ordinary signed-in client may never set on a recipe, however the request is made.
create function public.guard_recipe() returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if current_user in ('authenticated','anon') then
    if tg_op = 'INSERT' then
      new.owner_id := auth.uid(); new.moderation_status := 'ok'; new.slug := null; new.published_at := null;
      if new.visibility = 'public' then raise exception 'Save the recipe before publishing it' using errcode = '22023'; end if;
    else
      new.owner_id := old.owner_id; new.moderation_status := old.moderation_status; new.slug := old.slug; new.published_at := old.published_at;
    end if;
    if new.provenance not in ('user','imported') then new.provenance := 'user'; end if;
    -- Drawing hints become SVG on other people's screens: plain words, colours and numbers only.
    if new.art is not null and not coalesce(new.art->>'bg' ~* '^#[0-9a-f]{6}$' and new.art->>'vessel' ~* '^[a-z]+ #[0-9a-f]{6}$' and new.art->>'layers' ~* '^[a-z0-9#,.; -]+$' and length(new.art->>'layers') <= 3000, false) then new.art := null; end if;
  end if;
  if new.visibility = 'public' and new.owner_id is not null and (tg_op = 'INSERT' or old.visibility = 'private') then
    if not exists (select 1 from profiles where id = new.owner_id and is_public) then
      raise exception 'Set up your public cook profile before publishing' using errcode = 'P0001', hint = 'profile_required'; end if;
    if not exists (select 1 from recipe_ingredients where recipe_id = new.id) or not exists (select 1 from recipe_steps where recipe_id = new.id) then
      raise exception 'A published recipe needs at least one ingredient and one step' using errcode = 'P0001', hint = 'incomplete'; end if;
    new.published_at := coalesce(new.published_at, now());
  end if;
  return new;
end $$;
create trigger guard before insert or update on public.recipes for each row execute function public.guard_recipe();

create function public.new_user() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into profiles (id, display_name) values (new.id, coalesce(nullif(left(btrim(new.raw_user_meta_data->>'display_name'), 60), ''), 'Cook'))
  on conflict do nothing;
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.new_user();

create function public.rating_stats() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare rid uuid := coalesce(new.recipe_id, old.recipe_id);
begin
  if not exists (select 1 from recipes where id = rid) then return null; end if;   -- recipe itself is being deleted
  insert into recipe_stats (recipe_id, rating_sum, rating_count, comment_count) values (rid,
    (select coalesce(sum(stars), 0) from recipe_ratings where recipe_id = rid), (select count(*) from recipe_ratings where recipe_id = rid),
    (select count(*) from recipe_comments where recipe_id = rid and status = 'ok'))
  on conflict (recipe_id) do update set rating_sum = excluded.rating_sum, rating_count = excluded.rating_count, comment_count = excluded.comment_count;
  return null;
end $$;
create trigger stats after insert or update or delete on public.recipe_ratings for each row execute function public.rating_stats();
create trigger stats after insert or update or delete on public.recipe_comments for each row execute function public.rating_stats();

create function public.limit_comments() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if (select count(*) from recipe_comments where user_id = new.user_id and created_at > now() - interval '10 minutes') >= 10 then
    raise exception 'You are commenting quickly. Try again in a few minutes.' using errcode = 'P0001', hint = 'rate_limited'; end if;
  new.created_at := now(); return new;
end $$;
create trigger limiter before insert on public.recipe_comments for each row execute function public.limit_comments();
create function public.limit_reports() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if (select count(*) from content_reports where reporter_id = new.reporter_id and created_at > now() - interval '1 day') >= 20 then
    raise exception 'You have reached today''s report limit.' using errcode = 'P0001', hint = 'rate_limited'; end if;
  new.created_at := now(); return new;
end $$;
create trigger limiter before insert on public.content_reports for each row execute function public.limit_reports();

-- ───────────────────────── Grants: start from nothing ─────────────────────────
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function public.is_moderator() to authenticated;

do $$ declare t text; begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
  -- Reference data: any signed-in cook can read, nobody can write from a client.
  foreach t in array array['culinary_sources','cuisines','cuisine_regions','ingredients','ingredient_aliases','ingredient_substitutions',
    'ingredient_relations','cooking_techniques','technique_steps','catalog_meta'] loop
    execute format('grant select on public.%I to authenticated', t);
    execute format('create policy read_all on public.%I for select to authenticated using (true)', t);
  end loop;
  -- Personal tables: the owner and nobody else.
  foreach t in array array['pantry_items','shopping_lists','shopping_list_items','planned_meals','cooking_sessions','recipe_notes',
    'collections','collection_recipes','recipe_bookmarks','user_preferences'] loop
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('create policy own_rows on public.%I for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))', t);
  end loop;
end $$;

create policy public_collections on public.collections for select to authenticated using (visibility = 'public' and deleted_at is null);
create policy public_collection_recipes on public.collection_recipes for select to authenticated
  using (deleted_at is null and exists (select 1 from public.collections c where c.id = collection_id and c.visibility = 'public' and c.deleted_at is null));

grant select, insert on public.sync_operations to authenticated;
create policy own_ops_read on public.sync_operations for select to authenticated using (user_id = (select auth.uid()));
create policy own_ops_add on public.sync_operations for insert to authenticated with check (user_id = (select auth.uid()));

grant select, update (username, display_name, bio, avatar_path, interests, is_public) on public.profiles to authenticated;
create policy read_profiles on public.profiles for select to authenticated using (is_public or id = (select auth.uid()));
create policy edit_own_profile on public.profiles for update to authenticated using (id = (select auth.uid())) with check (id = (select auth.uid()));

grant select on public.user_roles to authenticated;
create policy own_role on public.user_roles for select to authenticated using (user_id = (select auth.uid()));

grant select, insert, update on public.recipes to authenticated;
create policy read_recipes on public.recipes for select to authenticated using (
  owner_id = (select auth.uid()) or (visibility = 'public' and moderation_status = 'ok' and deleted_at is null and not archived)
  or (visibility = 'public' and (select public.is_moderator())));
create policy add_recipes on public.recipes for insert to authenticated with check (owner_id = (select auth.uid()));
create policy edit_recipes on public.recipes for update to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));

grant select, insert, update, delete on public.recipe_ingredients, public.recipe_steps, public.video_references to authenticated;
do $$ declare t text; begin
  foreach t in array array['recipe_ingredients','recipe_steps'] loop
    execute format('create policy read_with_recipe on public.%I for select to authenticated using (exists (select 1 from public.recipes r where r.id = recipe_id))', t);
  end loop;
  foreach t in array array['recipe_ingredients','recipe_steps','video_references'] loop
    execute format('create policy add_own on public.%I for insert to authenticated with check (exists (select 1 from public.recipes r where r.id = recipe_id and r.owner_id = (select auth.uid())))', t);
    execute format('create policy edit_own on public.%I for update to authenticated using (exists (select 1 from public.recipes r where r.id = recipe_id and r.owner_id = (select auth.uid()))) with check (exists (select 1 from public.recipes r where r.id = recipe_id and r.owner_id = (select auth.uid())))', t);
    execute format('create policy delete_own on public.%I for delete to authenticated using (exists (select 1 from public.recipes r where r.id = recipe_id and r.owner_id = (select auth.uid())))', t);
  end loop; end $$;
create policy read_videos on public.video_references for select to authenticated
  using (recipe_id is null or exists (select 1 from public.recipes r where r.id = recipe_id));

grant select, insert on public.recipe_versions to authenticated;
create policy own_versions on public.recipe_versions for select to authenticated using (exists (select 1 from public.recipes r where r.id = recipe_id and r.owner_id = (select auth.uid())));
create policy add_versions on public.recipe_versions for insert to authenticated with check (exists (select 1 from public.recipes r where r.id = recipe_id and r.owner_id = (select auth.uid())));

grant select on public.recipe_stats to authenticated;
create policy read_stats on public.recipe_stats for select to authenticated using (exists (select 1 from public.recipes r where r.id = recipe_id));

grant select, insert, delete, update (stars) on public.recipe_ratings to authenticated;
create policy own_ratings on public.recipe_ratings for select to authenticated using (user_id = (select auth.uid()));
create policy add_rating on public.recipe_ratings for insert to authenticated with check (user_id = (select auth.uid())
  and exists (select 1 from public.recipes r where r.id = recipe_id and r.visibility = 'public' and r.owner_id is distinct from (select auth.uid())));
create policy change_rating on public.recipe_ratings for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy remove_rating on public.recipe_ratings for delete to authenticated using (user_id = (select auth.uid()));

grant select, delete, insert (recipe_id, user_id, body) on public.recipe_comments to authenticated;
create policy read_comments on public.recipe_comments for select to authenticated using (
  (status = 'ok' and exists (select 1 from public.recipes r where r.id = recipe_id)) or user_id = (select auth.uid()) or (select public.is_moderator()));
create policy add_comment on public.recipe_comments for insert to authenticated with check (user_id = (select auth.uid())
  and exists (select 1 from public.recipes r where r.id = recipe_id and r.visibility = 'public'));
create policy remove_comment on public.recipe_comments for delete to authenticated using (user_id = (select auth.uid()));

grant select, delete, insert (follower_id, creator_id) on public.creator_follows to authenticated;
create policy own_follows on public.creator_follows for select to authenticated using (follower_id = (select auth.uid()));
create policy add_follow on public.creator_follows for insert to authenticated with check (follower_id = (select auth.uid())
  and exists (select 1 from public.profiles p where p.id = creator_id and p.is_public));
create policy remove_follow on public.creator_follows for delete to authenticated using (follower_id = (select auth.uid()));

grant select, insert (reporter_id, recipe_id, comment_id, reason, detail) on public.content_reports to authenticated;
create policy read_reports on public.content_reports for select to authenticated using (reporter_id = (select auth.uid()) or (select public.is_moderator()));
create policy add_report on public.content_reports for insert to authenticated with check (reporter_id = (select auth.uid()));
grant select on public.moderation_events to authenticated;
create policy moderators_read_log on public.moderation_events for select to authenticated using ((select public.is_moderator()));

-- ───────────────────────── Photo storage ─────────────────────────
-- The bucket is private. A photo is readable by its owner, or by signed-in cooks once it appears on something public.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('media', 'media', false, 3145728, array['image/webp','image/jpeg','image/png']) on conflict (id) do nothing;
create function public.media_is_shared(path text) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from recipes r where r.visibility = 'public' and r.deleted_at is null and r.moderation_status = 'ok' and not r.archived
      and r.owner_id::text = split_part(path, '/', 1)
      and (r.image_path = path or path = any (r.gallery) or exists (select 1 from recipe_steps s where s.recipe_id = r.id and s.image_path = path)))
    or exists (select 1 from profiles p where p.is_public and p.avatar_path = path and p.id::text = split_part(path, '/', 1)) $$;
revoke execute on function public.media_is_shared(text) from public, anon;
grant execute on function public.media_is_shared(text) to authenticated;
create policy savour_media_read on storage.objects for select to authenticated
  using (bucket_id = 'media' and ((storage.foldername(name))[1] = (select auth.uid())::text or public.media_is_shared(name)));
create policy savour_media_add on storage.objects for insert to authenticated
  with check (bucket_id = 'media' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy savour_media_delete on storage.objects for delete to authenticated
  using (bucket_id = 'media' and (storage.foldername(name))[1] = (select auth.uid())::text);
