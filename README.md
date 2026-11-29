# News2csv extension

A browser extension that searches DuckDuckGo News and downloads every result in
one CSV file. It works in Chrome, Brave, Edge and Firefox, and needs no Python
or other setup.

**[Download News2csv-extension.zip](https://github.com/raywalz/News2csv-extension/releases/latest/download/News2csv-extension.zip)**
(the latest version), then follow the [install steps](#install) for your
browser.

It's the browser version of
[News2csv](https://github.com/raywalz/News2csv), a Python script that does the
same searches from the command line. That script is a fork of
[raelynr-source/News2csv](https://github.com/raelynr-source/News2csv).

## What it does

Click the News2csv button in your browser's toolbar to open its page. Put your
searches in the box, one per line, and select **Run searches**.

The extension saves one CSV, such as `2026-11-29_news2csv.csv`, in your
Downloads folder. Its columns are:

| Column | What it holds |
| --- | --- |
| `term` | The search that found the result |
| `title` | The headline |
| `url` | The link to the article |
| `description` | The short summary DuckDuckGo shows |
| `date` | When it was published |
| `source` | The publication |

If a file with that name already exists, the new one gets a number added, such
as `2026-11-29_news2csv (1).csv`. If you stop a run partway, the results found
so far are still saved.

Your searches and settings are remembered between runs. Keep the News2csv tab
open until a run says **Done**.

By default it gets 25 results per search from the past month, doesn't wait
between searches, and retries a failed search 3 times. If DuckDuckGo starts
rate limiting you, add a pause between searches under **Advanced**.

## Install

First,
[download News2csv-extension.zip](https://github.com/raywalz/News2csv-extension/releases/latest/download/News2csv-extension.zip)
and unzip it. On a Mac, double-click it. On Windows, right-click it and select
**Extract All**. You'll get a folder called `News2csv-extension`. Keep it
somewhere you won't delete it, such as your Documents folder, because the
browser loads the extension from that folder.

### Chrome, Brave or Edge

1. Open your browser's extensions page: `chrome://extensions`,
   `brave://extensions` or `edge://extensions`.
2. Turn on **Developer mode**.
3. Select **Load unpacked** and choose the `News2csv-extension` folder.
4. Pin News2csv from the puzzle-piece menu, then click its button.

### Firefox

You need Firefox 140 or newer.

1. Go to `about:debugging#/runtime/this-firefox`.
2. Select **Load Temporary Add-on** and choose `manifest.json` in the
   `News2csv-extension` folder.
3. Click the News2csv button in the toolbar (it may be under the puzzle-piece
   menu).

Firefox removes a temporary add-on when it restarts. To keep it installed,
Mozilla has to sign it. Signing is free and can stay private: upload
`News2csv-extension.zip` as is at
[addons.mozilla.org/developers](https://addons.mozilla.org/developers/), choose
**On your own**, and install the signed `.xpi` file you get back.

### Updating

Download the new zip, unzip it, and replace the files in your
`News2csv-extension` folder with the new ones. Then click the reload arrow on
the News2csv card on your extensions page. Your searches and settings are kept.

## Publishing a new version

Change `"version"` in `manifest.json`, commit, then tag and push the same
version:

```sh
git tag v0.2.0
git push origin main v0.2.0
```

GitHub then runs the tests, builds `News2csv-extension.zip` and publishes it
as the latest release, which the download links above always point to.

## Tests

The tests need [Node.js](https://nodejs.org/) 20 or newer and make no live
requests:

```sh
node --test test/
```

## Fonts

The page uses Figtree and Courier Prime, included in `fonts/` under the SIL
Open Font License 1.1.
