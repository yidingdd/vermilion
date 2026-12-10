// Markdown -> HTML. Documents match Obsidian's Reading view closely enough that
// the vault's CSS snippets (callouts, quote bars, tables) apply unchanged.
// Slides render through the same pipeline with a line offset, so block elements
// carry their absolute source line in the deck file.
import MarkdownIt from 'markdown-it';
import katexPlugin from '@vscode/markdown-it-katex';
import hljs from 'highlight.js/lib/common';

const CALLOUT_RE = /^\[!([\w-]+)\]([+-]?)[ \t]*(.*)$/;

function calloutPlugin(md) {
  md.core.ruler.after('inline', 'obsidian_callouts', (state) => {
    const tokens = state.tokens;
    for (let i = 0; i < tokens.length; i++) {
      const open = tokens[i];
      if (open.type !== 'blockquote_open') continue;
      const p = tokens[i + 1];
      const inline = tokens[i + 2];
      if (!p || p.type !== 'paragraph_open' || !inline || inline.type !== 'inline') continue;
      const firstLine = inline.content.split('\n')[0];
      const m = CALLOUT_RE.exec(firstLine);
      if (!m) continue;

      const type = m[1].toLowerCase();
      const fold = m[2];
      const titleSrc = m[3];

      // Find matching close at same nesting level.
      let j = i + 1;
      for (; j < tokens.length; j++) if (tokens[j].type === 'blockquote_close' && tokens[j].level === open.level) break;
      const close = tokens[j];

      open.tag = 'div';
      open.attrSet('class', 'callout' + (fold ? ' is-collapsible' + (fold === '-' ? ' is-collapsed' : '') : ''));
      open.attrSet('data-callout', type);
      if (close) close.tag = 'div';

      // Strip the marker line out of the first paragraph.
      const rest = inline.content.split('\n').slice(1).join('\n');
      let removeParagraph = false;
      if (rest.trim()) {
        const kids = inline.children || [];
        let k = 0;
        while (k < kids.length && kids[k].type !== 'softbreak' && kids[k].type !== 'hardbreak') k++;
        inline.children = kids.slice(k + 1);
        inline.content = rest;
      } else {
        removeParagraph = true;
      }

      const title = titleSrc ? md.renderInline(titleSrc) : type.charAt(0).toUpperCase() + type.slice(1);
      const head = new state.Token('html_block', '', 0);
      head.content = `<div class="callout-title"><div class="callout-title-inner">${title}</div></div><div class="callout-content">`;
      const tail = new state.Token('html_block', '', 0);
      tail.content = '</div>';

      if (close) tokens.splice(j, 0, tail);
      if (removeParagraph) tokens.splice(i + 1, 3, head);
      else tokens.splice(i + 1, 0, head);
    }
  });
}

// Every block element gets its source line range so the comment system and
// search can map rendered text back to Markdown source. env.lineOffset shifts
// the numbers (a slide is rendered on its own but maps into the whole deck).
function sourceLinePlugin(md) {
  md.core.ruler.push('source_lines', (state) => {
    const off = state.env?.lineOffset || 0;
    for (const t of state.tokens) {
      if (t.map && t.nesting >= 0 && t.type !== 'html_block' && t.type !== 'inline') {
        t.attrSet('data-line', String(t.map[0] + off));
        t.attrSet('data-line-end', String(t.map[1] + off));
      }
    }
  });
  // Fences and math blocks render through their own rules; wrap them.
  for (const name of ['fence', 'math_block', 'code_block', 'html_block', 'hr']) {
    const orig = md.renderer.rules[name];
    if (!orig) continue;
    md.renderer.rules[name] = (tokens, idx, opts, env, self) => {
      const t = tokens[idx];
      const html = orig(tokens, idx, opts, env, self);
      if (!t.map || name === 'html_block') return html;
      const off = env?.lineOffset || 0;
      return `<div class="block-wrap" data-line="${t.map[0] + off}" data-line-end="${t.map[1] + off}">${html}</div>`;
    };
  }
}

function tableWrapPlugin(md) {
  const open = md.renderer.rules.table_open || ((t, i, o, e, s) => s.renderToken(t, i, o));
  const close = md.renderer.rules.table_close || ((t, i, o, e, s) => s.renderToken(t, i, o));
  md.renderer.rules.table_open = (t, i, o, e, s) => '<div class="table-wrapper">' + open(t, i, o, e, s);
  md.renderer.rules.table_close = (t, i, o, e, s) => close(t, i, o, e, s) + '</div>';
}

// A fenced block is a figure (never wrapped) when it is tagged diagram/figure/ascii,
// or is untagged/plain text and either uses box-drawing or arrow characters or has
// at least two lines aligned into columns with runs of spaces.
const FIGURE_CHARS = /[\u2500-\u259F\u2190-\u21FF\u25A0-\u25FF]/;
function isFigure(str, lang) {
  if (['diagram', 'figure', 'ascii'].includes(lang)) return true;
  if (lang && !['text', 'txt', 'plaintext'].includes(lang)) return false;
  if (FIGURE_CHARS.test(str)) return true;
  return str.split('\n').filter((l) => /\S {3,}\S/.test(l)).length >= 2;
}

const escapeHtml = MarkdownIt().utils.escapeHtml;

function highlight(str, lang) {
  // Slidev info strings carry line-highlight specs: ```ts {2,3}
  lang = (lang || '').replace(/\{.*$/, '').trim();
  if (isFigure(str, lang)) return `<pre class="hljs figure"><code>${MarkdownIt().utils.escapeHtml(str)}</code></pre>`;
  if (lang && hljs.getLanguage(lang)) {
    try { return `<pre class="hljs"><code class="language-${lang}">${hljs.highlight(str, { language: lang, ignoreIllegals: true }).value}</code></pre>`; } catch {}
  }
  return `<pre class="hljs"><code>${MarkdownIt().utils.escapeHtml(str)}</code></pre>`;
}

function make({ lines }) {
  const md = new MarkdownIt({ html: true, linkify: true, typographer: false, highlight });
  md.use(katexPlugin.default || katexPlugin, { throwOnError: false, enableMathBlockInHtml: true, enableMathInlineInHtml: true });
  md.use(calloutPlugin);
  md.use(tableWrapPlugin);
  if (lines) md.use(sourceLinePlugin);
  return md;
}

const docMd = make({ lines: true });
const plainMd = make({ lines: false });

export function renderDoc(src) { return docMd.render(src); }
export function renderSlideMd(src, lineOffset) { return docMd.render(src, { lineOffset }); }
export function renderComment(src) { return plainMd.render(src || ''); }
export { escapeHtml };
