---
title: slide reader demo
aspectRatio: 16/9
---

# Treatment timelines from clinical notes

LLM extraction, reconciliation, episodes

<!--
Opening slide. The headmatter above configures the deck and is also this slide's frontmatter.
-->

---

# What this app does

- Slidev-style Markdown: `---` separates slides
- Select text or click an image → **💬 Comment**
- Claude replies in the side panel, and writes **edits** into the file when you ask for a change (Undo takes one back)
- `⌘↵` presents, `⌘E` edits the Markdown, `⌘⇧E` exports a PDF

<!--
Speaker notes live in the trailing HTML comment of a slide.
You can comment on notes too.
-->

---
layout: two-cols
---

# Pipeline

1. Per-note extraction
2. Cross-note reconciliation
3. Episode building
4. Validation

::right::

## Rules

- First mention $\neq$ initiation
- A switch is not progression
- Precision $P = \frac{TP}{TP + FP}$

---
layout: image-right
image: /timeline.svg
backgroundSize: contain
---

# One patient

Endocrine backbone changes start a new episode; a partner change alone does not.

---

# Code

```python {2}
def episodes(events):
    for e in sorted(events, key=lambda e: e.start):
        yield e
```

| metric | value |
|---|---|
| drug precision | 0.94 |
| date error (median, days) | 12 |

---
layout: center
---

# Step-by-step reveal

<v-clicks>

- appears on the first click
- then this one
- and this one

</v-clicks>

---
layout: end
---

# Thanks
