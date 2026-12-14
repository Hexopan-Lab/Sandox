<p align="center">
  <img src="build/icons/256x256.png" width="112" alt="Sandox icon">
</p>

<h1 align="center">Sandox</h1>

<p align="center">
  A local-first home for your notes, PDFs, video and music,<br>
  and a knowledge graph your AI assistant can read.
</p>

<p align="center">
  <a href="#install">Install</a> ·
  <a href="#what-it-opens">What it opens</a> ·
  <a href="#the-knowledge-graph">Knowledge graph</a> ·
  <a href="#use-it-from-an-ai-assistant">AI assistants</a> ·
  <a href="#build-from-source">Build</a>
</p>

![A note in Sandox with the PDF it cites open beside it](docs/screenshots/hero.png)

Sandox opens any folder as a vault and keeps everything as plain files on your disk. An existing Obsidian vault works as it is. There are no accounts and no cloud, and nothing leaves your computer.

It differs from other Markdown apps in two ways:

- **Everything is a first-class file.** A PDF, a lecture video and an album are opened, searched and linked the same way a note is. A link can point at a page (`[[paper.pdf#page=5]]`) or a moment (`[[lecture.mp4#t=12:34]]`).
- **The vault is a knowledge graph an assistant can use.** A built-in [MCP](https://modelcontextprotocol.io) server lets any compatible AI assistant search the vault, read notes, PDF pages and transcripts, and follow the links between them.

## What it opens

| Type | What you get |
|---|---|
| Notes (Markdown) | Write, split and read modes, `[[wikilinks]]`, backlinks, `#tags`, aliases, embeds (`![[note#heading]]`), callouts, tasks, frontmatter properties and maths |
| PDF | Fit-width reader that remembers your page; link to a page with `[[paper.pdf#page=5]]` |
| Video | Keyboard control, speed, picture-in-picture, resume, and subtitles from a `.srt` or `.vtt` file with the same name |
| Music and audio | Plays while you work, with a waveform, a queue of the folder, speed and resume |
| LaTeX | Editor with an instant preview; `⌘B` compiles to PDF when latexmk, tectonic, xelatex or pdflatex is installed |
| Images, CSV, JSON, YAML, code, Word | Built-in viewers and editors |

## A tour

### Write next to your sources

Hold `⌘` (or `Ctrl`) and click any file or link to open it beside your note. While a video or recording plays, `⌘⇧T` drops a link to the current moment into your note; clicking it later jumps back to that moment.

![A note with an embedded note, beside a lecture video with subtitles](docs/screenshots/video.png)

### Write, split, read

`⌘E` switches between writing, a split view and reading. The inspector (`⌘I`) shows the outline, what links here, what this note links to, related files and keywords.

![Split view with the inspector showing outline, backlinks and outgoing links](docs/screenshots/writing.png)

### Find anything

`⌘K` opens one palette for files, text inside files, commands and new notes. Type `>` for commands and `#` for tags. `⌘↵` opens the result beside what you have open.

![The palette finding files and text](docs/screenshots/palette.png)

### Music that keeps playing

![The audio player with its waveform](docs/screenshots/audio.png)

### Also

- **Tasks**: every open checkbox in the vault in one panel
- **Quick capture** (`⌘⇧N`): a thought or a task goes straight into one `Inbox` note
- **Focus mode** (`⌘.`): hides everything but the page
- **Library**: every file as a card, sorted and filtered by type
- **20 themes**, light and dark, and a choice of app icons

![The same note in a light theme](docs/screenshots/light.png)

Every shortcut is listed in **Settings → Shortcuts**.

## The knowledge graph

![The link graph showing notes, a PDF, a video, a song and tags](docs/screenshots/graph.png)

Every file is a node, not only notes. A PDF, a video or a recording joins the graph as soon as a note links to it, and the link keeps the page, time or heading it points at. A subtitle file next to a video is treated as that video's transcript, so recordings can be searched and read.

The graph is built from what is already in your files:

| In your files | In the graph |
|---|---|
| `[[Note]]`, `[text](note.md)` | a link between two files |
| `[[paper.pdf#page=5]]`, `[[talk.mp4#t=12:34]]`, `[[Note#Heading]]` | a link that carries a locator |
| `![[Note]]`, `![[image.png]]` | an embed |
| `lecture.mp4` next to `lecture.srt` | a video and its transcript |
| `tags:` and `aliases:` in frontmatter, `#tag` in text | properties of the note |

The **knowledge map** groups files by the topics they share, including files that nobody linked by hand.

![The knowledge map grouping files around shared keywords](docs/screenshots/map.png)

To use the graph in your own scripts, run **Export knowledge graph as JSON** from the palette. It writes `.sandox/graph.json`:

```json
{
  "nodes": [
    { "id": "Research/Spaced repetition.md", "kind": "markdown", "title": "Spaced repetition", "tags": ["memory"], "aliases": ["SRS"] },
    { "id": "Papers/review.pdf", "kind": "pdf", "title": "review.pdf", "tags": [], "aliases": [] }
  ],
  "edges": [
    { "source": "Research/Spaced repetition.md", "target": "Papers/review.pdf", "type": "link", "locator": "page=2" },
    { "source": "Lectures/memory.mp4", "target": "Lectures/memory.srt", "type": "transcript", "locator": null }
  ],
  "unresolved": [{ "source": "Research/Spaced repetition.md", "target": "Leitner box" }]
}
```

## Use it from an AI assistant

Sandox includes a [Model Context Protocol](https://modelcontextprotocol.io) server. Any assistant or agent that supports MCP can use your vault as its memory. The server runs on your computer, only while the assistant is using it, and reads the same plain files the app does.

**Set it up:** open **Settings → Assistants**, press **Copy**, and paste the result into your assistant's MCP settings. It looks like this:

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

From a source checkout you can run it with Node instead: `node out/main/mcp.js /path/to/your/vault`.

**What the assistant can do:**

| Tool | What it does |
|---|---|
| `overview` | Counts by file type, the most used tags and the most recently changed notes |
| `search` | Full-text search over notes, transcripts, code and data; `#tag` finds notes with a tag |
| `read` | Reads a note by path or by name. A PDF comes back page by page, a video or recording as its transcript, a Word file as text |
| `list` | Lists files by folder, type or tag |
| `links` | What a file links to, what links to it and the sentence that mentions it, with page and time locators |
| `graph` | The whole graph as JSON, or only the files within a few hops of one file |
| `create_note`, `append_to_note` | Only when you allow writing |

The server is **read-only by default**. Tick "Let the assistant create notes and add to them" (which adds `--write`) to allow the two writing tools. They can create a new note or add to the end of one; they cannot delete or overwrite.

## Your files are safe

- **Plain files.** Notes are Markdown; nothing is locked in a database. Sandox keeps its own cache in a `.sandox` folder that you can delete at any time.
- **Atomic saves.** A note is written to a temporary file and then swapped in, so a crash cannot leave a half-written note.
- **Nothing is lost on quit.** Unsaved edits are written before a window closes.
- **Conflicts are kept, not overwritten.** If a file changes on disk while you are editing it (a sync tool, another editor), your version is saved and the other version is kept beside it as a "conflicted copy".
- **Renaming keeps links working.** When you rename or move a file or folder, links that would break are rewritten.
- **Trash, not delete.** Removing a file moves it to the system Trash.

## Install

Release builds are published on the [Releases](https://github.com/Hexopan-Lab/Sandox/releases) page:

| Platform | File |
|---|---|
| macOS (Apple Silicon) | `Sandox-<version>-arm64.dmg` |
| macOS (Intel) | `Sandox-<version>-x64.dmg` |
| Windows (x64 and ARM) | `Sandox-Setup-<version>.exe` |
| Linux | `Sandox-<version>.AppImage` or `sandox_<version>_amd64.deb` |

The macOS builds are not notarized. On first launch, right-click the app and choose **Open**.

## Build from source

Requires Node.js 22 or newer.

```bash
git clone https://github.com/Hexopan-Lab/Sandox.git
cd Sandox
npm install
npm run dev          # run in development
npm test             # unit tests
npm run typecheck
npm run app:mac      # Sandox.app in dist/mac-arm64
npm run dist:mac     # .dmg and .zip
npm run dist:win     # NSIS installer
npm run dist:linux   # AppImage and .deb
```

Packages are written to `dist/`.

### How the code is laid out

| Path | What lives there |
|---|---|
| `src/main/indexer.ts` | The vault index: file walk, note parsing, search, graph, link rewriting. No Electron code, so the app and the MCP server share it |
| `src/main/mcp.ts` | The MCP server |
| `src/main/vault.ts`, `src/main/index.ts` | File access, watching, saving and the app window |
| `src/shared` | Types, themes and path and link helpers used on both sides |
| `src/renderer` | The interface: React, CodeMirror, pdf.js |
| `tests` | Unit tests for links, the index and the MCP server |

## Known limits

- Search matches text literally. There is no fuzzy or meaning-based search yet.
- A video or recording without a subtitle file has no searchable content.
- A PDF made of scanned images has no text to search or read.
- One vault is open at a time, in one window.

## License

[MIT](LICENSE)
