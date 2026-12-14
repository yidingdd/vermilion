// Text-quote anchoring over rendered HTML (W3C TextQuoteSelector style).
// KaTeX emits each formula twice (MathML for a11y + HTML for display); only
// the visible HTML half counts as document text.

const SKIP = '.katex-mathml, script, style, .callout-title, .comment-ui';
const CONTEXT = 40;

export function textNodes(root) {
  const out = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.parentElement && n.parentElement.closest(SKIP) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  for (let n = walker.nextNode(); n; n = walker.nextNode()) out.push(n);
  return out;
}

function offsetOf(root, nodes, container, offset) {
  const r = document.createRange();
  r.setStart(root, 0);
  r.setEnd(container, offset);
  let pos = 0;
  for (const n of nodes) {
    if (n === container) return pos + offset;
    if (!r.intersectsNode(n)) break;
    // A node fully before the boundary.
    const cmp = r.comparePoint(n, n.data.length);
    if (cmp === 0) pos += n.data.length;
    else break;
  }
  return pos;
}

// Expand a range so it never cuts through a rendered formula.
function snapToMath(range) {
  const s = (range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement)?.closest('.katex');
  const e = (range.endContainer.nodeType === 1 ? range.endContainer : range.endContainer.parentElement)?.closest('.katex');
  if (s) range.setStartBefore(s);
  if (e) range.setEndAfter(e);
  return range;
}

function blockLines(el, root) {
  const b = el && (el.nodeType === 1 ? el : el.parentElement)?.closest('[data-line]');
  if (!b || !root.contains(b)) return null;
  return [Number(b.dataset.line), Number(b.dataset.lineEnd)];
}

export function anchorFromRange(root, range) {
  range = snapToMath(range.cloneRange());
  const nodes = textNodes(root);
  const full = nodes.map((n) => n.data).join('');
  const start = offsetOf(root, nodes, range.startContainer, range.startOffset);
  const end = offsetOf(root, nodes, range.endContainer, range.endOffset);
  if (end <= start) return null;
  const quote = full.slice(start, end);
  if (!quote.trim()) return null;
  const l1 = blockLines(range.startContainer, root);
  const l2 = blockLines(range.endContainer, root);
  const lines = l1 && l2 ? [Math.min(l1[0], l2[0]), Math.max(l1[1], l2[1])] : l1 || l2;
  return {
    quote,
    prefix: full.slice(Math.max(0, start - CONTEXT), start),
    suffix: full.slice(end, end + CONTEXT),
    lines,
  };
}

function commonSuffixLen(a, b) {
  let n = 0;
  while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++;
  return n;
}
function commonPrefixLen(a, b) {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n++;
  return n;
}

// Returns [start, end] in the concatenated text, or null if the quote is gone. The result also carries
// .how: 'exact' (the quoted text is there) or 'fuzzy' (it was edited; found by its context and similarity).
// A short quote whose surroundings no longer match at all is not accepted: the same words elsewhere are
// more likely a different passage than this one, and a wrong attachment is worse than a lost one.
const tagged = (r, how) => { r.how = how; return r; };
export function locate(full, anchor) {
  const { quote, prefix = '', suffix = '' } = anchor;
  if (!quote) return null;
  let best = null;
  let bestScore = -1;
  for (let i = full.indexOf(quote); i !== -1; i = full.indexOf(quote, i + 1)) {
    const score = commonSuffixLen(full.slice(Math.max(0, i - prefix.length), i), prefix) +
      commonPrefixLen(full.slice(i + quote.length, i + quote.length + suffix.length), suffix);
    if (score > bestScore) { bestScore = score; best = i; }
  }
  const contextless = bestScore < 6 && (prefix.trim() || suffix.trim());
  if (best !== null && (!contextless || quote.trim().length >= 24)) return tagged([best, best + quote.length], 'exact');
  // Whitespace-insensitive (re-wrapped lines, edited spacing).
  const norm = (s) => s.replace(/\s+/g, ' ');
  const nq = norm(quote).trim();
  if (nq.length >= 4) {
    const map = [];
    let ns = '';
    for (let i = 0; i < full.length; i++) {
      const c = /\s/.test(full[i]) ? ' ' : full[i];
      if (c === ' ' && ns.endsWith(' ')) continue;
      map.push(i); ns += c;
    }
    const k = ns.indexOf(nq);
    if (k !== -1 && (!contextless || nq.length >= 24)) return tagged([map[k], map[k + nq.length - 1] + 1], 'exact');
  }
  const f = fuzzyLocate(full, anchor);
  if (!f) return null;
  // A span found by similarity can pick up the whitespace between blocks at its edges.
  while (f[0] < f[1] && /\s/.test(full[f[0]])) f[0]++;
  while (f[1] > f[0] && /\s/.test(full[f[1] - 1])) f[1]--;
  return tagged(f, 'fuzzy');
}

// 1 - edit distance / length, on the first 400 characters.
export function similarity(a, b) {
  a = a.slice(0, 400); b = b.slice(0, 400);
  if (!a.length || !b.length) return 0;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return 1 - prev[b.length] / Math.max(a.length, b.length);
}

