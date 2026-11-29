import { RESULT_COLUMNS, dateStamp, searchNews, toCsv } from "./ddg.js";

const SETTINGS_KEY = "settings";

const form = document.getElementById("form");
const runButton = document.getElementById("run");
const stopButton = document.getElementById("stop");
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
    continueOnError: data.has("continueOnError"),
    shuffle: data.has("shuffle"),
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
  // A blob URL, not a data: URL, because Firefox refuses to download data: URLs.
  const url = URL.createObjectURL(new Blob([toCsv(rows, columns)], { type: "text/csv;charset=utf-8" }));
  try {
    await chrome.downloads.download({
      url,
      filename,
      conflictAction: "uniquify",
      saveAs: false,
    });
  } finally {
    // The browser reads the file right away; free the memory a bit later.
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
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

  const filename = `${dateStamp()}_news2csv.csv`;
  const rows = [];
  let searched = 0;
  let skipped = 0;

  try {
    for (const [index, query] of queries.entries()) {
      addLog(`Searching: ${query}`);
      let results;
      try {
        results = await searchWithRetries(settings, query, signal);
      } catch (error) {
        if (signal.aborted) throw error;
        if (!settings.continueOnError) {
          addLog(`Stopped: ${query} failed after retries. ${error.message}`, "error");
          return;
        }
        addLog(`Skipped ${query} after retries: ${error.message}`, "error");
        skipped++;
        results = null;
      }

      if (results) {
        rows.push(...results.map((row) => ({ term: query, ...row })));
        searched++;
        addLog(`Found ${results.length} results for: ${query}`, "ok");
      }

      if (index < queries.length - 1) {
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
form.addEventListener("change", () => saveSettings());

window.addEventListener("beforeunload", (event) => {
  if (controller) event.preventDefault();
});

const stored = await chrome.storage.local.get(null);
if (stored[SETTINGS_KEY]) fillForm(stored[SETTINGS_KEY]);
// Remove search results saved by earlier versions, which cached them.
const oldCacheKeys = Object.keys(stored).filter((key) => key.startsWith("cache:"));
if (oldCacheKeys.length) await chrome.storage.local.remove(oldCacheKeys);
