<div align="center">

<img src="build/icons/256x256.png" width="120" alt="">

# Sandox

**Your notes, PDFs, lectures and music in one place that you can ask questions.**<br>
Plain files. On your computer. No account, no cloud, no tracking.

[![CI](https://github.com/Hexopan-Lab/Sandox/actions/workflows/ci.yml/badge.svg)](https://github.com/Hexopan-Lab/Sandox/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-8d7ef7)](LICENSE)
![Platforms](https://img.shields.io/badge/macOS%20%C2%B7%20Windows%20%C2%B7%20Linux-2cc5c9)

[**Get it**](#get-it) · [See it](#see-it) · [Coming from Obsidian](#coming-from-obsidian) · [For AI assistants](#give-your-ai-assistant-a-memory) · [Your files are safe](#your-files-are-safe)

<br>

![Writing a note, previewing a link, then asking a question and opening the PDF page that answers it](docs/screenshots/demo.gif)

</div>

<br>

Most note apps treat a PDF, a lecture or an album as an attachment. In Sandox they are part of the notebook: you open them, search inside them and link to the exact **page** or **second**. When you ask a question, the answer can come from any of them.

Point it at a folder. If that folder is an Obsidian vault, your notes and links already work.

## See it

### Ask your own notes

Press `⌘J` and ask. Sandox finds the passages that matter, writes a short answer and numbers its sources. Click a number to land on the note, the PDF page or the moment in the lecture.

![An answer with numbered sources beside a note and the PDF page it cites](docs/screenshots/hero.png)

On a Mac with Apple Intelligence, the answer is written by the model built into macOS. **It works offline, needs no API key, and your notes never leave the machine.** Everywhere else you still get the matching passages.

### Write without seeing the Markdown

Marks disappear as you type. Pictures, tables, maths, callouts and tasks are drawn in place, and whatever the cursor touches turns back into plain Markdown.

![A note in live preview with a picture, links and tasks](docs/screenshots/writing.png)

Type `/` for a table or a callout, `[[` to link, or paste a screenshot straight in.

### Look behind a link without leaving

Rest the pointer on a link. A note, a PDF page or a video frame appears.

![A PDF page previewed by hovering over a link](docs/screenshots/preview.png)

### Read, select, quote

Select a sentence in a PDF, press **Quote in note**, and it lands in your note with a link back to that page.

![Text selected in a PDF with the Quote in note button](docs/screenshots/pdf.png)

### Study from video

Subtitles sit next to the video as a plain `.srt` or `.vtt` file, so a lecture can be searched and asked about like any note. `⌘⇧T` drops the current moment into your note. Switch tabs and the video keeps playing in the corner.

![A note beside a lecture video with subtitles](docs/screenshots/video.png)

### Play your music

Covers, titles, shuffle, a waveform and a visualiser that follows the sound. It keeps playing while you write.

![The music player with its visualiser](docs/screenshots/audio.png)

### Find anything

`⌘K` searches names, commands and the text inside every note, transcript and PDF. Best match first.

![Search results from a PDF page and a note](docs/screenshots/palette.png)

Narrow it down with `"exact words"`, `-without`, `#tag`, `type:pdf` or `path:folder`. On an Apple silicon Mac, searching a test vault of 6,000 notes takes about a tenth of a second.

### See how it connects

Notes, papers, videos and songs share one graph.

![The link graph with notes, a PDF, a video and pictures](docs/screenshots/graph.png)

### Pick up where you left off

Home shows the film you left halfway, your recent files and everything still to do.

![The Home screen](docs/screenshots/home.png)

<table>
<tr>
<td width="50%"><img src="docs/screenshots/light.png" alt="A note with a table, a formula and code in a light theme"></td>
<td width="50%"><img src="docs/screenshots/rtl.png" alt="A Persian note reading from right to left"></td>
</tr>
<tr>
<td align="center"><b>20 themes</b>, light and dark</td>
<td align="center"><b>Persian, Arabic and Hebrew</b> read the right way, line by line</td>
</tr>
</table>

**And also:** version history with one-click restore · split view · quick capture (`⌘⇧N`) · every task in one list · mentions you forgot to link · focus mode · LaTeX with instant preview · viewers for CSV, JSON, YAML, code and Word

## Get it

### Mac

**[Download the latest version](https://github.com/Hexopan-Lab/Sandox/releases/latest)**. Pick **apple-silicon** for an M1 or newer, **intel** for an older Mac, and drag Sandox to Applications.

Sandox is not notarized by Apple yet, so macOS stops it the first time. Open it once, choose **Done**, then go to **System Settings → Privacy & Security** and choose **Open Anyway**.

### Build it yourself

You need [Node.js 22](https://nodejs.org) or newer.

```bash
git clone https://github.com/Hexopan-Lab/Sandox.git
cd Sandox
npm install
```

| | Command | You get |
|---|---|---|
| **macOS** (Apple silicon) | `npm run app:mac` | `dist/mac-arm64/Sandox.app` |
| **Windows** | `npm run dist:win` | An installer in `dist/` |
| **Linux** | `npm run dist:linux` | An AppImage and a `.deb` in `dist/` |

So far Sandox has been tested on macOS. The Windows and Linux builds need testers, and [reports are welcome](https://github.com/Hexopan-Lab/Sandox/issues).

<details>
<summary><b>What on-device answers need</b></summary>
<br>

An Apple silicon Mac with macOS 26 or later and Apple Intelligence turned on. If you build Sandox yourself, also the Swift compiler (`xcode-select --install`). Without them everything else works, and Ask shows the passages it found instead of a written answer. Apple's model supports a fixed list of languages; Persian is not on it yet.

</details>

## Coming from Obsidian

Open your vault as it is. Nothing is converted or moved, and you can keep using both.

| Works as it is | Not in Sandox |
|---|---|
| `[[Links]]`, aliases, `#tags`, `![[embeds]]`, block and heading links | Community plugins |
| Callouts, tasks, properties, tables, maths, `==highlights==` | Canvas and Bases (a `.canvas` file opens as JSON) |
| Backlinks, graph, live preview, hover preview, version history | Templates and daily notes |

## Give your AI assistant a memory

Sandox includes a [Model Context Protocol](https://modelcontextprotocol.io) server, so Claude or any other MCP client can search your vault, read a PDF page or a transcript, and follow links between them.

Open **Settings → Assistants**, press **Copy**, and paste the result into your assistant:

```json
{
  "mcpServers": {
    "sandox": {
      "command": "/Applications/Sandox.app/Contents/MacOS/Sandox",
      "args": ["/Applications/Sandox.app/Contents/Resources/app.asar/out/main/mcp.js", "/path/to/your/vault"],
      "env": { "ELECTRON_RUN_AS_NODE": "1" }
    }
  }
}
```

| Tool | What the assistant can do with it |
|---|---|
| `overview` | See what is in the vault |
| `search` | Search notes, transcripts, code and PDFs |
| `read` | Read a note, a PDF page, a transcript or a Word file |
| `list` | List files by folder, type or tag |
| `links` | See what links to a file, and the sentence that does it |
| `graph` | Get the whole graph, or the part around one file |
| `create_note`, `append_to_note` | Only if you allow it |

It is **read-only until you say otherwise**. Even then it can only create Markdown notes or add to the end of one. It cannot delete, overwrite or touch hidden folders. An assistant in the cloud does receive what it reads, so point it at a vault you are happy to share.

## Your files are safe

A notes app has one job it must never fail at.

- **Plain files.** Markdown in a folder, readable by anything, forever.
- **Two apps, one note.** If another program edits a note while you type, changes to different lines are merged. If both changed the same line, both versions are kept.
- **Nothing lost on the way out.** Closing a tab, switching vaults and quitting all wait for the save. If the disk refuses, Sandox tells you and keeps trying.
- **A way back.** Earlier versions of your notes are kept as you write.
- **Links survive.** Rename or move a file and the links to it follow.
- **Your format is respected.** Windows line endings stay, and text that is not UTF-8 opens read-only.

The cache and version history live in a `.sandox` folder inside the vault. Deleting it loses the history, never a note.

## Good to know

- Search and Ask match words, not meaning. Use words that are in your notes.
- A video without subtitles, or a PDF made of scanned pictures, has no text to search.
- Pictures on the web are not loaded in notes, so no site learns what you are reading.
- One vault is open at a time.

## Under the hood

Electron, React, CodeMirror and pdf.js, with a small Swift helper for the on-device model.

```bash
npm run dev         # run it while you work on it
npm test            # unit tests
npm run typecheck
```

<details>
<summary><b>Where things live</b></summary>
<br>

| Path | What it does |
|---|---|
| `src/main/indexer.ts`, `query.ts` | Reads the vault: links, search, graph, renames |
| `src/main/docs.ts`, `history.ts` | Saving without losing anything, and earlier versions |
| `src/main/brain.ts`, `native/brain.swift` | Ask: finds passages, then talks to the model in macOS |
| `src/main/mcp.ts` | The server for AI assistants |
| `src/renderer/src/lib/livePreview.ts` | Live preview in the editor |
| `src/shared` | Links, tasks, types and themes used by both sides |
| `tests` | Tests for links, saving, tasks, the index and the MCP server |

The indexer, saving and the MCP server contain no Electron code, so they can be tested and run on their own.

</details>

<details>
<summary><b>The graph as JSON</b></summary>
<br>

Run **Export knowledge graph as JSON** from `⌘K` to get `.sandox/graph.json` for your own scripts. Links keep the page, time or heading they point at:

```json
{
  "nodes": [{ "id": "Papers/A short guide to Orion.pdf", "kind": "pdf", "title": "A short guide to Orion.pdf" }],
  "edges": [{ "source": "Sky/Orion Nebula.md", "target": "Papers/A short guide to Orion.pdf", "type": "link", "locator": "page=2" }]
}
```

</details>

Found a bug or have an idea? [Open an issue](https://github.com/Hexopan-Lab/Sandox/issues). If Sandox is useful to you, a star helps others find it.

<div align="center">
<br>

[MIT License](LICENSE) · The space pictures in the screenshots are computer-generated, not photographs.

</div>