/**
 * Journal search engine, shared by the browser (instant search over titles,
 * tags and excerpts) and the server (full-text search over article bodies).
 *
 * Ranking: weighted fields (title > tags > topic > date > excerpt > body),
 * IDF so rare words count more, light stemming, prefix matching for
 * type-ahead, typo tolerance for words the archive does not contain, synonym
 * expansion for the site's vocabulary (AI, W.I., T&T…), "quoted phrases",
 * and a small recency tie-breaker.
 */

export type SearchDoc = {
  slug: string;
  title: string;
  excerpt: string;
  topic: string;
  tags?: string[];
  date: string;
  /** Plain text of the article body (server only). */
  body?: string;
};

type Field = "title" | "tags" | "topic" | "date" | "excerpt" | "body";
const FIELD_WEIGHT: Record<Field, number> = {
  title: 12,
  tags: 6,
  topic: 5,
  date: 4,
  excerpt: 3,
  body: 1,
};
const FIELDS = Object.keys(FIELD_WEIGHT) as Field[];

type IndexedField = { text: string; counts: Map<string, number> };
type IndexedDoc = { doc: SearchDoc; fields: Record<Field, IndexedField>; time: number };

export type SearchIndex = {
  docs: IndexedDoc[];
  /** token -> number of documents containing it */
  df: Map<string, number>;
  /** stem -> tokens sharing that stem */
  stems: Map<string, string[]>;
  newest: number;
  oldest: number;
};

export type SearchHit = {
  slug: string;
  score: number;
  /** Which fields matched, best first. */
  matchedIn: Field[];
  /** Body excerpt around the densest match (server only). */
  snippet?: string;
};

export type SearchResult = {
  hits: SearchHit[];
  /** Normalised tokens that matched, for highlighting. */
  terms: string[];
  /** Phrases that matched, for highlighting. */
  phrases: string[];
  /** True when no entry matched every word and the results match some of them. */
  partial: boolean;
  /** A corrected query when some words look misspelt. */
  suggestion?: string;
};

const MONTHS = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];

const STOP = new Set(
  "a an and are as at be by for from has have in into is it its of on or that the this to was were will with about how what why who".split(
    " ",
  ),
);

/** Groups of equivalent ways to say one thing; each entry is a phrase. */
const SYNONYMS: string[][] = [
  ["ai", "artificial intelligence"],
  ["ml", "machine learning"],
  ["llm", "llms", "large language model", "large language models"],
  ["genai", "generative ai", "generative artificial intelligence"],
  ["wi", "west indies", "west indian"],
  ["tt", "trinidad and tobago", "trinidad tobago", "trinbago"],
  ["caricom", "caribbean community"],
  ["covid", "covid19", "covid 19", "coronavirus", "pandemic"],
  ["climate change", "global warming"],
  ["govt", "government"],
  ["uni", "university", "universities"],
  ["edu", "education"],
  ["econ", "economy", "economics"],
  ["cyber security", "cybersecurity"],
  ["data centre", "data center", "data centres", "data centers"],
];

export function normalize(s: string): string {
  return s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\bt\s*&\s*t\b/g, "tt")
    .replace(/&/g, " and ")
    .replace(/(\w)['’](\w)/g, "$1$2")
    .replace(/\b([a-z])\.([a-z])\.?/g, "$1$2")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

export function tokenize(s: string): string[] {
  const n = normalize(s);
  return n ? n.split(" ") : [];
}

/** A light English stemmer: enough to join economy/economies, school/schooling. */
export function stem(w: string): string {
  if (w.length <= 3 || /\d/.test(w)) return w;
  let s = w;
  if (s.endsWith("ies") && s.length > 4) s = s.slice(0, -3) + "y";
  else if (s.endsWith("sses")) s = s.slice(0, -2);
  else if (s.endsWith("es") && /(x|ch|sh|ss|z)es$/.test(s)) s = s.slice(0, -2);
  else if (s.endsWith("s") && !s.endsWith("ss") && !s.endsWith("us") && !s.endsWith("is"))
    s = s.slice(0, -1);
  for (const suf of [
    "ingly",
    "ing",
    "edly",
    "ed",
    "ly",
    "ment",
    "ness",
    "ation",
    "ations",
    "ism",
    "ist",
    "ists",
    "al",
  ]) {
    if (s.endsWith(suf) && s.length - suf.length >= 4) {
      s = s.slice(0, -suf.length);
      break;
    }
  }
  if (s.endsWith("e") && s.length > 4) s = s.slice(0, -1);
  return s;
}

/** Damerau-Levenshtein distance, giving up early once it exceeds `max`. */
function distance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const prev2: number[] = new Array(b.length + 1).fill(0);
  let prev: number[] = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur: number[] = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        v = Math.min(v, prev2[j - 2] + 1);
      cur.push(v);
      rowMin = Math.min(rowMin, v);
    }
    if (rowMin > max) return max + 1;
    for (let j = 0; j <= b.length; j++) prev2[j] = prev[j];
    prev = cur;
  }
  return prev[b.length];
}

