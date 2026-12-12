# Welcome to Vermilion

Vermilion is a reader for Markdown **documents** and **slide decks** where you comment in the margin and Claude answers. The name comes from *zhūpī* (朱批): the red-ink notes emperors wrote in the margins of reports, often ending in "approved". Here Claude writes the notes, and you approve its suggested edits with one click.

## Commenting

1. Select any passage in this document.
2. Click **💬 Comment** (or press ⌘⇧M) and type a question or a request, e.g. *"Is this sentence clear?"*
3. Claude answers in the side panel. If you asked for a change, the reply comes with a **suggested edit** shown as a diff: **Apply** writes it into the file.

The comment panel's **Reply: Instant / Later** switch decides whether Claude answers each comment right away, or leaves it **Pending** until you click **Answer all pending** (⌘⇧↵), which answers every pending comment in one call.

Comments are stored next to your files (`.comments/` for documents, `<deck>.md.comments.json` for decks). Your Markdown is only changed when you click **Apply**.

## Documents and slides

A file opens as a deck when its YAML headmatter has a Slidev key such as `layout`, `theme` or `aspectRatio` (or `slides: true`). Everything else opens as a document. **View as slides / View as document** in the top bar switches a single file.

Open `demo.md` in the sidebar to see a deck: ← → move between slides, ⌘↵ presents, ⌘E opens the source editor beside the slide, ⌘⇧E exports a PDF.

## Math and code

Inline math like $e^{i\pi} + 1 = 0$ and display math:

$$
\hat\beta = (X^\top X)^{-1} X^\top y
$$

```python
def answer(question):
    return claude(question)
```

> [!tip] Callouts
> Obsidian-style callouts render too.
