# Deployment, backup and restore

## Supabase

The project `savour` (`htplwadpfeahmiqntnxl`, London) already has all five migrations. For a new project, use `supabase link` and `supabase db push`, or run the files in order in the SQL editor.

**In the dashboard, before other people use it:**

1. Authentication > URL Configuration: set Site URL to your real address, and add it with `/**` to Redirect URLs. Keep `http://localhost:3000/**` for development.
2. Authentication > SMTP: add your own email provider. The built-in sender is for testing, with a very low hourly limit.
3. Authentication > Passwords: set the minimum length to 8 to match the app, and turn on leaked-password protection if your plan has it.

## Netlify

`netlify.toml` has the build settings. Add the two `VITE_` values from `.env.example` as environment variables. `_headers` and `_redirects` in `public/` are read by Netlify too.

## Cloudflare Pages

Connect the repository with build command `npm run build`, output folder `dist`, and the two `VITE_` values from `.env.example` as environment variables. Or upload `dist/` directly. `_headers` carries the content security policy and `_redirects` makes links work. If you host Supabase on a custom domain, add it to `connect-src` in `public/_headers`.

Check current free-tier limits with both providers. Supabase pauses free projects after a period without use, and they are restored from the dashboard. Offline features keep working meanwhile.

## Backup and restore

Free projects have no automatic backups, so schedule your own:

```
supabase db dump --linked -f schema.sql
supabase db dump --linked --data-only --use-copy -f data.sql
```

Keep the `media` bucket too (`supabase storage cp -r ss:///media ./media --experimental`). To restore: create a project, run `schema.sql`, then `data.sql` with `psql`, upload the media, update the two `VITE_` values and rebuild. Practise this once before you depend on it. Cooks can also export their own recipes from the Cookbook.