function indexField(text: string): IndexedField {
  const tokens = tokenize(text);
  const counts = new Map<string, number>();
  for (const t of tokens) counts.set(t, (counts.get(t) ?? 0) + 1);
  return { text: ` ${tokens.join(" ")} `, counts };
}

export function buildIndex(docs: SearchDoc[]): SearchIndex {
  const df = new Map<string, number>();
  const stems = new Map<string, string[]>();
  let newest = 0;
  let oldest = Infinity;
  const indexed = docs.map((doc) => {
    const d = new Date(doc.date);
    const time = Number.isNaN(d.getTime()) ? 0 : d.getTime();
    if (time) {
      newest = Math.max(newest, time);
      oldest = Math.min(oldest, time);
    }
    const dateText = time ? `${d.getUTCFullYear()} ${MONTHS[d.getUTCMonth()]}` : "";
    const fields: Record<Field, IndexedField> = {
      title: indexField(doc.title),
      tags: indexField((doc.tags ?? []).join(" , ")),
      topic: indexField(doc.topic),
      date: indexField(dateText),
      excerpt: indexField(doc.excerpt),
      body: indexField(doc.body ?? ""),
    };
    const seen = new Set<string>();
    for (const f of FIELDS) for (const t of fields[f].counts.keys()) seen.add(t);
    for (const t of seen) df.set(t, (df.get(t) ?? 0) + 1);
    return { doc, fields, time };
  });
  for (const t of df.keys()) {
    const s = stem(t);
    const list = stems.get(s);
    if (list) list.push(t);
    else stems.set(s, [t]);
  }
  return { docs: indexed, df, stems, newest, oldest: oldest === Infinity ? 0 : oldest };
}

/** One query word, expanded to archive tokens with a match quality 0..1. */
type Variants = Map<string, number>;

/** A query concept: any alternative may match. A single-word alternative uses variants; multi-word ones match as phrases. */
type Concept = { label: string; words: Variants[]; phrases: string[]; exactPhrase: boolean };

function expandWord(
  index: SearchIndex,
  word: string,
  allowPrefix: boolean,
): { variants: Variants; correction?: string } {
  const variants: Variants = new Map();
  const add = (t: string, q: number) => {
    if ((variants.get(t) ?? 0) < q) variants.set(t, q);
  };
  if (index.df.has(word)) add(word, 1);
  for (const t of index.stems.get(stem(word)) ?? []) add(t, 0.9);
  if (allowPrefix && word.length >= 2) {
    for (const t of index.df.keys())
      if (t.length > word.length && t.startsWith(word)) add(t, word.length >= 4 ? 0.75 : 0.6);
  }
  let correction: string | undefined;
  if (variants.size === 0 && word.length >= 4 && !/^\d+$/.test(word)) {
    // Typo tolerance only for words the archive does not contain at all.
    const max = word.length >= 9 ? 2 : 1;
    let best = { t: "", d: Infinity, df: 0 };
    for (const [t, n] of index.df) {
      if (Math.abs(t.length - word.length) > max) continue;
      const d = distance(word, t, max);
      if (d > max) continue;
      add(t, d === 1 ? 0.6 : 0.4);
      if (d < best.d || (d === best.d && n > best.df)) best = { t, d, df: n };
    }
    if (best.t) correction = best.t;
  }
  return { variants, correction };
}

function parseQuery(
  index: SearchIndex,
  raw: string,
): { concepts: Concept[]; corrections: Map<string, string> } {
  const concepts: Concept[] = [];
  const corrections = new Map<string, string>();
  const quoted: string[] = [];
  const rest = raw.replace(/["“”]([^"“”]+)["“”]?/g, (_, p: string) => {
    quoted.push(p);
    return " ";
  });
  for (const q of quoted) {
    const n = normalize(q);
    if (n) concepts.push({ label: n, words: [], phrases: [n], exactPhrase: true });
  }

  let words = tokenize(rest);
  const endsWithSpace = /\s$/.test(raw);
  // Join multi-word synonyms first ("artificial intelligence", "trinidad and tobago").
  const used = new Set<number>();
  for (const group of SYNONYMS) {
    for (const alt of group) {
      const parts = alt.split(" ");
      if (parts.length < 2) continue;
      for (let i = 0; i + parts.length <= words.length; i++) {
        if (parts.every((p, k) => words[i + k] === p && !used.has(i + k))) {
          parts.forEach((_, k) => used.add(i + k));
          concepts.push(synonymConcept(index, group, alt));
        }
      }
    }
  }
  words = words.filter((_, i) => !used.has(i));
  const meaningful = words.filter((w) => !STOP.has(w));
  const list = meaningful.length ? meaningful : words;
  list.forEach((w, i) => {
    const group = SYNONYMS.find((g) => g.includes(w));
    if (group) {
      concepts.push(synonymConcept(index, group, w));
      return;
    }
    const isLast = i === list.length - 1 && !endsWithSpace;
    const { variants, correction } = expandWord(index, w, isLast || w.length >= 4);
    if (correction) corrections.set(w, correction);
    concepts.push({ label: w, words: [variants], phrases: [], exactPhrase: false });
  });
  return { concepts, corrections };
}

