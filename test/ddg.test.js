import assert from "node:assert/strict";
import test from "node:test";

import { cleanText, dateStamp, extractVqd, normalizeResults, safeFilename, searchNews, toCsv } from "../ddg.js";

const RAW = [
  {
    date: 1795924920,
    title: "Rokita lawsuit dismissed",
    excerpt: "A judge said the <b>lawsuit</b>\nlacked evidence &amp; patients&#x27; data.",
    url: "https://www.yahoo.com/news/a.html",
    source: "Yahoo",
  },
  { title: "Duplicate", excerpt: "", url: "https://www.yahoo.com/news/a.html" },
  { title: "", url: "https://example.com/no-title" },
  { title: "No source", url: "https://www.example.com/b" },
];

function fakeFetch(pages) {
  const calls = [];
  const fetch = async (url) => {
    calls.push(url);
    if (!url.includes("news.js")) {
      return { ok: true, status: 200, text: async () => '<script>vqd="4-123-456"</script>' };
    }
    const page = pages.shift() ?? { results: [] };
    return { ok: true, status: 200, json: async () => page };
  };
  return { fetch, calls };
}

test("safeFilename", () => {
  assert.equal(safeFilename("'Data breach' AND 'Federal'"), "Data_breach_AND_Federal");
  assert.equal(safeFilename("!!!"), "duckduckgo_news");
});

test("dateStamp uses local YYYY-MM-DD", () => {
  assert.equal(dateStamp(new Date(2026, 0, 5)), "2026-01-05");
  assert.equal(dateStamp(new Date(2026, 10, 29, 23, 59)), "2026-11-29");
});

test("cleanText strips tags, decodes entities, collapses whitespace", () => {
  assert.equal(cleanText("a <b>b</b>\n &amp; &#39;c&#x27; &quot;d&quot;"), "a b & 'c' \"d\"");
});

test("extractVqd", () => {
  assert.equal(extractVqd('foo vqd="4-1234-5678" bar'), "4-1234-5678");
  assert.equal(extractVqd("vqd=4-99&x"), "4-99");
  assert.equal(extractVqd("nothing"), null);
});

test("normalizeResults dedupes, skips blanks, fills source", () => {
  const results = normalizeResults(RAW, 10);
  assert.deepEqual(results, [
    {
      title: "Rokita lawsuit dismissed",
      url: "https://www.yahoo.com/news/a.html",
      description: "A judge said the lawsuit lacked evidence & patients' data.",
      date: "2026-11-29T04:02:00+00:00",
      source: "Yahoo",
    },
    { title: "No source", url: "https://www.example.com/b", description: "", date: "", source: "example.com" },
  ]);
  assert.equal(normalizeResults(RAW, 1).length, 1);
});

test("searchNews sends the expected params", async () => {
  const { fetch, calls } = fakeFetch([{ results: RAW, next: null }]);
  const results = await searchNews({ query: "data breach", maxResults: 5, timelimit: "m", safesearch: "off", fetch });
  assert.equal(results.length, 2);
  const params = new URL(calls[1]).searchParams;
  assert.equal(params.get("q"), "data breach");
  assert.equal(params.get("vqd"), "4-123-456");
  assert.equal(params.get("df"), "m");
  assert.equal(params.get("p"), "-2");
  assert.equal(params.get("l"), "us-en");
});

test("searchNews pages until it has enough results", async () => {
  const page = (start) => ({
    results: Array.from({ length: 30 }, (_, i) => ({ title: `t${start + i}`, url: `https://x.com/${start + i}` })),
    next: "news.js?s=more",
  });
  const { fetch, calls } = fakeFetch([page(0), page(30)]);
  const results = await searchNews({ query: "q", maxResults: 45, fetch });
  assert.equal(results.length, 45);
  assert.equal(new URL(calls[2]).searchParams.get("s"), "30");
});

test("searchNews reports rate limiting and empty results", async () => {
  const limited = async () => ({ ok: false, status: 403 });
  await assert.rejects(searchNews({ query: "q", fetch: limited }), /rate limiting/);
  const { fetch } = fakeFetch([{ results: [] }]);
  await assert.rejects(searchNews({ query: "q", fetch }), /No DuckDuckGo News results/);
});

test("toCsv quotes when needed", () => {
  const csv = toCsv([{ title: 'Say "hi", ok', url: "u", description: "line\nbreak", date: "", source: "s" }]);
  assert.equal(csv, 'title,url,description,date,source\n"Say ""hi"", ok",u,"line\nbreak",,s\n');
});
