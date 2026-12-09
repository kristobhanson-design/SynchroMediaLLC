// Saves the public site's currently published content (the copy the last
// Publish stored in Supabase — see fetchPublishedContent) to
// src/data/content-snapshot.json — the fallback src/lib/content.ts serves
// when Supabase can't be reached (see that file's comment).
//
// Runs automatically before every build (package.json "prebuild"), and by
// hand with `npm run snapshot`. It never fails the build: if Supabase is
// down, or this Node version can't load the TypeScript query file, it keeps
// the snapshot already committed and says so.
//
// Output has no timestamp on purpose, so the file only changes in git when
// the site's content actually changed.

import { writeFile, readFile } from "node:fs/promises";
import { existsSync } from "node:fs";

const root = new URL("../", import.meta.url);
const outFile = new URL("src/data/content-snapshot.json", root);

function loadEnv() {
  for (const name of [".env.local", ".env.production"]) {
    const file = new URL(name, root);
    if (existsSync(file)) process.loadEnvFile?.(file);
  }
}

async function main() {
  loadEnv();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error("NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY not set");

  const { createClient } = await import("@supabase/supabase-js");
  const { fetchPublishedContent } = await import("../src/lib/content-queries.ts");

  const client = createClient(url, key, { auth: { persistSession: false } });
  const content = await fetchPublishedContent(client);

  // Keys sorted so the file doesn't churn: Postgres jsonb (where the
  // published copy lives) doesn't preserve key order.
  const sortKeys = (_key, value) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)))
      : value;
  const json = `${JSON.stringify(content, sortKeys, 2)}\n`;
  const previous = existsSync(outFile) ? await readFile(outFile, "utf8") : null;
  if (json === previous) {
    console.log("snapshot-content: snapshot already up to date");
    return;
  }
  await writeFile(outFile, json);
  console.log(
    `snapshot-content: saved ${content.siteContent.length} text entries, ` +
      `${content.services.length} services, ${content.projects.length} projects`,
  );
}

main().catch((error) => {
  console.warn(`snapshot-content: kept the existing snapshot (${error.message ?? error})`);
});