function synonymConcept(index: SearchIndex, group: string[], label: string): Concept {
  const words: Variants[] = [];
  const phrases: string[] = [];
  for (const alt of group) {
    if (alt.includes(" ")) phrases.push(alt);
    else {
      const v: Variants = new Map();
      if (index.df.has(alt)) v.set(alt, 1);
      for (const t of index.stems.get(stem(alt)) ?? []) if (!v.has(t)) v.set(t, 0.9);
      if (v.size) words.push(v);
    }
  }
  return { label, words, phrases, exactPhrase: false };
}

function countPhrase(haystack: string, phrase: string): number {
  const needle = ` ${phrase} `;
  let n = 0;
  let i = haystack.indexOf(needle);
  while (i !== -1 && n < 50) {
    n++;
    i = haystack.indexOf(needle, i + needle.length - 1);
  }
  return n;
}

function scoreConcept(index: SearchIndex, d: IndexedDoc, c: Concept, matched: Set<Field>): number {
  let total = 0;
  const N = index.docs.length || 1;
  for (const f of FIELDS) {
    const field = d.fields[f];
    let best = 0;
    for (const variants of c.words) {
      for (const [t, q] of variants) {
        const tf = field.counts.get(t);
        if (!tf) continue;
        const idf = Math.log(1 + N / (index.df.get(t) ?? 1));
        best = Math.max(best, q * idf * (1 + Math.log(tf)));
      }
    }
    for (const p of c.phrases) {
      const tf = countPhrase(field.text, p);
      if (tf)
        best = Math.max(best, (c.exactPhrase ? 1.4 : 1) * Math.log(1 + N / 4) * (1 + Math.log(tf)));
    }
    if (best > 0) {
      matched.add(f);
      // Body evidence is capped so long articles do not outrank precise titles.
      total += FIELD_WEIGHT[f] * (f === "body" ? Math.min(best, 6) : best);
    }
  }
  return total;
}

export type SearchOptions = { limit?: number; snippets?: boolean };

export function search(index: SearchIndex, raw: string, opts: SearchOptions = {}): SearchResult {
  const { concepts, corrections } = parseQuery(index, raw);
  if (!concepts.length) return { hits: [], terms: [], phrases: [], partial: false };

  const run = (requireAll: boolean) => {
    const hits: (SearchHit & { coverage: number; doc: IndexedDoc })[] = [];
    for (const d of index.docs) {
      const matched = new Set<Field>();
      let score = 0;
      let covered = 0;
      let inTitle = 0;
      for (const c of concepts) {
        const fieldsHere = new Set<Field>();
        const s = scoreConcept(index, d, c, fieldsHere);
        if (s > 0) {
          covered++;
          score += s;
          if (fieldsHere.has("title")) inTitle++;
        }
        for (const f of fieldsHere) matched.add(f);
      }
      if (!covered || (requireAll && covered < concepts.length)) continue;
      // Reward entries that cover every word, and titles that hold the whole query.
      score *= covered / concepts.length;
      if (concepts.length > 1 && inTitle === concepts.length) score *= 1.6;
      if (nq.length > 3 && d.fields.title.text.includes(` ${nq}`)) score *= 1.5;
      // Gentle recency tie-breaker (up to +8%).
      const span = index.newest - index.oldest || 1;
      score *= 1 + 0.08 * ((d.time - index.oldest) / span);
      const order: Field[] = FIELDS.filter((f) => matched.has(f));
      hits.push({ slug: d.doc.slug, score, matchedIn: order, coverage: covered, doc: d });
    }
    return hits;
  };

  const nq = normalize(raw);
  let hits = run(true);
  let partial = false;
  if (!hits.length && concepts.length > 1) {
    hits = run(false);
    partial = hits.length > 0;
  }
  hits.sort((a, b) => b.coverage - a.coverage || b.score - a.score);

  const terms = new Set<string>();
  const phrases = new Set<string>();
  for (const c of concepts) {
    for (const v of c.words) for (const [t, q] of v) if (q >= 0.4) terms.add(t);
    for (const p of c.phrases) phrases.add(p);
  }

  const limited = hits.slice(0, opts.limit ?? hits.length);
  const out: SearchHit[] = limited.map((h) => ({
    slug: h.slug,
    score: Math.round(h.score * 100) / 100,
    matchedIn: h.matchedIn,
    snippet:
      opts.snippets && h.matchedIn.includes("body")
        ? makeSnippet(h.doc.doc.body ?? "", terms, phrases)
        : undefined,
  }));

  let suggestion: string | undefined;
  if (corrections.size) {
    let s = nq;
    for (const [from, to] of corrections) s = s.replace(new RegExp(`\\b${from}\\b`), to);
    if (s !== nq) suggestion = s;
  }

  return { hits: out, terms: [...terms], phrases: [...phrases], partial, suggestion };
}

