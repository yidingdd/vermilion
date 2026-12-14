# Vermilion · 朱批

*A conversation in the margins.* A small, experimental Markdown reader: ask questions in the margins of documents and slides, and your own Claude Code answers beside the text.

Page: https://yidingdd.github.io/vermilion/

![Vermilion](docs/img/document.png)

**Why.** At work we have Claude Code but not the Claude app, so no Artifacts: Claude's longer write-ups land as Markdown files, and asking about a passage meant copying it into the terminal and losing my place. Vermilion renders the file and keeps the questions next to the text. Named after 朱批 (*zhūpī*), notes written on documents in red ink.

**Status.** An independent side project shared as is, not an official tool of any institution. Apple silicon Macs, unsigned app. Try it on notes you have a copy of first, since it can edit files when you ask.

**Data.** No server or account of its own: it runs the `claude` CLI on your Mac, under your existing Claude Code login and settings. The document and the comments being answered are sent to Claude, and Claude may read other files in the open folder. Use it only with material your institution's data and AI policies allow.

A desktop reader for Markdown **documents** and **slide decks**. You select text and leave a comment in the margin, and Claude answers. Questions get answers. When you ask for a change ("rewrite this", "fix this"), Claude writes the edit into the file right away; the card shows it as a diff, and **Undo** takes it back (**Apply again** redoes it).

Vermilion replaces two earlier apps, `slide_reader` and `md_doc_reader`. It reads their comment files as they are.

## Requirements

