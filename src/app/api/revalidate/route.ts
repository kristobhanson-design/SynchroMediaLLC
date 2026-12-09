import { revalidateTag } from "next/cache";
import { withAdmin } from "@/lib/admin-auth";
import { SITE_CONTENT_TAG } from "@/lib/content";
import { fetchRawContent } from "@/lib/content-queries";

/**
 * The admin's Publish button (Dashboard.tsx's handlePublish).
 *
 * Publishing copies the current content tables (site_content, active
 * services, published projects with their images) into
 * site_meta.published_content. The public site reads only that copy
 * (src/lib/content.ts), so edits saved in the admin stay private until this
 * runs, and every server process picks the new copy up within about a
 * minute — SiteGround may run several processes, and an in-memory signal
 * would reach only the one handling this request (found testing on
 * 2026-12-09).
 *
 * The copy is read and written with the admin's own session (withAdmin), so
 * it goes through the normal is_admin()-gated RLS policies. The queries
 * apply the same published/active filters the public site always used, so
 * drafts and inactive services never end up in the copy.
 *
 * revalidateTag then makes the process that handled this request show the
 * new content immediately. `{ expire: 0 }` because someone who just clicked
 * Publish wants the change now, not after serving stale content once more.
 */
export async function POST(req: Request) {
  return withAdmin(req, async (supabase) => {
    let content;
    try {
      content = await fetchRawContent(supabase);
    } catch (error) {
      console.error("Publish: reading content failed", error);
      return Response.json({ ok: false, error: "Couldn't read the site content. Please try again." }, { status: 502 });
    }

    const { error } = await supabase
      .from("site_meta")
      .update({ published_content: content, last_published_at: new Date().toISOString() })
      .eq("id", 1);
    if (error) {
      console.error("Publish: saving the published copy failed", error);
      return Response.json({ ok: false, error: "Couldn't save the published content. Please try again." }, { status: 502 });
    }

    revalidateTag(SITE_CONTENT_TAG, { expire: 0 });
    return Response.json({ ok: true });
  });
}
