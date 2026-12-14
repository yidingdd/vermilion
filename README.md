<p align="center">
  <img src="docs/img/icon.png" alt="Vermilion icon" width="112">
</p>

<h1 align="center">Vermilion</h1>

<p align="center"><em>A conversation in the margins.</em></p>

A small, experimental Markdown reader. Open a document or a slide deck, select a passage, ask a question, and your own Claude Code answers beside the text.

![A document with comment cards in the margin](docs/img/document.png)

## Why I made this

We do have the Claude app at work, but Artifacts are turned off for our institutional (DFCI) account, and Claude Code has nothing like them. So when Claude writes me a longer explanation or a set of slides, it ends up as a Markdown file. Claude Code can show it rendered, but there is no way to comment on a specific passage. Every time I had a question about a sentence, I had to copy and paste it into the chat to ask, read the answer somewhere else, and then find my place again. Nothing like an Artifact, where you can just ask right there.

I wanted something closer to reading with a pencil in hand: point at a passage, ask the question right there, and get the answer beside it. So I made this for myself. Sharing it in case it's useful to you too.

## Why Vermilion

For centuries, Chinese readers have kept a second voice on the page. Scholars read with a brush of vermilion ink beside the black: circling a phrase, questioning a passage, or leaving a thought between the lines. Some of these annotations were copied and passed down with the text, carrying the voices of earlier readers into the hands of later ones.

A book was not simply something to be read, but something to be in conversation with.

Vermilion takes its inspiration from this tradition.

The text stays in black. Your questions, and the conversation they start, sit beside it in red.

<p align="center">
  <img src="docs/img/vermilion-annotations.jpg" alt="A page of Tang quatrains with red-ink annotations around Wang Wei's poem 送元二使安西" width="640">
  <br>
  <sub>A page of Tang quatrains (唐詩絕句). Around Wang Wei's 送元二使安西, earlier readers left red circles, dots and notes beside the black text.</sub>
</p>

## What it does

- **Comments in the margin.** Select a passage, ask a question, and the answer shows up next to it.
- **Edits when you ask for them.** Say "make this shorter" and Claude rewrites that bit in the file. The card shows what changed, and **Undo** puts it back. Plain questions just get answers.
- **Comments stay with the text.** They follow the words, not line numbers, so they survive edits; if a passage disappears, the comment moves to what is there now.
- **Slides too.** Slidev-style Markdown decks with math and step-by-step reveals; comment on text, images or a whole slide, present, export PDF.
- **Now or later.** Get each answer right away, or collect a few questions and answer them together. New replies get a dot.
- **Just files.** Open any folder of Markdown. Comments are saved next to your files as plain JSON.

![A slide deck with comments](docs/img/slides.png)

## Claude Code and your data

Vermilion has no server and no account. It runs the `claude` command on your Mac, so answers come from your existing Claude Code setup (whatever login and settings you already use).

- When you ask a question, the document and the comments being answered are sent to Claude.
- Claude can also read other files in the folder you have open in Vermilion, if it decides that helps. It cannot change files itself; Vermilion applies its edits so you can undo them.
- Comments are stored locally, next to your Markdown.

Please only use it with material you are allowed to use with Claude under your institution's data and AI policies. This is an independent side project, not an official tool of any institution.

> **Early and experimental.** Apple silicon Macs only, and the app is not signed. Follow your institution's rules for installing software, and try it first on notes you have a copy of, since it can edit files when you ask.

## Requirements