// The quoted text was edited: find it by the context that survived. If the text just before and just after
// are both still there, the passage is what lies between them; if only one side is, try spans of about the
// original length next to it. Accept only a clearly similar span.
const PROBE = 24;
function fuzzyLocate(full, { quote, prefix = '', suffix = '' }) {
  const pTail = prefix.slice(-PROBE), sHead = suffix.slice(0, PROBE);
  const occurrences = (needle) => {
    const out = [];
    if (needle.trim().length < 8) return out;
    for (let i = full.indexOf(needle); i !== -1 && out.length < 12; i = full.indexOf(needle, i + 1)) out.push(i);
    return out;
  };
  const starts = occurrences(pTail).map((i) => i + pTail.length);
  const ends = occurrences(sHead);
  const L = quote.length;
  let best = null, bestSim = 0;
  const consider = (s, e, threshold) => {
    if (s < 0 || e > full.length || e <= s) return;
    const sim = similarity(quote, full.slice(s, e));
    if (sim >= threshold && sim > bestSim) { bestSim = sim; best = [s, e]; }
  };
  for (const s of starts) for (const e of ends) if (e > s && e - s <= L * 2 + 40) consider(s, e, 0.5);
  if (best) return best;
  const spans = [0.7, 0.85, 1, 1.15, 1.3].map((k) => Math.max(1, Math.round(L * k)));
  for (const s of starts) for (const n of spans) consider(s, s + n, 0.75);
  for (const e of ends) for (const n of spans) consider(e - n, e, 0.75);
  if (best || L < 24) return best;
  // Neither side of the context survived: look for the quote itself, seeded on three pieces of it.
  for (const off of [0, Math.floor(L / 2) - 6, L - 12]) {
    const piece = quote.slice(off, off + 12);
    if (piece.trim().length < 8) continue;
    for (let i = full.indexOf(piece), n = 0; i !== -1 && n < 12; i = full.indexOf(piece, i + 1), n++) {
      for (const k of [0.9, 1, 1.1]) { const len = Math.round(L * k), s0 = i - Math.round(off * k); consider(s0, s0 + len, 0.8); }
    }
  }
  return best;
}

// Wrap [start, end) in <mark> elements, splitting text nodes as needed.
export function highlight(root, start, end, attrs) {
  const marks = [];
  let pos = 0;
  for (const n of textNodes(root)) {
    const len = n.data.length;
    const a = Math.max(start, pos);
    const b = Math.min(end, pos + len);
    if (a < b) {
      let node = n;
      if (a > pos) node = node.splitText(a - pos);
      if (b < pos + len) node.splitText(b - a);
      // Whitespace between table cells or list items is a child of <tr>, <ul>…;
      // a <mark> there becomes an extra anonymous table cell and shifts the row.
      const structural = node.parentElement?.matches('table, thead, tbody, tfoot, tr, ul, ol, dl');
      if (!structural && node.data.length) {
        const mark = document.createElement('mark');
        for (const [k, v] of Object.entries(attrs)) mark.setAttribute(k, v);
        node.parentNode.insertBefore(mark, node);
        mark.appendChild(node);
        marks.push(mark);
      }
    }
    pos += len;
    if (pos >= end) break;
  }
  return marks;
}

export function fullText(root) {
  return textNodes(root).map((n) => n.data).join('');
}

// A DOM Range over [start, end) of fullText(root), for CSS highlights (the DOM is left alone).
export function rangeAt(root, start, end) {
  const nodes = textNodes(root);
  let pos = 0, r = null;
  for (const n of nodes) {
    const len = n.data.length;
    if (!r && start < pos + len) { r = document.createRange(); r.setStart(n, start - pos); }
    if (r && end <= pos + len) { r.setEnd(n, end - pos); return r; }
    pos += len;
  }
  return null;
}

// Last resort when the quoted text is gone: attach to what is there now, so the person need not.
// 1. Find where the passage was: the surviving words just before or after it (unique in the text),
//    else `near` (a text offset the caller knows, e.g. the block at the comment's old line).
// 2. If the surrounding words mark the spot, the sentence now sitting there, unless another sentence
//    nearby is clearly the same text. Without them, the sentence most like the old quote (>= 0.3),
//    else (if allowed) the sentence at `near`.
// Returns [start, end] with .how = 'auto', or null when there is no spot to go by.
export function autoReattach(full, a, near = null, { fallbackToSpot = true } = {}) {
  if (!full || !a?.quote) return null;
  const uniqueAt = (s) => { if (s.length < 6) return -1; const i = full.indexOf(s); return i !== -1 && full.indexOf(s, i + 1) === -1 ? i : -1; };
  const pre = (a.prefix || '').slice(-24).trim(), suf = (a.suffix || '').slice(0, 24).trim();
  const p = pre ? uniqueAt(pre) : -1, q = suf ? uniqueAt(suf) : -1;
  const at = p !== -1 ? p + pre.length : q !== -1 ? q : near;
  if (at == null) return null;
  const lo = Math.max(0, at - 600), hi = Math.min(full.length, at + 600);
  const sentences = [];
  const re = /[^.!?。！？\n]+[.!?。！？]*/g;
  for (let m; (m = re.exec(full.slice(lo, hi))); ) {
    const raw = m[0], lead = raw.length - raw.trimStart().length, body = raw.trim();
    if (body.length >= 3) sentences.push([lo + m.index + lead, lo + m.index + lead + body.length]);
  }
  if (!sentences.length) return null;
  let best = null, bestScore = 0;
  for (const [s0, e0] of sentences) {
    const sc = similarity(full.slice(s0, e0), a.quote);
    if (sc > bestScore) { bestScore = sc; best = [s0, e0]; }
  }
  // When the surrounding words still mark the old spot, what sits there now wins unless another
  // sentence is clearly the same text (>= 0.6); character similarity alone is too loose for that.
  const spot = sentences.find(([s0, e0]) => e0 > at) || sentences.at(-1);
  const knownSpot = p !== -1 || q !== -1;
  if (knownSpot && bestScore < 0.6) best = spot;
  else if (!best || bestScore < 0.3) {
    if (!fallbackToSpot) return null;
    best = spot;
  }
  const r = [best[0], Math.min(best[1], best[0] + 240)];
  r.how = 'auto';
  return r;
}
