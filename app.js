import { RESULT_COLUMNS, monthStamp, safeFilename, searchNews, toCsv } from "./ddg.js";

const SETTINGS_KEY = "settings";
const CACHE_PREFIX = "cache:";
// Bump this to stop reusing results saved by an older version.
const CACHE_VERSION = "ddg-news-ext-v1";

const form = document.getElementById("form");
const runButton = document.getElementById("run");
const stopButton = document.getElementById("stop");
const clearCacheButton = document.getElementById("clearCache");
const log = document.getElementById("log");

let controller = null;

// ---------- settings ----------

function readForm() {
  const data = new FormData(form);
  const number = (name) => Math.max(0, Number(data.get(name)) || 0);
  return {
    queries: String(data.get("queries") || ""),
    maxResults: Math.max(1, Math.round(number("maxResults"))),
    timelimit: String(data.get("timelimit")),
    region: String(data.get("region") || "us-en").trim(),
    safesearch: String(data.get("safesearch")),
    sleepSeconds: number("sleepSeconds"),
    sleepJitterSeconds: number("sleepJitterSeconds"),
    retries: Math.round(number("retries")),
    retryWaitSeconds: number("retryWaitSeconds"),
    cacheTtlHours: number("cacheTtlHours"),
    continueOnError: data.has("continueOnError"),
    shuffle: data.has("shuffle"),
    refresh: data.has("refresh"),
  };
}

function fillForm(settings) {
  for (const [name, value] of Object.entries(settings)) {
    const field = form.elements.namedItem(name);
    if (!field) continue;
    if (field.type === "checkbox") field.checked = Boolean(value);
    else field.value = value;
  }
}

async function saveSettings() {
  await chrome.storage.local.set({ [SETTINGS_KEY]: readForm() });
}

// ---------- cache ----------

function cacheKey(settings, query) {
  const { maxResults, timelimit, region, safesearch } = settings;
  return CACHE_PREFIX + JSON.stringify([CACHE_VERSION, query, maxResults, timelimit, region, safesearch]);
}

async function readCache(key, ttlHours) {
  const { [key]: entry } = await chrome.storage.local.get(key);
  if (!entry) return null;
  if (Date.now() - entry.fetchedAt > ttlHours * 3600 * 1000) return null;
  return entry.results;
}

async function writeCache(key, results) {
  await chrome.storage.local.set({ [key]: { fetchedAt: Date.now(), results } });
}

async function pruneCache(ttlHours) {
  const everything = await chrome.storage.local.get(null);
  const cutoff = Date.now() - Math.max(ttlHours, 24) * 3600 * 1000;
  const stale = Object.keys(everything).filter(
    (key) => key.startsWith(CACHE_PREFIX) && !(everything[key]?.fetchedAt > cutoff),
  );
  if (stale.length) await chrome.storage.local.remove(stale);
}

async function clearCache() {
  const everything = await chrome.storage.local.get(null);
  const keys = Object.keys(everything).filter((key) => key.startsWith(CACHE_PREFIX));
  await chrome.storage.local.remove(keys);
  addLog(`Forgot ${keys.length} saved result${keys.length === 1 ? "" : "s"}.`);
}

// ---------- helpers ----------

function addLog(message, kind = "") {
  const item = document.createElement("li");
  item.textContent = message;
  if (kind) item.className = kind;
  log.append(item);
  item.scrollIntoView({ block: "nearest" });
  return item;
}

function sleep(seconds, signal) {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const timer = setTimeout(resolve, seconds * 1000);
    signal.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(signal.reason);
    }, { once: true });
  });
}

async function wait(seconds, signal, label) {
  if (seconds <= 0) return;
  const item = addLog("");
  const end = Date.now() + seconds * 1000;
  const tick = () => {
    item.textContent = `${label} ${Math.max(0, Math.ceil((end - Date.now()) / 1000))}s…`;
  };
  tick();
  const interval = setInterval(tick, 1000);
  try {
    await sleep(seconds, signal);
  } finally {
    clearInterval(interval);
    item.remove();
  }
}