/** Finds the ~220 character window of the body with the most matches. */
export function makeSnippet(
  body: string,
  terms: Set<string>,
  phrases: Set<string>,
  size = 220,
): string | undefined {
  if (!body) return undefined;
  const positions: number[] = [];
  const re = /[\p{L}\p{N}’']+/gu;
  let m: RegExpExecArray | null;
  while ((m = re.exec(body))) {
    const n = normalize(m[0]);
    if (terms.has(n) || n.split(" ").some((p) => terms.has(p))) positions.push(m.index);
  }
  if (!positions.length) {
    const lower = normalize(body);
    for (const p of phrases) {
      const i = lower.indexOf(p);
      if (i !== -1) positions.push(Math.round((i / Math.max(1, lower.length)) * body.length));
    }
  }
  if (!positions.length) return undefined;
  let bestStart = positions[0];
  let bestCount = 0;
  for (let i = 0, j = 0; i < positions.length; i++) {
    while (positions[j] < positions[i] - size * 0.6) j++;
    if (i - j + 1 > bestCount) {
      bestCount = i - j + 1;
      bestStart = positions[j];
    }
  }
  let start = Math.max(0, bestStart - 60);
  const sentence = body.lastIndexOf(". ", bestStart);
  if (sentence !== -1 && bestStart - sentence < 90) start = sentence + 2;
  else if (start > 0) start = body.indexOf(" ", start) + 1;
  let end = Math.min(body.length, start + size);
  if (end < body.length) end = body.lastIndexOf(" ", end);
  return `${start > 0 ? "… " : ""}${body.slice(start, end).trim()}${end < body.length ? " …" : ""}`;
}

/** Splits text into plain and highlighted parts for rendering. */
export function highlight(
  text: string,
  terms: string[],
  phrases: string[] = [],
): { text: string; hit: boolean }[] {
  if (!text || (!terms.length && !phrases.length)) return [{ text, hit: false }];
  const termSet = new Set(terms);
  const marks: [number, number][] = [];
  const words: { s: number; e: number; n: string }[] = [];
  const re = /[\p{L}\p{N}’']+/gu;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const n = normalize(m[0]);
    words.push({ s: m.index, e: m.index + m[0].length, n });
    if (termSet.has(n) || n.split(" ").some((p) => termSet.has(p)))
      marks.push([m.index, m.index + m[0].length]);
  }
  for (const p of phrases) {
    const parts = p.split(" ");
    for (let i = 0; i + parts.length <= words.length; i++) {
      if (parts.every((x, k) => words[i + k].n === x))
        marks.push([words[i].s, words[i + parts.length - 1].e]);
    }
  }
  if (!marks.length) return [{ text, hit: false }];
  marks.sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const mk of marks) {
    const last = merged[merged.length - 1];
    if (last && mk[0] <= last[1] + 1) last[1] = Math.max(last[1], mk[1]);
    else merged.push([...mk]);
  }
  const out: { text: string; hit: boolean }[] = [];
  let pos = 0;
  for (const [s, e] of merged) {
    if (s > pos) out.push({ text: text.slice(pos, s), hit: false });
    out.push({ text: text.slice(s, e), hit: true });
    pos = e;
  }
  if (pos < text.length) out.push({ text: text.slice(pos), hit: false });
  return out;
}

/** Strips HTML to readable text, decoding the common entities. */
export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<\/(p|h\d|li|blockquote|div)>|<br\s*\/?>/gi, "\u2029")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&rsquo;|&#8217;/g, "’")
    .replace(/&lsquo;|&#8216;/g, "‘")
    .replace(/&ldquo;|&#8220;/g, "“")
    .replace(/&rdquo;|&#8221;/g, "”")
    .replace(/&mdash;|&#8212;/g, "—")
    .replace(/&ndash;|&#8211;/g, "–")
    .replace(/&hellip;|&#8230;/g, "…")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCharCode(Number(n)))
    .replace(/([.!?…:;"”’)])\s*\u2029/g, "$1 ")
    .replace(/\s*\u2029[\s\u2029]*/g, ". ")
    .replace(/^\.\s*/, "")
    .replace(/\s+/g, " ")
    .replace(/\s+([.,;:!?])/g, "$1")
    .trim();
}
