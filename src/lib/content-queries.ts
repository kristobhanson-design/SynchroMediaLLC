import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * The public-content queries, returning raw rows exactly as Supabase sends
 * them. Kept free of Next.js and "@/" imports (only a type import,
 * which Node strips) so scripts/snapshot-content.mjs can run this same file
 * with plain `node` — the live site and the fallback snapshot can't drift
 * apart because they come from one set of queries.
 *
 * Throws on any failure instead of returning empty data. That matters:
 * src/lib/content.ts caches results, and a cached "empty" result from a
 * paused Supabase project would blank the public site. A thrown error is
 * never cached.
 */

export interface RawSiteContentRow {
  key: string;
  value: string;
}

export interface RawServiceRow {
  slug: string;
  kind: "package" | "style";
  name: string;
  audience: string | null;
  blurb: string | null;
  bullets: string[];
}

export interface RawProjectImage {
  id: string;
  storage_path: string;
  alt_text: string | null;
  sort_order: number;
}

export interface RawProjectRow {
  slug: string;
  title: string;
  category: string;
  location: string | null;
  is_featured: boolean;
  cover_image_id: string | null;
  project_images: RawProjectImage[];
}

export interface RawContent {
  siteContent: RawSiteContentRow[];
  services: RawServiceRow[];
  projects: RawProjectRow[];
}

/**
 * A paused Supabase project doesn't refuse connections — its API accepts
 * the request and then hangs until the database times out. Without a limit
 * of our own, every page render would hang right along with it.
 */
const QUERY_TIMEOUT_MS = 8000;

export async function fetchRawContent(client: SupabaseClient): Promise<RawContent> {
  const signal = AbortSignal.timeout(QUERY_TIMEOUT_MS);

  const [siteContent, services, projects] = await Promise.all([
    client.from("site_content").select("key, value").order("key").abortSignal(signal),
    client
      .from("services")
      .select("slug, kind, name, audience, blurb, bullets")
      .eq("is_active", true)
      .order("kind")
      .order("sort_order")
      .abortSignal(signal),
    // The FK is named explicitly: projects and project_images have two
    // foreign keys between them (project_images.project_id -> projects, and
    // projects.cover_image_id -> project_images), so a plain
    // `project_images(...)` embed is ambiguous and PostgREST 500s.
    client
      .from("projects")
      .select(
        "slug, title, category, location, is_featured, cover_image_id, project_images!project_images_project_id_fkey(id, storage_path, alt_text, sort_order)",
      )
      .eq("status", "published")
      .order("sort_order")
      .abortSignal(signal),
  ]);

  for (const [table, result] of [
    ["site_content", siteContent],
    ["services", services],
    ["projects", projects],
  ] as const) {
    if (result.error) {
      throw new Error(`Supabase query on ${table} failed: ${result.error.message}`);
    }
  }

  return {
    siteContent: (siteContent.data ?? []) as RawSiteContentRow[],
    services: (services.data ?? []) as RawServiceRow[],
    projects: (projects.data ?? []) as unknown as RawProjectRow[],
  };
}

/**
 * What the public site shows: the copy of the content saved by the last
 * Publish (site_meta.published_content, written by
 * src/app/api/revalidate/route.ts). Reading the copy instead of the tables
 * is what keeps edits saved in the admin private until Publish.
 *
 * If nothing has been published since that column was added, falls back to
 * the tables themselves so the site still shows real content.
 */
export async function fetchPublishedContent(client: SupabaseClient): Promise<RawContent> {
  const { data, error } = await client
    .from("site_meta")
    .select("published_content")
    .eq("id", 1)
    .abortSignal(AbortSignal.timeout(QUERY_TIMEOUT_MS))
    .single();
  if (error) {
    throw new Error(`Supabase query on site_meta failed: ${error.message}`);
  }
  if (data?.published_content) {
    return data.published_content as RawContent;
  }
  return fetchRawContent(client);
}
