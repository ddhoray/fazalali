import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowUpRight, Clock, Loader2, Search, X } from "lucide-react";
import type { Article } from "@/content/articles";
import {
  buildIndex,
  highlight,
  search,
  type SearchHit,
  type SearchResult,
} from "@/lib/journal-search";
import { searchJournal } from "@/lib/cms.functions";
import { formatArticleDate } from "@/lib/article-date";
import { Paginator } from "@/components/site/Paginator";
import { cn } from "@/lib/utils";

type Sort = "relevance" | "newest" | "oldest";
type ServerResult = SearchResult & { q: string };

const PER_PAGE = 12;
const RECENT_KEY = "journal-recent-searches";
const IDEAS = [
  "Artificial intelligence",
  "Education",
  "Caribbean",
  "Carnival",
  "Inequality",
  "Climate change",
  "Trinidad and Tobago",
  "Covid-19",
];

const topicKey = (t: string) => t.trim().toLowerCase();
const topicLabel = (t: string) => t.trim().replace(/^\p{L}/u, (c) => c.toUpperCase());

function readRecent(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string").slice(0, 5) : [];
  } catch {
    return [];
  }
}

function Marked({ text, terms, phrases }: { text: string; terms: string[]; phrases: string[] }) {
  return (
    <>
      {highlight(text, terms, phrases).map((p, i) =>
        p.hit ? (
          <mark
            key={i}
            className="rounded-[2px] bg-omeros/12 px-0.5 text-inherit [box-decoration-break:clone]"
          >
            {p.text}
          </mark>
        ) : (
          <span key={i}>{p.text}</span>
        ),
      )}
    </>
  );
}

/**
 * Search and topic filter for the Journal. Titles, tags and excerpts are
 * searched instantly in the browser; the server then refines the ranking
 * with the full article text and returns matching passages. While no query
 * or topic is active, `children` (the normal journal layout) is shown.
 */
