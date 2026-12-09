-- The content the public site shows, as of the last Publish.
--
-- On SiteGround's Node.js hosting the site can't rely on Next.js's own
-- "content changed" signal: that signal lives in one server process's
-- memory, and SiteGround may run several processes or restart them, so a
-- Publish would reach only some of them (found testing on 2026-12-09).
-- Instead, Publish (src/app/api/revalidate/route.ts) copies the current
-- site_content, active services and published projects into this column,
-- and every server process re-reads it about once a minute
-- (src/lib/content.ts). Edits saved in the admin stay private until the
-- next Publish, as before.
--
-- Readable by anyone through the existing site_meta_public_read policy:
-- it only ever holds what the public site already shows. Only admins can
-- write it, through the existing site_meta_admin_write policy.

alter table public.site_meta
  add column published_content jsonb;
