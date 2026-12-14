import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { Article } from "@/content/articles";

const DB = async () => (await import("@/integrations/supabase/client.server")).supabaseAdmin;
const publicDB = async () => (await import("./cms-public.server")).createPublicCmsClient();

type Row = {
  slug: string;
  title: string;
  excerpt: string;
  body_html?: string;
  cover_image: string;
  topic: string;
  tags: string[];
  publish_at: string;
  principles: unknown;
  seo_title?: string | null;
  seo_description?: string | null;
};

function toArticle(r: Row, withBody: boolean): Article {
  return {
    slug: r.slug,
    title: r.title,
    excerpt: r.excerpt,
    date: r.publish_at.slice(0, 10),
    topic: r.topic,
    image: r.cover_image,
    tags: r.tags,
    body: withBody && r.body_html ? [r.body_html.replace(/<[^>]+>/g, " ")] : [],
    html: withBody ? (r.body_html ?? "") : undefined,
    principles: (r.principles as Article["principles"]) ?? undefined,
    seoTitle: r.seo_title ?? undefined,
    seoDescription: r.seo_description ?? undefined,
  };
}

/** Is the CMS the source of truth yet (i.e. has anything been imported/created)? */
async function cmsActive() {
  try {
    const db = await publicDB();
    const { count } = await db.from("cms_articles").select("id", { count: "exact", head: true });
    return (count ?? 0) > 0;
  } catch {
    return false;
  }
}

export const getJournal = createServerFn({ method: "GET" }).handler(async () => {
  const { articles } = await import("@/content/articles");
  const fallback = articles.map((a) => ({ ...a, body: [] as string[] }));
  if (!(await cmsActive())) return fallback;
  const db = await publicDB();
  const { data, error } = await db
    .from("cms_articles")
    .select("slug, title, excerpt, cover_image, topic, tags, publish_at, principles")
    .in("status", ["published", "scheduled"])
    .lte("publish_at", new Date().toISOString())
    .order("publish_at", { ascending: false })
    .limit(2000);
  if (error) return fallback;
  return (data ?? []).map((r) => toArticle(r as Row, false));
});

/**
 * Full-text journal search. The index (titles, tags, excerpts and article
 * bodies) is built once per server instance and refreshed every few minutes,
 * so a query only costs the ranking pass, not a database scan.
 */
let searchCache: {
  at: number;
  index: Promise<import("./journal-search").SearchIndex>;
} | null = null;
const SEARCH_TTL = 5 * 60 * 1000;

async function loadSearchIndex() {
  const { buildIndex, htmlToText } = await import("./journal-search");
  const { articles } = await import("@/content/articles");
  const fallback = () =>
    buildIndex(
      articles.map((a) => ({
        slug: a.slug,
        title: a.title,
        excerpt: a.excerpt,
        topic: a.topic,
        tags: a.tags,
        date: a.date,
        body: a.html ? htmlToText(a.html) : htmlToText(a.body.join("\n\n")),
      })),
    );
  if (!(await cmsActive())) return fallback();
  const db = await publicDB();
  const { data, error } = await db
    .from("cms_articles")
    .select("slug, title, excerpt, topic, tags, publish_at, body_html")
    .in("status", ["published", "scheduled"])
    .lte("publish_at", new Date().toISOString())
    .order("publish_at", { ascending: false })
    .limit(2000);
  if (error) throw error;
  return buildIndex(
    (data ?? []).map((r) => ({
      slug: r.slug,
      title: r.title,
      excerpt: r.excerpt,
      topic: r.topic,
      tags: r.tags,
      date: r.publish_at.slice(0, 10),
      body: htmlToText(r.body_html ?? ""),
    })),
  );
}

export const searchJournal = createServerFn({ method: "GET" })
  .inputValidator(z.object({ q: z.string().trim().min(1).max(200) }))
  .handler(async ({ data }) => {
    const { search } = await import("./journal-search");
    if (!searchCache || Date.now() - searchCache.at > SEARCH_TTL) {
      const index = loadSearchIndex();
      searchCache = { at: Date.now(), index };
      index.catch(() => {
        searchCache = null;
      });
    }
    const index = await searchCache.index;
    const result = search(index, data.q, { snippets: true, limit: 300 });
    return { q: data.q, ...result };
  });

export const getJournalEntry = createServerFn({ method: "GET" })
  .inputValidator(z.object({ slug: z.string().max(200) }))
  .handler(async ({ data }) => {
    const { articles } = await import("@/content/articles");
    const staticOne = articles.find((a) => a.slug === data.slug) ?? null;
    if (!(await cmsActive())) return staticOne;
    const db = await publicDB();
    const { data: r, error } = await db
      .from("cms_articles")
      .select("*")
      .eq("slug", data.slug)
      .in("status", ["published", "scheduled"])
      .lte("publish_at", new Date().toISOString())
      .maybeSingle();
    if (error) return staticOne;
    return r ? toArticle(r as Row, true) : null;
  });

export const getPublicEntries = createServerFn({ method: "GET" })
  .inputValidator(z.object({ collection: z.string().max(40) }))
  .handler(async ({ data }) => {
    try {
      const db = await publicDB();
      const { data: rows } = await db
        .from("cms_entries")
        .select("id, title, subtitle, body, image_url, link_url, data, featured")
        .eq("collection", data.collection)
        .eq("published", true)
        .or(`publish_at.is.null,publish_at.lte.${new Date().toISOString()}`)
        .order("position");
      return rows ?? [];
    } catch {
      return [];
    }
  });

export const getPublicPages = createServerFn({ method: "GET" }).handler(async () => {
  try {
    const db = await publicDB();
    const { data } = await db.from("cms_pages").select("key, data, scheduled_data, scheduled_at");
    const out: Record<string, Record<string, string>> = {};
    const now = Date.now();
    for (const r of data ?? []) {
      let d = (r.data ?? {}) as Record<string, string>;
      // A scheduled update goes live the first time the site is read after its time.
      if (r.scheduled_at && r.scheduled_data && new Date(r.scheduled_at).getTime() <= now) {
        d = { ...d, ...(r.scheduled_data as Record<string, string>) };
        try {
          const admin = await DB();
          await admin
            .from("cms_pages")
            .update({ data: d, scheduled_data: null, scheduled_at: null, updated_at: new Date().toISOString() })
            .eq("key", r.key);
        } catch {
          // The scheduled values still go live for readers if persistence is unavailable.
        }
      }
      out[r.key] = d;
    }
    return out;
  } catch {
    return {} as Record<string, Record<string, string>>;
  }
});

export const trackView = createServerFn({ method: "POST" })
  .inputValidator(z.object({ path: z.string().max(300) }))
  .handler(async ({ data }) => {
    if (data.path.startsWith("/admin")) return { ok: true };
    try {
      const db = await DB();
      await db.from("cms_page_views").insert({ path: data.path });
    } catch {
      /* analytics must never break the page */
    }
    return { ok: true };
  });

export const subscribe = createServerFn({ method: "POST" })
  .inputValidator(z.object({ email: z.string().trim().email().max(200) }))
  .handler(async ({ data }) => {
    const db = await DB();
    await db.from("cms_subscribers").upsert({ email: data.email.toLowerCase() }, { onConflict: "email", ignoreDuplicates: true });
    return { ok: true };
  });