- Node 20+ and npm
- [Claude Code](https://claude.com/claude-code) installed and signed in (run `claude` once in a terminal). Every answer is a `claude -p` call with read-only tools.

## Install

Build the macOS app and copy it to Applications:

```bash
git clone https://github.com/yidingdd/vermilion.git
cd vermilion
npm install
npm run pack
```

```bash
ditto dist/Vermilion-darwin-arm64/Vermilion.app /Applications/Vermilion.app
```

Then open **Vermilion** from Launchpad or Spotlight. Markdown files also show it under Finder's **Open With**. The app is unsigned: the first time, right-click it and choose **Open**.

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

1. Select text (in a deck you can also click an image, or use **+ Comment on slide** for the whole slide).
2. Click **Comment** (it appears in the margin beside the selection), then type your question.
3. Claude answers in the side panel. You can reply in the same thread, mark it resolved (✓), or delete it.

> [!CAUTION]
> **Reply: Instant / Later** sets when Claude answers, and it changes the cost.
>
> - *Instant* answers each comment as you post it. Each answer is its own `claude -p` call, and each call sends the whole document again, plus a fixed setup cost.
> - *Later* leaves comments **Pending** until you click **Answer all pending**. Then all of them are answered in one call: the document is sent once and the setup cost is paid once.
>
> So ten questions on a long document cost roughly ten calls with *Instant* and about one (a bit larger) with *Later*. As a rough guide, one call on a typical document was about $0.07 at API list prices; what you are actually charged depends on your Claude plan. *Instant* is nicer while you read; *Later* is cheaper when you have several questions.

**The comment panel.** While you read a document, each comment card sits in the margin beside the passage it is about and scrolls with the text, in document order. Cards are compact (the question and the start of Claude's answer); click a card or its highlight to open it, which shows the whole thread, any edits and the reply box. Click plain text to close it again. While editing the source, the panel is a plain list.

- **All / To do**: To do lists comments that need you: waiting to be asked, failed, or holding an edit that could not be applied (the text it was meant to change had moved on).
- **Resolved (n)** opens resolved comments in their own list; **← Open comments** goes back.
- As in Google Docs, a card shows a status label only while it needs attention (pending, answering, error). Once Claude has answered, the ✓ in the card header turns vermilion: click it to resolve. Resolved cards have **Reopen**.
- The top of the panel holds the Claude controls: **Reply: Instant / Later**, **Answer all pending** and, for documents, **Review**. **»** hides the panel (the comment icon in the top bar brings it back); Vermilion remembers the choice.

**Slides.** A comment stays on its slide. If its text disappears, it re-attaches to the most similar text on that slide, or becomes a whole-slide comment; it moves to another slide only when the very same text turns up there (the slide was moved).

**When the text changes.** A comment is anchored to the quoted text and the words around it, not to a line number, so it follows the text as the file is edited:

- When Claude's edit rewrites the commented text, the comment moves to the new wording.
- When the text is edited elsewhere (another editor, another Claude session), the comment finds it again by its surroundings and similarity. Its card notes that the text changed and shows the original wording.
- If the passage is gone, the comment re-attaches itself: to the text now sitting where it was (when the surrounding words still mark the spot), or to the most similar sentence nearby. Its card says so and shows the old text. The paperclip on an open card points it at text you select instead.

**Editing a comment.** Double-click your message (or ✎) to edit it, as long as Claude has not answered it yet. Once answered, ask a follow-up instead.

**New replies.** A card Claude answered since you last opened it has a dot and counts under **To do**. If Claude changed the file, the changed passage has a faint wash until you open the card, and a notice says how many passages changed. When the file is open in the editor, Claude's edits go into the editor, so nothing you are typing is lost.

**Older comment files.** A `<file>.md.comments.json` written by another tool (a flat list) is imported as comments and left as it was. A comment file Vermilion cannot read is copied aside, and the panel says so; the document still opens.

Where they are stored:

| File type | Comment file |
|---|---|
| Document | `<workspace>/.comments/<path>.json` |
| Deck | `<deck>.md.comments.json`, next to the deck |

Your Markdown changes only when you ask Claude for a change (and you can Undo it), or when you edit it yourself.

## Tabs

Every file you open becomes a tab at the top, so you can keep several documents and decks open and switch between them. Tabs can come from different folders: switching to one in another folder switches the workspace and sidebar too. Each tab remembers its place (the line you were reading, or the slide you were on), and the tab list is kept between launches. Middle-click or × closes a tab.

## Themes

**View → Theme** switches between two colour themes; the choice is remembered.

- **Vermilion** (default): paper and ink, with vermilion reserved for your own annotations and primary actions. Comment anchors are vermilion; the underline and a small marker show their state: dotted for a draft, dashed with a clock for pending, dashed with a spinner while Claude answers, solid with a reply arrow once answered, wavy with ⚠ on error, grey when resolved.
- **Obsidian**: the original look, with status-coloured highlights and a purple accent.

Both follow the system's light/dark setting. The Vermilion theme is designed for light mode; in dark mode it currently uses the Obsidian dark colours. Slides always keep their own theme and `style.css`.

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

## Learn mode (testing)

> Still experimental and not polished; expect rough edges.

If the workspace folder contains a `_meta/` directory, Vermilion switches documents to Learn mode, which is built for the *Learn with Agent* tutoring workflow:

- Claude acts as a tutor who explains, rather than an editor who proposes changes.
- **Answer slots** in the document (an exercise followed by an empty answer area) become text boxes. Your answers are written into the file, and Claude grades them in `[!claude]` callouts.
- **Review document** asks Claude to review the whole file.
- **Review with** chooses which Claude Code session answers: a new session, or an earlier session for this topic resumed or forked so that it keeps that context.
- Recurring wording problems are collected into `_meta/expression_patterns.md`.

Without `_meta/`, none of this appears.