async function searchWithRetries(settings, query, signal) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await searchNews({
        query,
        maxResults: settings.maxResults,
        timelimit: settings.timelimit,
        region: settings.region,
        safesearch: settings.safesearch,
        signal,
      });
    } catch (error) {
      if (signal.aborted || attempt > settings.retries) throw error;
      let seconds = settings.retryWaitSeconds * 2 ** (attempt - 1);
      seconds += Math.random() * Math.min(10, settings.retryWaitSeconds);
      addLog(`Search failed: ${error.message}`, "error");
      await wait(seconds, signal, `Retry ${attempt} of ${settings.retries} in`);
    }
  }
}

async function downloadCsv(filename, rows, columns) {
  const url = "data:text/csv;charset=utf-8," + encodeURIComponent(toCsv(rows, columns));
  await chrome.downloads.download({
    url,
    filename: `News2csv/${filename}`,
    conflictAction: "uniquify",
    saveAs: false,
  });
}

function shuffled(list) {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

// ---------- run ----------

async function run(settings, signal) {
  let queries = settings.queries.split("\n").map((line) => line.trim()).filter(Boolean);
  if (!queries.length) {
    addLog("Add at least one search first.", "error");
    return;
  }
  if (settings.shuffle) queries = shuffled(queries);

  await pruneCache(settings.cacheTtlHours);
  const filename = `${monthStamp()}_news2csv.csv`;
  const rows = [];
  let searched = 0;
  let skipped = 0;

  try {
    for (const [index, query] of queries.entries()) {
      const key = cacheKey(settings, query);
      let results = settings.refresh ? null : await readCache(key, settings.cacheTtlHours);
      let madeRequest = false;

      if (results) {
        addLog(`Using saved results for: ${query}`);
      } else {
        addLog(`Searching: ${query}`);
        try {
          results = await searchWithRetries(settings, query, signal);
          madeRequest = true;
          await writeCache(key, results);
        } catch (error) {
          if (signal.aborted) throw error;
          if (!settings.continueOnError) {
            addLog(`Stopped: ${query} failed after retries. ${error.message}`, "error");
            return;
          }
          addLog(`Skipped ${query} after retries: ${error.message}`, "error");
          skipped++;
          continue;
        }
      }

      rows.push(...results.map((row) => ({ term: query, ...row })));
      searched++;
      addLog(`Found ${results.length} results for: ${query}`, "ok");

      if (madeRequest && index < queries.length - 1) {
        const seconds = settings.sleepSeconds + Math.random() * settings.sleepJitterSeconds;
        await wait(seconds, signal, "Next search in");
      }
    }
  } finally {
    // Save whatever was found, even if the run was stopped partway.
    if (rows.length) {
      await downloadCsv(filename, rows, ["term", ...RESULT_COLUMNS]);
      const searches = `${searched} search${searched === 1 ? "" : "es"}`;
      addLog(`Saved ${rows.length} results from ${searches} to ${filename}`, "ok");
    }
  }
  addLog(`Done.${skipped ? ` ${skipped} skipped.` : ""}`, "ok");
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (controller) return;
  const settings = readForm();
  await saveSettings();

  controller = new AbortController();
  runButton.disabled = true;
  stopButton.hidden = false;
  log.replaceChildren();
  try {
    await run(settings, controller.signal);
  } catch (error) {
    if (controller.signal.aborted) addLog("Stopped.", "error");
    else addLog(`Something went wrong: ${error.message}`, "error");
  } finally {
    controller = null;
    runButton.disabled = false;
    stopButton.hidden = true;
  }
});

stopButton.addEventListener("click", () => controller?.abort(new Error("Stopped")));
clearCacheButton.addEventListener("click", () => clearCache());
form.addEventListener("change", () => saveSettings());

window.addEventListener("beforeunload", (event) => {
  if (controller) event.preventDefault();
});

const { [SETTINGS_KEY]: saved } = await chrome.storage.local.get(SETTINGS_KEY);
if (saved) fillForm(saved);
