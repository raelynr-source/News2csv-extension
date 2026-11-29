// DuckDuckGo News search and CSV helpers. No browser APIs here, so the
// functions can be tested with Node (see extension/test).

export const RESULT_COLUMNS = ["title", "url", "description", "date", "source"];

const SAFESEARCH = { on: "1", moderate: "-1", off: "-2" };
const PAGE_SIZE = 30;

export function safeFilename(query) {
  const name = query.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^_+|_+$/g, "");
  return name || "duckduckgo_news";
}

export function dateStamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

const NAMED_ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

export function cleanText(text) {
  if (text == null) return "";
  return String(text)
    .replace(/<[^>]*>/g, "")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity) => {
      if (entity[0] === "#") {
        const code = entity[1].toLowerCase() === "x"
          ? parseInt(entity.slice(2), 16)
          : parseInt(entity.slice(1), 10);
        return Number.isFinite(code) ? String.fromCodePoint(code) : match;
      }
      return NAMED_ENTITIES[entity.toLowerCase()] ?? match;
    })
    .split(/\s+/)
    .filter(Boolean)
    .join(" ");
}

export function formatDate(value) {
  if (typeof value === "number" && Number.isFinite(value)) {
    // Same format the Python version gets from ddgs, e.g. 2026-11-21T21:35:00+00:00
    return new Date(value * 1000).toISOString().replace(/\.\d{3}Z$/, "+00:00");
  }
  return value ? String(value) : "";
}

/** Map a raw news.js result onto the CSV columns. */
export function normalizeResult(item) {
  const title = cleanText(item.title);
  const url = (item.url || "").trim();
  if (!title || !url) return null;

  let source = cleanText(item.source);
  if (!source) {
    const match = url.match(/^https?:\/\/([^/]+)/);
    source = match ? match[1].replace(/^www\./, "") : "";
  }

  return {
    title,
    url,
    description: cleanText(item.excerpt ?? item.body),
    date: formatDate(item.date),
    source,
  };
}

export function normalizeResults(items, maxResults, seenUrls = new Set()) {
  const results = [];
  for (const item of items) {
    const result = normalizeResult(item);
    if (!result || seenUrls.has(result.url)) continue;
    seenUrls.add(result.url);
    results.push(result);
    if (results.length >= maxResults) break;
  }
  return results;
}

export function extractVqd(html) {
  const match = html.match(/vqd=["']?([\d-]+)["']?/);
  return match ? match[1] : null;
}

function httpError(status, step) {
  const hint = status === 403 || status === 429 || status === 418
    ? " DuckDuckGo is probably rate limiting you; wait a while and try again."
    : "";
  const error = new Error(`DuckDuckGo returned HTTP ${status} ${step}.${hint}`);
  error.status = status;
  return error;
}

/**
 * Search DuckDuckGo News. Makes the same two requests ddgs makes: one to get a
 * "vqd" token for the query, then one or more to the news.js JSON endpoint.
 */
export async function searchNews({
  query,
  maxResults = 25,
  timelimit = "m",
  region = "us-en",
  safesearch = "off",
  fetch: fetchFn = globalThis.fetch,
  signal,
}) {
  const tokenResponse = await fetchFn(
    `https://duckduckgo.com/?${new URLSearchParams({ q: query })}`,
    { signal },
  );
  if (!tokenResponse.ok) throw httpError(tokenResponse.status, "while starting the search");
  const vqd = extractVqd(await tokenResponse.text());
  if (!vqd) throw new Error("Could not read the search token from DuckDuckGo. Its page may have changed.");

  const results = [];
  const seenUrls = new Set();
  const maxPages = Math.ceil(maxResults / PAGE_SIZE) + 1;
  for (let page = 0; page < maxPages && results.length < maxResults; page++) {
    const params = new URLSearchParams({
      l: region,
      o: "json",
      noamp: "1",
      q: query,
      vqd,
      p: SAFESEARCH[safesearch] ?? SAFESEARCH.off,
    });
    if (timelimit) params.set("df", timelimit);
    if (page > 0) params.set("s", String(page * PAGE_SIZE));

    const response = await fetchFn(`https://duckduckgo.com/news.js?${params}`, { signal });
    if (!response.ok) throw httpError(response.status, "for the news results");
    const data = await response.json();
    const items = Array.isArray(data.results) ? data.results : [];
    results.push(...normalizeResults(items, maxResults - results.length, seenUrls));
    if (!items.length || !data.next) break;
  }

  if (!results.length) throw new Error("No DuckDuckGo News results were found.");
  return results;
}

function csvField(value) {
  const text = value == null ? "" : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(rows, columns = RESULT_COLUMNS) {
  const lines = [columns.map(csvField).join(",")];
  for (const row of rows) lines.push(columns.map((column) => csvField(row[column])).join(","));
  return lines.join("\n") + "\n";
}
