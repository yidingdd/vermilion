// Slidev-format deck parser (pure; used by both renderer and main process).
//
// Supported subset:
//   - slides separated by a line that is exactly `---` (outside code fences)
//   - headmatter: a YAML block at the very top; it configures the deck AND is
//     the first slide's frontmatter (as in Slidev)
//   - per-slide frontmatter: `---\nkey: value\n---` right at a separator
//   - slots: `::right::`, `::left::`, `::default::` lines (outside fences)
//   - speaker notes: the trailing HTML comment(s) of a slide
import YAML from 'yaml';

const FENCE = /^\s*(```+|~~~+)/;
const YAMLISH = /^(\s+\S|#|[\w$.-]+\s*:|-\s)/;

function separators(lines) {
  const out = [];
  let fence = null;
  for (let i = 0; i < lines.length; i++) {
    const m = FENCE.exec(lines[i]);
    if (m) {
      if (!fence) fence = m[1][0];
      else if (m[1][0] === fence) fence = null;
      continue;
    }
    if (!fence && lines[i].trimEnd() === '---') out.push(i);
  }
  return out;
}

// Lines a..b (exclusive) as frontmatter, or null if they don't look like YAML.
function tryFrontmatter(lines, a, b) {
  const body = lines.slice(a, b);
  const nonBlank = body.filter((l) => l.trim());
  if (!nonBlank.length) return null;
  if (!nonBlank.every((l) => YAMLISH.test(l))) return null;
  if (!nonBlank.some((l) => /^[\w$.-]+\s*:/.test(l))) return null;
  try {
    const v = YAML.parse(body.join('\n'));
    return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
  } catch { return null; }
}

// Split the trailing HTML comment(s) off as speaker notes.
function splitNotes(content) {
  const m = /(?:\s*<!--([\s\S]*?)-->\s*)+$/.exec(content);
  if (!m || !m[0].trim()) return { body: content, notes: '' };
  const tail = m[0];
  const notes = [...tail.matchAll(/<!--([\s\S]*?)-->/g)].map((x) => x[1].trim()).join('\n\n');
  return { body: content.slice(0, content.length - tail.length), notes };
}

// Split slide body into named slots; each keeps its 0-based line offset in the file.
export function splitSlots(body, startLine) {
  const lines = body.split('\n');
  const slots = [{ name: 'default', start: startLine, lines: [] }];
  let fence = null;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const f = FENCE.exec(l);
    if (f) { if (!fence) fence = f[1][0]; else if (f[1][0] === fence) fence = null; }
    const s = !fence && /^::([\w-]+)::\s*$/.exec(l);
    if (s) { slots.push({ name: s[1], start: startLine + i + 1, lines: [] }); continue; }
    slots.at(-1).lines.push(l);
  }
  const out = {};
  for (const s of slots) {
    const src = s.lines.join('\n');
    if (out[s.name]) out[s.name].src += '\n' + src;
    else out[s.name] = { src, start: s.start };
  }
  return out;
}

export function parseDeck(src) {
  const lines = src.replace(/\r\n/g, '\n').split('\n');
  const seps = separators(lines);
  let headmatter = {};
  const slides = [];

  let k = 0; // index into seps
  let start = 0; // first content line of the current slide
  let fm = {};
  let fmLines = null;
  if (seps[0] === 0 && seps.length > 1) {
    const h = tryFrontmatter(lines, 1, seps[1]);
    if (h) { headmatter = h; fm = h; fmLines = [0, seps[1] + 1]; start = seps[1] + 1; k = 2; }
  }
  for (;;) {
    while (k < seps.length && seps[k] < start) k++;
    const end = k < seps.length ? seps[k] : lines.length;
    const content = lines.slice(start, end).join('\n');
    const { body, notes } = splitNotes(content);
    slides.push({
      index: slides.length,
      frontmatter: fm || {},
      fmLines,
      start, // 0-based first content line
      end, // exclusive
      body,
      notes,
    });
    if (k >= seps.length) break;
    // At separator seps[k]: maybe a frontmatter block follows.
    const s = seps[k];
    const s2 = seps[k + 1];
    const f = s2 != null ? tryFrontmatter(lines, s + 1, s2) : null;
    if (f) { fm = f; fmLines = [s, s2 + 1]; start = s2 + 1; k += 2; }
    else { fm = {}; fmLines = null; start = s + 1; k += 1; }
  }
  // A deck ending in `---` has an empty last slide; drop it.
  if (slides.length > 1) {
    const last = slides.at(-1);
    if (!last.body.trim() && !last.notes && !Object.keys(last.frontmatter).length) slides.pop();
  }
  return { headmatter, slides, lineCount: lines.length };
}

// Index of the slide containing 0-based `line`.
export function slideAtLine(deck, line) {
  let idx = 0;
  for (const s of deck.slides) {
    const from = s.fmLines ? s.fmLines[0] : s.start;
    if (line >= from) idx = s.index;
  }
  return idx;
}

export function slideTitle(slide) {
  if (slide.frontmatter.title && slide.index > 0) return String(slide.frontmatter.title);
  const m = /^#{1,3}\s+(.+)$/m.exec(slide.body);
  return m ? m[1].replace(/[*_`]/g, '').trim() : '';
}