export function JournalSearch({
  articles,
  initialQuery = "",
  initialTopic = "",
  children,
}: {
  articles: Article[];
  initialQuery?: string;
  initialTopic?: string;
  children: ReactNode;
}) {
  const [query, setQuery] = useState(initialQuery);
  const [topic, setTopic] = useState(initialTopic.toLowerCase());
  const [sort, setSort] = useState<Sort>("relevance");
  const [page, setPage] = useState(1);
  const [server, setServer] = useState<ServerResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [focused, setFocused] = useState(false);
  const [recent, setRecent] = useState<string[]>([]);
  const navigate = useNavigate();
  const inputRef = useRef<HTMLInputElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const resultsRef = useRef<HTMLDivElement>(null);
  const inputId = useId();
  const statusId = useId();

  const q = query.trim();
  const active = q.length > 0 || topic !== "";

  const bySlug = useMemo(() => new Map(articles.map((a) => [a.slug, a])), [articles]);
  const localIndex = useMemo(
    () =>
      buildIndex(
        articles.map((a) => ({
          slug: a.slug,
          title: a.title,
          excerpt: a.excerpt,
          topic: a.topic,
          tags: a.tags,
          date: a.date,
        })),
      ),
    [articles],
  );

  // Instant results from titles, tags and excerpts.
  const local = useMemo<SearchResult | null>(
    () => (q ? search(localIndex, q) : null),
    [localIndex, q],
  );

  // Full-text results from the server, debounced while typing.
  useEffect(() => {
    if (!q) {
      setLoading(false);
      return;
    }
    if (server?.q === q) return;
    let cancelled = false;
    setLoading(true);
    const t = window.setTimeout(() => {
      searchJournal({ data: { q } })
        .then((r) => {
          if (!cancelled) setServer(r);
        })
        .catch(() => {
          // The instant results stay on screen if full-text search is unavailable.
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, 220);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  const result: SearchResult | null = server && server.q === q ? server : local;
  const deep = server !== null && server.q === q;

  // Hits for the query (or every entry when only a topic is chosen), before the topic filter.
  const queryHits = useMemo<(SearchHit & { article: Article })[]>(() => {
    if (!q) return articles.map((a) => ({ slug: a.slug, score: 0, matchedIn: [], article: a }));
    return (result?.hits ?? []).flatMap((h) => {
      const article = bySlug.get(h.slug);
      return article ? [{ ...h, article }] : [];
    });
  }, [q, result, articles, bySlug]);

  const topics = useMemo(() => {
    const counts = new Map<string, { label: string; n: number }>();
    for (const h of queryHits) {
      const k = topicKey(h.article.topic);
      if (!k) continue;
      const cur = counts.get(k);
      if (cur) cur.n++;
      else counts.set(k, { label: topicLabel(h.article.topic), n: 1 });
    }
    return [...counts.entries()].sort((a, b) => b[1].n - a[1].n).map(([key, v]) => ({ key, ...v }));
  }, [queryHits]);

  const allTopics = useMemo(() => {
    const seen = new Map<string, string>();
    for (const a of articles)
      if (a.topic && !seen.has(topicKey(a.topic))) seen.set(topicKey(a.topic), topicLabel(a.topic));
    return seen;
  }, [articles]);

  const effectiveSort: Sort = q ? sort : sort === "relevance" ? "newest" : sort;
  const hits = useMemo(() => {
    const list = topic ? queryHits.filter((h) => topicKey(h.article.topic) === topic) : queryHits;
    if (effectiveSort === "relevance") return list;
    const dir = effectiveSort === "newest" ? -1 : 1;
    return [...list].sort((a, b) => dir * a.article.date.localeCompare(b.article.date));
  }, [queryHits, topic, effectiveSort]);

  const totalPages = Math.max(1, Math.ceil(hits.length / PER_PAGE));
  const shown = hits.slice((page - 1) * PER_PAGE, page * PER_PAGE);

  useEffect(() => setPage(1), [q, topic, sort]);
  useEffect(() => setRecent(readRecent()), []);

  // Keep the address shareable (?q=…&topic=…) without adding history entries per keystroke.
  // This goes through the router: a raw history.replaceState is seen as a navigation that scrolls to the top.
  useEffect(() => {
    const t = window.setTimeout(() => {
      const params = new URLSearchParams(window.location.search);
      if ((params.get("q") ?? "") === q && (params.get("topic") ?? "") === topic) return;
      void navigate({
        to: "/writing",
        search: { q: q || undefined, topic: topic || undefined },
        replace: true,
        resetScroll: false,
      });
    }, 400);
    return () => window.clearTimeout(t);
  }, [q, topic, navigate]);

  // "/" or ⌘K / Ctrl+K focuses the search field from anywhere on the page.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const typing = el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
      if ((e.key === "/" && !typing) || (e.key.toLowerCase() === "k" && (e.metaKey || e.ctrlKey))) {
        e.preventDefault();
        rootRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
        inputRef.current?.focus({ preventScroll: true });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const remember = useCallback(
    (term: string) => {
      const t = term.trim();
      if (t.length < 2) return;
      const next = [t, ...recent.filter((r) => r.toLowerCase() !== t.toLowerCase())].slice(0, 5);
      setRecent(next);
      try {
        localStorage.setItem(RECENT_KEY, JSON.stringify(next));
      } catch {
        // Private browsing: recent searches simply are not kept.
      }
    },
    [recent],
  );

  const runSearch = (term: string) => {
    setQuery(term);
    remember(term);
    inputRef.current?.focus();
  };

  const clearAll = () => {
    setQuery("");
    setTopic("");
    setSort("relevance");
    inputRef.current?.focus();
  };

  const goPage = (p: number) => {
    setPage(p);
    resultsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const terms = result?.terms ?? [];
  const phrases = result?.phrases ?? [];
  const topicName = topic ? (allTopics.get(topic) ?? topicLabel(topic)) : "";
  const showIdeas = focused && !q;

  let status: ReactNode;
  if (!active)
    status = (
      <>{articles.length} entries. Search titles, themes and the full text of every essay.</>
    );
  else if (!hits.length) status = null;
  else
    status = (
      <>
        <span className="text-foreground">{hits.length}</span>{" "}
        {hits.length === 1 ? "entry" : "entries"}
        {q && (
          <>
            {" "}
            for <span className="text-foreground">“{q}”</span>
          </>
        )}
        {topicName && (
          <>
            {" "}
            in <span className="text-foreground">{topicName}</span>
          </>
        )}
      </>
    );

  return (
    <>
      <section
        ref={rootRef}
        role="search"
        aria-label="Search the journal"
        className="scroll-mt-20 border-b hairline"
      >
        <div className="mx-auto max-w-[1800px] px-5 pb-8 pt-10 sm:px-8 md:pb-10 md:pt-14">
          <label htmlFor={inputId} className="eyebrow text-muted-foreground">
            Search the journal
          </label>
          <div
            className={cn(
              "mt-4 flex items-center gap-3 border-b pb-3 transition-colors md:gap-5",
              focused ? "border-foreground" : "hairline",
            )}
          >
            <Search className="size-5 shrink-0 text-muted-foreground md:size-6" aria-hidden />
            <input
              ref={inputRef}
              id={inputId}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onFocus={() => setFocused(true)}
              onBlur={() => window.setTimeout(() => setFocused(false), 150)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  if (query) setQuery("");
                  else inputRef.current?.blur();
                } else if (e.key === "Enter") {
                  e.preventDefault();
                  remember(query);
                  inputRef.current?.blur();
                  if (q) resultsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
                }
              }}
              placeholder="Try “AI and education”, “carnival”, “W.I.”"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="search"
              aria-describedby={statusId}
              aria-controls="journal-results"
              className="min-w-0 flex-1 bg-transparent font-display text-2xl tracking-tight outline-none placeholder:text-muted-foreground/50 md:text-4xl [&::-webkit-search-cancel-button]:appearance-none"
            />
            {loading && (
              <Loader2
                className="size-4 shrink-0 animate-spin text-muted-foreground"
                aria-label="Searching"
              />
            )}
            {query ? (
              <button
                type="button"
                onClick={() => {
                  setQuery("");
                  inputRef.current?.focus();
                }}
                className="inline-flex size-9 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground"
                aria-label="Clear search"
              >
                <X className="size-4" />
              </button>
            ) : (
              <kbd className="hidden shrink-0 border hairline px-2 py-0.5 font-sans text-[11px] text-muted-foreground md:inline-block">
                /
              </kbd>
            )}
          </div>

          {showIdeas && (
            <div className="mt-5 flex flex-wrap items-center gap-2 text-sm">
              {recent.length > 0 && (
                <>
                  <span className="mr-1 text-[11px] uppercase tracking-[0.2em] text-muted-foreground">
                    Recent
                  </span>
                  {recent.map((r) => (
                    <button
                      key={`r-${r}`}
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => runSearch(r)}
                      className="inline-flex items-center gap-1.5 border hairline px-3 py-1.5 transition-colors hover:border-foreground"
                    >
                      <Clock className="size-3 opacity-60" /> {r}
                    </button>
                  ))}
                  <span className="mx-2 h-4 w-px bg-border" />
                </>
              )}
              <span className="mr-1 text-[11px] uppercase tracking-[0.2em] text-muted-foreground">
                Try
              </span>
              {IDEAS.map((idea) => (
                <button
                  key={idea}
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => runSearch(idea)}
                  className="border hairline px-3 py-1.5 transition-colors hover:border-foreground"
                >
                  {idea}
                </button>
              ))}
            </div>
          )}

          <div className="mt-6 flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div
              className="-mx-5 flex gap-2 overflow-x-auto px-5 pb-1 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:px-0"
              role="group"
              aria-label="Filter by theme"
            >
              <button
                type="button"
                aria-pressed={!topic}
                onClick={() => setTopic("")}
                className={cn(
                  "shrink-0 border px-3 py-1.5 text-[11px] uppercase tracking-[0.18em] transition-colors",
                  !topic
                    ? "border-foreground bg-foreground text-background"
                    : "hairline hover:border-foreground",
                )}
              >
                All <span className="opacity-60">{queryHits.length}</span>
              </button>
              {topics.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  aria-pressed={topic === t.key}
                  onClick={() => setTopic(topic === t.key ? "" : t.key)}
                  className={cn(
                    "shrink-0 border px-3 py-1.5 text-[11px] uppercase tracking-[0.18em] transition-colors",
                    topic === t.key
                      ? "border-foreground bg-foreground text-background"
                      : "hairline hover:border-foreground",
                  )}
                >
                  {t.label} <span className="opacity-60">{t.n}</span>
                </button>
              ))}
              {topic && !topics.some((t) => t.key === topic) && (
                <button
                  type="button"
                  aria-pressed
                  onClick={() => setTopic("")}
                  className="shrink-0 border border-foreground bg-foreground px-3 py-1.5 text-[11px] uppercase tracking-[0.18em] text-background"
                >
                  {topicName} <span className="opacity-60">0</span>
                </button>
              )}
            </div>
            {active && (
              <div
                className="flex shrink-0 items-center gap-1 text-[11px] uppercase tracking-[0.18em]"
                role="group"
                aria-label="Sort results"
              >
                <span className="mr-2 text-muted-foreground">Sort</span>
                {(["relevance", "newest", "oldest"] as Sort[]).map((s) => {
                  const disabled = s === "relevance" && !q;
                  const on = effectiveSort === s;
                  return (
                    <button
                      key={s}
                      type="button"
                      disabled={disabled}
                      aria-pressed={on}
                      onClick={() => setSort(s)}
                      className={cn(
                        "px-2 py-1.5 transition-colors disabled:opacity-30",
                        on
                          ? "text-foreground underline underline-offset-[6px]"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {s}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <p id={statusId} aria-live="polite" className="mt-6 text-sm text-muted-foreground">
            {status}
            {active && q && hits.length > 0 && !deep && loading && (
              <span className="ml-2 opacity-70">· searching full text…</span>
            )}
            {result?.partial && hits.length > 0 && (
              <span className="mt-1 block">
                No entry contains every word, so these match some of them.
              </span>
            )}
            {result?.suggestion && result.suggestion !== q.toLowerCase() && (
              <span className="mt-1 block">
                Did you mean{" "}
                <button
                  type="button"
                  onClick={() => runSearch(result.suggestion!)}
                  className="text-foreground underline decoration-foreground/30 underline-offset-4 hover:decoration-foreground"
                >
                  {result.suggestion}
                </button>
                ?
              </span>
            )}
          </p>
        </div>
      </section>

      {!active ? (
        children
      ) : (
        <section
          id="journal-results"
          ref={resultsRef}
          className="mx-auto max-w-[1800px] scroll-mt-24 px-5 pb-10 sm:px-8 md:pb-14"
        >
          {hits.length === 0 ? (
            loading && !deep ? (
              <p className="py-16 text-center text-muted-foreground">Searching every entry…</p>
            ) : (
              <div className="mx-auto max-w-xl py-16 text-center">
                <p className="font-display text-3xl leading-tight md:text-4xl">
                  Nothing in the journal matches {q ? <>“{q}”</> : "this filter"}
                  {topicName ? <> in {topicName}</> : null}.
                </p>
                <p className="mt-4 text-muted-foreground">
                  Try fewer or broader words, check the spelling, or search a theme.
                </p>
                <div className="mt-8 flex flex-wrap justify-center gap-2 text-sm">
                  {topic && (
                    <button
                      type="button"
                      onClick={() => setTopic("")}
                      className="border border-foreground px-3 py-1.5"
                    >
                      Search all themes
                    </button>
                  )}
                  {IDEAS.slice(0, 5).map((idea) => (
                    <button
                      key={idea}
                      type="button"
                      onClick={() => runSearch(idea)}
                      className="border hairline px-3 py-1.5 transition-colors hover:border-foreground"
                    >
                      {idea}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={clearAll}
                  className="mt-10 text-[11px] uppercase tracking-[0.2em] text-muted-foreground underline underline-offset-4 hover:text-foreground"
                >
                  Clear search
                </button>
              </div>
            )
          ) : (
            <>
              <ol
                className={cn(
                  "divide-y hairline border-b transition-opacity",
                  loading && !deep && "opacity-90",
                )}
              >
                {shown.map((h) => {
                  const a = h.article;
                  const showSnippet = !!h.snippet && !h.matchedIn.includes("excerpt");
                  return (
                    <li key={a.slug}>
                      <Link
                        to="/writing/$slug"
                        params={{ slug: a.slug }}
                        onClick={() => q && remember(q)}
                        className="group grid grid-cols-[6rem_1fr] gap-5 py-7 sm:grid-cols-[10rem_1fr] md:grid-cols-[14rem_1fr_auto] md:gap-10 md:py-9"
                      >
                        <div className="relative aspect-square overflow-hidden bg-foreground/5 sm:aspect-[4/3]">
                          {a.image && (
                            <img
                              src={a.image}
                              alt=""
                              loading="lazy"
                              referrerPolicy="no-referrer"
                              className="size-full object-cover transition-transform duration-[1200ms] ease-out group-hover:scale-[1.05]"
                            />
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] uppercase tracking-[0.22em] text-muted-foreground">
                            <span>{topicLabel(a.topic)}</span>
                            <span className="size-1 bg-muted-foreground/60" />
                            <span>{formatArticleDate(a.date)}</span>
                            {showSnippet && (
                              <>
                                <span className="size-1 bg-muted-foreground/60" />
                                <span className="text-omeros">Found in the text</span>
                              </>
                            )}
                          </div>
                          <h3 className="mt-3 font-display text-2xl leading-tight text-balance md:text-3xl">
                            <Marked text={a.title} terms={terms} phrases={phrases} />
                          </h3>
                          <p className="mt-3 line-clamp-3 max-w-3xl text-sm leading-relaxed text-muted-foreground md:text-base">
                            {showSnippet ? (
                              <Marked text={h.snippet!} terms={terms} phrases={phrases} />
                            ) : (
                              <Marked text={a.excerpt} terms={terms} phrases={phrases} />
                            )}
                          </p>
                          {(a.tags?.length ?? 0) > 0 && q && (
                            <p className="mt-3 hidden text-xs text-muted-foreground/80 sm:block">
                              {[...new Set(a.tags!.map((t) => t.toLowerCase()))]
                                .slice(0, 5)
                                .map((t, i) => (
                                  <span key={t}>
                                    {i > 0 && " · "}
                                    <Marked text={t} terms={terms} phrases={phrases} />
                                  </span>
                                ))}
                            </p>
                          )}
                        </div>
                        <ArrowUpRight className="hidden size-5 self-center text-muted-foreground transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-foreground md:block" />
                      </Link>
                    </li>
                  );
                })}
              </ol>
              <Paginator page={page} total={totalPages} onChange={goPage} className="mt-16" />
            </>
          )}
        </section>
      )}
    </>
  );
}