- Node 18+ and npm
- The [Claude Code](https://claude.com/claude-code) CLI (`claude`) on your `PATH`, logged in. Every answer is a `claude -p` call with read-only tools.

## Install

Build the macOS app and copy it to Applications:

```bash
npm install
npm run pack
```

```bash
ditto dist/Vermilion-darwin-arm64/Vermilion.app /Applications/Vermilion.app
```

Then open **Vermilion** from Launchpad or Spotlight. Markdown files also show it under Finder's **Open With**. The app is unsigned: if macOS refuses to open a copy you received from someone else, right-click it and choose **Open** once.

To run from source without packaging, use `npm start`.

To open files from a terminal, put the launcher on your `PATH`. It uses the installed app if there is one, and otherwise runs from source:

```bash
ln -s "$PWD/bin/vermilion" ~/.local/bin/vermilion
```

```bash
vermilion notes.md            # open a file (its folder becomes the workspace)
vermilion notes.md:42         # at line 42 (for a deck: slide 42)
vermilion "notes.md#Results"  # at a heading
```

If Vermilion is already running, the launcher switches the open window to that file. Logs go to `/tmp/vermilion.log`.

## Documents vs decks

A file opens as a **deck** when any of these is true:

- its YAML headmatter has a Slidev key: `layout`, `theme`, `aspectRatio`, `canvasWidth`, `colorSchema`, `transition`, `highlighter`, `drawings`, `mdc` or `themeConfig`
- its headmatter has `slides: true`
- it already has a deck comment file

Everything else opens as a **document**. **View as slides / View as document** in the top bar overrides the choice for one file, and Vermilion remembers it. Documents and decks keep separate comment files, so switching the view also switches which comments you see.

Decks support a subset of [Slidev](https://sli.dev) syntax: `---` slide breaks, per-slide frontmatter, the layouts `default`, `center`, `cover`, `intro`, `section`, `statement`, `fact`, `quote`, `end`, `image`, `image-left`/`image-right`, `two-cols` (`::right::`) and `two-cols-header`, `v-click` reveals, speaker notes in a trailing `<!-- ... -->`, and a `style.css` next to the deck. Relative image paths resolve against the deck's folder, and paths starting with `/` against its `public/` folder.

## Commenting

1. Select text (in a deck you can also click an image, or comment on a whole slide with ⌘⇧K).
2. Press ⌘⇧M or click **Comment** (it appears just above the selection), then type your question.
3. Claude answers in the side panel. You can reply in the same thread, mark it resolved (✓), or delete it.

**Reply: Instant / Later** sets when Claude answers. *Instant* answers each comment as you post it. *Later* leaves comments **Pending** until you click **Answer all pending** (⌘⇧↵), which answers all of them in one call.

**The comment panel.** While you read a document, each comment card sits in the margin beside the passage it is about and scrolls with the text, in document order. Cards are compact (the question and the start of Claude's answer); click a card or its highlight to open it, which shows the whole thread, any edits and the reply box. Click plain text to close it again. While editing the source, the panel is a plain list.

- **All / To do**: To do lists comments that need you: waiting to be asked, failed, or holding an edit that could not be applied (the text it was meant to change had moved on).
- **Resolved (n)** opens resolved comments in their own list; **← Open comments** goes back.
- As in Google Docs, a card shows a status label only while it needs attention (pending, answering, error). Once Claude has answered, the ✓ in the card header turns vermilion: click it to resolve. Resolved cards have **Reopen**.
- The top of the panel holds the Claude controls: **Reply: Instant / Later**, **Answer all pending** and, for documents, **Review**. **»** hides the panel (the comment icon in the top bar or ⌘⇧C brings it back); Vermilion remembers the choice.

**Slides.** A comment stays on its slide. If its text changes or disappears, it stays there marked **Text changed**; it moves only when the very same text turns up on another slide (the slide was moved).

**When the text changes.** A comment is anchored to the quoted text and the words around it, not to a line number, so it follows the text as the file is edited:

- When Claude's edit rewrites the commented text, the comment moves to the new wording.
- When the text is edited elsewhere (another editor, another Claude session), the comment finds it again by its surroundings and similarity. Its card notes that the text changed and shows the original wording.
- A comment is never silently moved to the same words in a different place: if the passage is gone, the comment is shown as lost (dashed card, beside where the text used to be, and listed under **To do**). **Re-attach…** points it at text you select; the paperclip on any open card does the same.

**Editing a comment.** Double-click your message (or ✎) to edit it, as long as Claude has not answered it yet. Once answered, ask a follow-up instead.

**New replies.** A card Claude answered since you last opened it has a dot and counts under **To do**. If Claude changed the file, the changed passage has a faint wash until you open the card, and a notice says how many passages changed. When the file is open in the editor, Claude's edits go into the editor, so nothing you are typing is lost.

**Older comment files.** A `<file>.md.comments.json` written by another tool (a flat list) is imported as comments and left as it was. A comment file Vermilion cannot read is copied aside, and the panel says so; the document still opens.

Where they are stored:

| File type | Comment file |
|---|---|
| Document | `<workspace>/.comments/<path>.json` |
| Deck | `<deck>.md.comments.json`, next to the deck |

Your Markdown changes only when you ask Claude for a change (and you can Undo it), or when you edit it yourself.

## Learn mode

If the workspace folder contains a `_meta/` directory, Vermilion switches documents to Learn mode, which is built for the *Learn with Agent* tutoring workflow:

- Claude acts as a tutor who explains, rather than an editor who proposes changes.
- **Answer slots** in the document (an exercise followed by an empty answer area) become text boxes. Your answers are written into the file, and Claude grades them in `[!claude]` callouts.
- **Review document** asks Claude to review the whole file.
- **Review with** chooses which Claude Code session answers: a new session, or an earlier session for this topic resumed or forked so that it keeps that context.
- Recurring wording problems are collected into `_meta/expression_patterns.md`.

Without `_meta/`, none of this appears.

## Tabs

Every file you open becomes a tab at the top, so you can keep several documents and decks open and switch between them. Tabs can come from different folders: switching to one in another folder switches the workspace and sidebar too. Each tab remembers its place (the line you were reading, or the slide you were on), and the tab list is kept between launches. Middle-click or × closes a tab.

## Themes

**View → Theme** switches between two colour themes; the choice is remembered.

- **Vermilion** (default): paper and ink, with vermilion reserved for your own annotations and primary actions. Comment anchors are vermilion; the underline and a small marker show their state: dotted for a draft, dashed with a clock for pending, dashed with a spinner while Claude answers, solid with a reply arrow once answered, wavy with ⚠ on error, grey when resolved.
- **Obsidian**: the original look, with status-coloured highlights and a purple accent.

Both follow the system's light/dark setting. The Vermilion theme is designed for light mode; in dark mode it currently uses the Obsidian dark colours. Slides always keep their own theme and `style.css`.

## Keyboard

| Keys | Action |
|---|---|
| ⌘O / ⌘⇧O | Open a file / a folder |
| ⌘P | Quick switcher |
| ⌘W | Close the tab |
| ⌃Tab / ⌃⇧Tab (or ⌘⇧] / ⌘⇧[) | Next / previous tab |
| ⌘1 … ⌘8, ⌘9 | Go to tab 1–8, or the last tab |
| ⌘⇧F | Search all files |
| ⌘N | New deck |
| ⌘S | Save |
| ⌘E | Edit / Read: edit the Markdown (documents: in place; decks: next to the slide) |
| ⌘⇧M | Comment on the selection |
| ⌘⇧K | Comment on the whole slide |
| ⌘⇧↵ | Answer all pending |
| ⌘⇧C / ⌘\ | Show or hide the comment panel / the sidebar |
| ← → | Previous / next slide |
| ⌘↵ | Present (Esc to leave) |
| ⌘⇧E | Export the deck as PDF |
| ⌘F | Find in a document |

## Development

```bash
npm run dev      # rebuild the renderer on change
```

Code layout:

- `main.js`: main process (files, watcher, comments, Claude calls, menus).
- `preload.js`: the `window.api` bridge.
- `src/app.js`: the shell (file tree, switching between files, modals).
- `src/docview.js` and `src/deckview.js`: the two views.
- `src/threads.js`: comment cards, shared by both views.

### Smoke tests

Each test boots the real app against a scratch folder, runs a list of renderer steps and saves a screenshot after each step:

```bash
cp -R examples /tmp/ver-deck
VER_VAULT=/tmp/ver-deck VER_OPEN=/tmp/ver-deck/demo.md npx electron test/smoke.js test/steps-deck.js /tmp/ver-shots-deck
```

```bash
cp -R examples /tmp/ver-plain
VER_VAULT=/tmp/ver-plain npx electron test/smoke.js test/steps-plain.js /tmp/ver-shots-plain
```

`test/steps-doc.js` needs a Learn workspace: a folder holding `_meta/` and an `llm_inference/` topic.
