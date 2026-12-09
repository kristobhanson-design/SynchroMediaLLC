import { cache } from "react";
import { unstable_cache } from "next/cache";
import { supabaseServer } from "@/lib/supabase/server";
import { variantUrl } from "@/lib/images";
import { fetchPublishedContent, type RawContent } from "@/lib/content-queries";
import snapshot from "@/data/content-snapshot.json";

/**
 * Server-side content for the public site — called from Server Components
 * (page.tsx, layout.tsx). Reads through the anon-role client
 * (src/lib/supabase/server.ts).
 *
 * What it reads: the copy of the content saved by the last Publish
 * (site_meta.published_content — see fetchPublishedContent), not the live
 * tables, so edits saved in the admin stay private until Publish.
 *
 * Caching: that copy is cached for CONTENT_REFRESH_SECONDS, and Next.js
 * applies the same time to the whole page. So every server process picks up
 * a new Publish within about a minute on its own. This replaced "cache
 * forever until Publish invalidates the tag": that invalidation only reaches
 * the one server process that handled the Publish request, and SiteGround
 * may run several (found testing on 2026-12-09). Publish still invalidates
 * SITE_CONTENT_TAG, which makes the process that handled it update at once.
 *
 * When Supabase can't be reached (it pauses free-tier projects after a
 * stretch of inactivity — this happened on 2026-09-11 and 2026-10-14):
 *   1. The failed fetch throws inside the cache, so the failure itself is
 *      never cached. Before this, a failure was cached as empty content and
 *      the public site stayed blank until the next Publish.
 *   2. The page falls back to src/data/content-snapshot.json, the last
 *      published content successfully read from Supabase (refreshed by
 *      scripts/snapshot-content.mjs before every build). Visitors see real
 *      copy, services and portfolio instead of empty sections.
 *   3. The next refresh after Supabase comes back switches the site to live
 *      content again — no Publish or redeploy needed.
 */
export const SITE_CONTENT_TAG = "site-content";

/** How often each server process re-reads the published content. */
const CONTENT_REFRESH_SECONDS = 60;

const getLiveContent = unstable_cache(() => fetchPublishedContent(supabaseServer), ["site-content-published"], {
  tags: [SITE_CONTENT_TAG],
  revalidate: CONTENT_REFRESH_SECONDS,
});

const getSnapshotContent = unstable_cache(
  async (): Promise<RawContent> => snapshot as RawContent,
  ["site-content-snapshot"],
  { tags: [SITE_CONTENT_TAG], revalidate: CONTENT_REFRESH_SECONDS },
);

// React's cache() so the layout (generateMetadata) and the page share one
// lookup per render instead of each trying Supabase separately.
const getRawContent = cache(async (): Promise<RawContent> => {
  try {
    return await getLiveContent();
  } catch (error) {
    console.error("Supabase unreachable; serving the fallback content snapshot", error);
    return getSnapshotContent();
  }
});

export type SiteContent = Record<string, string>;

export async function getSiteContent(): Promise<SiteContent> {
  const { siteContent } = await getRawContent();
  return Object.fromEntries(siteContent.map((row) => [row.key, row.value]));
}

export interface ServiceItem {
  slug: string;
  name: string;
  audience: string | null;
  blurb: string | null;
  bullets: string[];
}

export interface Services {
  packages: ServiceItem[];
  styles: ServiceItem[];
}

export async function getServices(): Promise<Services> {
  const { services } = await getRawContent();
  const toItem = ({ slug, name, audience, blurb, bullets }: ServiceItem): ServiceItem => ({
    slug,
    name,
    audience,
    blurb,
    bullets,
  });
  return {
    packages: services.filter((r) => r.kind === "package").map(toItem),
    styles: services.filter((r) => r.kind === "style").map(toItem),
  };
}

export interface ProjectImage {
  url: string;
  alt: string;
}

export interface ProjectSummary {
  slug: string;
  title: string;
  category: "dealership" | "personal" | "event";
  location: string | null;
  isFeatured: boolean;
  coverUrl: string;
  images: ProjectImage[];
}

// New admin uploads store an extension-less base ("uploads/<project_id>/<uuid>",
// with variants alongside as "-<width>.webp"). The 9 projects seeded from the
// original hardcoded build predate that convention and store the real,
// complete path instead — see the seed migration's own comment on this. Both
// live in the same column, so this is how the two are told apart at read time.
function resolveImageUrl(storagePath: string, width: number): string {
  if (/\.(jpe?g|png|webp)$/i.test(storagePath)) {
    return `/${storagePath.replace(/^\/+/, "")}`;
  }
  return variantUrl(storagePath, width);
}

export async function getProjects(): Promise<ProjectSummary[]> {
  const { projects } = await getRawContent();

  return projects.map((row) => {
    const rawImages = row.project_images.slice().sort((a, b) => a.sort_order - b.sort_order);

    const images = rawImages.map((img) => ({
      url: resolveImageUrl(img.storage_path, 1440),
      alt: img.alt_text || row.title,
    }));

    const coverIndex = rawImages.findIndex((img) => img.id === row.cover_image_id);
    const coverUrl = images[coverIndex === -1 ? 0 : coverIndex]?.url ?? "";

    return {
      slug: row.slug,
      title: row.title,
      category: row.category as ProjectSummary["category"],
      location: row.location,
      isFeatured: row.is_featured,
      coverUrl,
      images,
    };
  });
}
