// Vermilion — Electron main process.
// A workspace is a folder (a "vault"). Each Markdown file in it opens either as a
// document or as a Slidev-style deck. The main process owns file access, the
// sidecar comment stores, the `claude -p` runs, suggested-edit application, slide
// snapshots and PDF export. "Learn with Agent" features (answer grading, document
// review, session picker) switch on for vaults that have a `_meta/` folder.
const { app, BrowserWindow, ipcMain, dialog, shell, Menu, clipboard } = require('electron');
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const { spawn, execFileSync } = require('child_process');
const crypto = require('crypto');
const chokidar = require('chokidar');
const { pathToFileURL } = require('url');

const esm = (name) => { let m = null; return async () => (m ||= await import(pathToFileURL(path.join(__dirname, 'src', name)).href)); };
const answers = esm('answers.mjs');
const deckLib = esm('deck.mjs');
const kindLib = esm('kind.mjs');

const TEST = !!(process.env.VER_TEST || process.env.MDR_TEST || process.env.SLD_TEST);
// A separate profile (config, single-instance lock), so a test run never touches the instance you are using.
if (process.env.VER_USERDATA) app.setPath('userData', process.env.VER_USERDATA);
const CONFIG_PATH = () => path.join(app.getPath('userData'), 'config.json');
const SNAP_ROOT = () => path.join(app.getPath('userData'), 'snapshots');
const COMMENTS_DIR = '.comments';
const DECK_SIDECAR = '.comments.json';
const IGNORED_DIRS = new Set(['.git', '.obsidian', '.trash', COMMENTS_DIR, 'node_modules', '__pycache__', '.ipynb_checkpoints']);
// Packaged, the bundled examples sit inside the read-only app archive: copy them somewhere writable on first use.
const EXAMPLES = app.isPackaged ? path.join(app.getPath('userData'), 'examples') : path.join(__dirname, 'examples');
function ensureExamples() {
  if (app.isPackaged && !fs.existsSync(EXAMPLES)) fs.cpSync(path.join(__dirname, 'examples'), EXAMPLES, { recursive: true });
}

let win = null;
let vault = null;
let watcher = null;
let claudeBin = null;
const running = new Map(); // runKey (`${rel}#…`) -> child process
const live = () => win && !win.isDestroyed();
const send = (ch, payload) => { if (live()) win.webContents.send(ch, payload); };

// ---------------------------------------------------------------- config

function loadConfig() {
  try { return JSON.parse(fs.readFileSync(CONFIG_PATH(), 'utf8')); } catch { return {}; }
}
function saveConfig(cfg) {
  fs.mkdirSync(path.dirname(CONFIG_PATH()), { recursive: true });
  fs.writeFileSync(CONFIG_PATH(), JSON.stringify(cfg, null, 2));
}
function updateConfig(fn) { const c = loadConfig(); fn(c); saveConfig(c); return c; }

// First run: carry over the vault and session bindings from md reader.
function importLegacyConfig() {
  if (TEST || fs.existsSync(CONFIG_PATH())) return;
  const cfg = {};
  try {
    const old = JSON.parse(fs.readFileSync(path.join(app.getPath('appData'), 'md-reader', 'config.json'), 'utf8'));
    if (old.vault) cfg.vault = old.vault;
    if (old.bindings) cfg.bindings = old.bindings;
  } catch {}
  try {
    const old = JSON.parse(fs.readFileSync(path.join(app.getPath('appData'), 'slide-reader', 'config.json'), 'utf8'));
    if (old.recent) cfg.recentFiles = old.recent;
  } catch {}
  saveConfig(cfg);
}

function remember(list, value, max = 12) {
  updateConfig((c) => { c[list] = [value, ...(c[list] || []).filter((x) => x !== value)].slice(0, max); });
}

// ---------------------------------------------------------------- paths

function abs(rel) {
  if (!vault) throw new Error('No folder open');
  const p = path.resolve(vault, rel);
  if (p !== vault && !p.startsWith(vault + path.sep)) throw new Error('Path escapes the folder: ' + rel);
  return p;
}
const toRel = (file) => path.relative(vault, file).split(path.sep).join('/');
const isLearn = () => !!vault && fs.existsSync(path.join(vault, '_meta'));

// The top-level folder of a file inside the vault (its "topic"), else the vault.
function topicCwd(rel) {
  const first = rel.split('/')[0];
  const candidate = path.join(vault, first);
  return rel.includes('/') && fs.existsSync(candidate) ? candidate : vault;
}

// ---------------------------------------------------------------- doc or deck

async function kindOf(rel) {
  const file = abs(rel);
  const forced = (loadConfig().viewAs || {})[file];
  if (forced === 'doc' || forced === 'slides') return forced;
  if (isDeckSidecar(file + DECK_SIDECAR)) return 'slides'; // commented on as a deck before
  const src = await fsp.readFile(file, 'utf8').catch(() => '');
  return (await kindLib()).detectKind(src);
}
// Only a Vermilion deck comment file counts: other tools also write "<file>.md.comments.json".
function isDeckSidecar(p) {
  try { const d = JSON.parse(fs.readFileSync(p, 'utf8')); return !!d && !Array.isArray(d) && Array.isArray(d.threads); }
  catch { return false; }
}
async function setKind(rel, kind) {
  const file = abs(rel);
  const src = await fsp.readFile(file, 'utf8').catch(() => '');
  const auto = isDeckSidecar(file + DECK_SIDECAR) ? 'slides' : (await kindLib()).detectKind(src);
  updateConfig((c) => {
    c.viewAs = c.viewAs || {};
    if (kind === auto) delete c.viewAs[file]; else c.viewAs[file] = kind;
  });
  return kind;
}

// ---------------------------------------------------------------- tree + search

async function buildTree(dir = vault, rel = '') {
  const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
  const out = [];
  for (const e of entries) {
    if (e.name.startsWith('.') || IGNORED_DIRS.has(e.name)) continue;
    const r = rel ? rel + '/' + e.name : e.name;
    if (e.isDirectory()) {
      const children = await buildTree(path.join(dir, e.name), r);
      if (children.length) out.push({ type: 'dir', name: e.name, rel: r, children });
    } else if (/\.md$/i.test(e.name)) {
      out.push({ type: 'file', name: e.name, rel: r });
    }
  }
  out.sort((a, b) => (a.type !== b.type ? (a.type === 'dir' ? -1 : 1) : a.name.localeCompare(b.name, undefined, { numeric: true })));
  return out;
}
function flatten(tree, acc = []) {
  for (const n of tree) n.type === 'dir' ? flatten(n.children, acc) : acc.push(n.rel);
  return acc;
}

async function search(query) {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const results = [];
  let total = 0;
  for (const rel of flatten(await buildTree())) {
    const text = await fsp.readFile(abs(rel), 'utf8').catch(() => '');
    const hits = [];
    text.split('\n').forEach((line, i) => {
      if (hits.length < 20 && line.toLowerCase().includes(q)) hits.push({ line: i, text: line.slice(0, 300) });
    });
    if (hits.length || rel.toLowerCase().includes(q)) {
      results.push({ rel, hits });
      total += hits.length;
      if (total > 500) break;
    }
  }
  return results;
}

// ---------------------------------------------------------------- comments (sidecar stores)
// Documents: <vault>/.comments/<rel>.json (as md reader).
// Decks: <deck>.md.comments.json next to the deck (as slide reader).

const kindCache = new Map(); // rel -> kind, set whenever the renderer opens a file
const sidecarFor = (rel, kind) => (kind === 'slides' ? abs(rel) + DECK_SIDECAR : abs(path.join(COMMENTS_DIR, rel + '.json')));
async function sidecar(rel) {
  if (!kindCache.has(rel)) kindCache.set(rel, await kindOf(rel));
  return sidecarFor(rel, kindCache.get(rel));
}

const locks = new Map();
const ownWrites = new Map(); // sidecar path -> last JSON we wrote (the watcher skips our own writes)
function withLock(key, fn) {
  const prev = locks.get(key) || Promise.resolve();
  const next = prev.then(fn, fn);
  locks.set(key, next.catch(() => {}));
  return next;
}

// An older flat format some tools write next to the file: [{id, quote, prefix, suffix, author, body, created, status, replies}].
function fromFlat(items) {
  return items.filter((x) => x && typeof x === 'object').map((x) => {
    const msg = (m, i) => ({ id: `${x.id || 'x'}-${i}`, role: m.author === 'claude' ? 'claude' : 'user', text: String(m.body ?? ''), ts: m.created ? new Date(m.created).toISOString() : now() });
    const messages = [x, ...(Array.isArray(x.replies) ? x.replies : [])].map(msg);
    return {
      id: String(x.id || crypto.randomBytes(6).toString('hex')),
      anchor: { quote: String(x.quote || ''), prefix: String(x.prefix || ''), suffix: String(x.suffix || '') },
      status: messages.at(-1)?.role === 'claude' ? 'answered' : 'pending',
      resolved: x.status === 'resolved',
      createdAt: messages[0].ts,
      messages,
    };
  });
}
// Keep a copy of a comment file we could not read (or are about to rewrite in a new format), once.
async function keepCopy(p, why) {
  const copy = `${p}.${why}-${new Date().toISOString().slice(0, 10)}`;
  if (!fs.existsSync(copy)) await fsp.copyFile(p, copy).catch(() => {});
  return path.basename(copy);
}
async function readComments(rel) {
  const kind = kindCache.get(rel) || await kindOf(rel);
  const empty = () => (kind === 'slides' ? { version: 1, kind: 'slides', file: path.basename(rel), threads: [] } : { version: 1, file: rel, threads: [] });
  const p = await sidecar(rel);
  let raw;
  try { raw = await fsp.readFile(p, 'utf8'); }
  catch {
    // No Vermilion comments yet: bring in comments an older tool left next to the file.
    const flat = abs(rel) + DECK_SIDECAR;
    if (kind !== 'slides' && fs.existsSync(flat)) {
      try {
        const items = JSON.parse(fs.readFileSync(flat, 'utf8'));
        if (Array.isArray(items) && items.length) return { ...empty(), threads: fromFlat(items), notice: `Imported ${items.length} comment${items.length > 1 ? 's' : ''} from ${path.basename(flat)} (that file is left as it was).` };
      } catch {}
    }
    return empty();
  }
  let data;
  try { data = JSON.parse(raw); }
  catch { return { ...empty(), notice: `The comment file could not be read; a copy was kept as ${await keepCopy(p, 'unreadable')}.` }; }
  if (Array.isArray(data)) return { ...empty(), threads: fromFlat(data), notice: `Comments in an older format were converted; the original was kept as ${await keepCopy(p, 'old-format')}.` };
  if (!data || !Array.isArray(data.threads)) return { ...empty(), notice: `The comment file was not in a format Vermilion knows; a copy was kept as ${await keepCopy(p, 'unreadable')}.` };
  return data;
}
async function writeComments(rel, data) {
  const p = await sidecar(rel);
  await fsp.mkdir(path.dirname(p), { recursive: true });
  const { notice, otherView, ...stored } = data; // panel-only fields, not stored
  const text = JSON.stringify(stored, null, 2);
  ownWrites.set(p, text);
  await fsp.writeFile(p + '.tmp', text);
  await fsp.rename(p + '.tmp', p);
  send('comments:changed', { rel, data });
  return data;
}
function mutate(rel, fn) {
  return withLock('c:' + rel, async () => {
    const data = await readComments(rel);
    await fn(data);
    return writeComments(rel, data);
  });
}

const id = () => crypto.randomBytes(6).toString('hex');
const now = () => new Date().toISOString();
const snapDir = (rel) => path.join(SNAP_ROOT(), crypto.createHash('sha1').update(abs(rel)).digest('hex').slice(0, 12));

// ---------------------------------------------------------------- claude sessions (Learn: review with --resume)

const PROJECTS_DIR = path.join(os.homedir(), '.claude', 'projects');
const projectSlug = (dir) => dir.replace(/[^a-zA-Z0-9]/g, '-');
const sessionCache = new Map();

async function sessionInfo(file) {
  const st = await fsp.stat(file);
  const hit = sessionCache.get(file);
  if (hit && hit.mtimeMs === st.mtimeMs) return hit.info;
  let cwd = null, first = null, last = null, turns = 0;
  const text = await fsp.readFile(file, 'utf8');
  for (const line of text.split('\n')) {
    if (!line) continue;
    let o; try { o = JSON.parse(line); } catch { continue; }
    cwd = cwd || o.cwd;
    const m = o.message;
    if (!m || typeof m !== 'object') continue;
    if (m.usage) last = m.usage;
    if (o.type === 'user' && !o.isMeta) {
      const c = typeof m.content === 'string' ? m.content : Array.isArray(m.content) ? (m.content.find((x) => x.type === 'text') || {}).text : null;
      if (c && !c.startsWith('<')) { turns++; if (!first) first = c; }
    }
  }
  const u = last || {};
  const info = {
    id: path.basename(file, '.jsonl'), cwd, mtime: st.mtimeMs, turns,
    first: (first || '(untitled)').replace(/\s+/g, ' ').slice(0, 140),
    tokens: (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0),
  };
  sessionCache.set(file, { mtimeMs: st.mtimeMs, info });
  return info;
}

async function listSessions(rel) {
  const out = [];
  for (const d of [...new Set([topicCwd(rel), vault])]) {
    const pdir = path.join(PROJECTS_DIR, projectSlug(d));
    let names = [];
    try { names = (await fsp.readdir(pdir)).filter((n) => n.endsWith('.jsonl')); } catch {}
    for (const n of names) {
      try {
        const info = await sessionInfo(path.join(pdir, n));
        if (info.turns) out.push({ ...info, cwd: info.cwd || d, scope: d === vault ? 'vault' : 'topic' });
      } catch {}
    }
  }
  return out.sort((a, b) => b.mtime - a.mtime);
}

const getBinding = (rel) => (loadConfig().bindings || {})[topicCwd(rel)] || null;
async function setBinding(rel, binding) {
  updateConfig((c) => {
    c.bindings = c.bindings || {};
    if (binding) c.bindings[topicCwd(rel)] = binding; else delete c.bindings[topicCwd(rel)];
  });
  return describeBinding(rel);
}
async function describeBinding(rel) {
  const b = getBinding(rel);
  if (!b) return null;
  const file = path.join(PROJECTS_DIR, projectSlug(b.cwd), b.sessionId + '.jsonl');
  try { return { ...b, ...(await sessionInfo(file)), missing: false }; }
  catch { return { ...b, missing: true }; }
}

// ---------------------------------------------------------------- claude runner

function findClaude() {
  for (const c of [path.join(os.homedir(), '.local', 'bin', 'claude'), '/opt/homebrew/bin/claude', '/usr/local/bin/claude']) {
    if (fs.existsSync(c)) return c;
  }
  try {
    // GUI apps on macOS do not inherit the shell PATH; ask a login shell.
    return execFileSync(process.env.SHELL || '/bin/zsh', ['-lc', 'command -v claude'], { encoding: 'utf8' }).trim() || null;
  } catch { return null; }
}
function needClaude() {
  if (!claudeBin) claudeBin = findClaude();
  if (!claudeBin) throw new Error('claude CLI not found. Make sure Claude Code is installed.');
}

const replySchema = (withEdits) => JSON.stringify({
  type: 'object',
  properties: {
    replies: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          reply: { type: 'string' },
          ...(withEdits ? {
            edits: {
              type: 'array',
              items: { type: 'object', properties: { find: { type: 'string' }, replace: { type: 'string' } }, required: ['find', 'replace'] },
            },
          } : {}),
        },
        required: ['id', 'reply'],
      },
    },
  },
  required: ['replies'],
});

const conversation = (t, me) => t.messages.map((m) => ({
  from: m.role === 'user' ? me : 'you',
  text: m.text,
  ...(m.edits?.length ? { your_suggested_edits: m.edits.map((e) => ({ find: e.find, replace: e.replace, status: e.status })) } : {}),
}));

const EDIT_RULES = (file, when) => `- Do NOT edit any file. To propose changes, return them in "edits": each edit is {find, replace}, where "find" is an exact, verbatim substring of the CURRENT ${file} that occurs exactly once (include enough surrounding text to make it unique, keep it small), and "replace" is its new text. The app writes each edit into the file as soon as you reply; the author sees it as a diff and can undo it.
- ${when} Mention in the reply what the edits do.
- Edits marked "applied" are already in the file; "undone" ones were taken back by the author.`;

const COMMON_RULES = `- Replies render as Markdown with KaTeX: inline $...$, display $$...$$ on its own lines. Tables, code and bold are fine.
- Each thread may contain earlier turns; answer the latest message in that context.
- If asked for a length ("one sentence", "briefly"), obey it strictly. Answer in the language the author writes in.
- Write plain Markdown in the reply string; never backslash-escape quotes.`;

function sourceExcerpt(source, anchor) {
  if (!anchor || !Array.isArray(anchor.lines)) return null;
  const lines = source.split('\n');
  const [s, e] = anchor.lines;
  return lines.slice(Math.max(0, s), Math.min(lines.length, e)).join('\n');
}

// The file's full text, inlined so Claude does not spend a tool round reading it. Huge files fall back to Read.
const INLINE_MAX = 200000;
function fileBlock(source, what = 'file') {
  if (source.length > INLINE_MAX) return `The ${what} is large: Read it (only the parts you need).`;
  return `The ${what}'s full current text is below, between <file> tags. You do not need to Read it again.
<file>
${source}
</file>`;
}

// Documents in a Learn vault: the learner/teacher prompt from md reader (grades, no edits).
function learnDocPrompt(rel, source, threads, resumed) {
  const items = threads.map((t) => ({
    id: t.id,
    quoted_text: t.anchor?.quote || null,
    source_lines: t.anchor?.lines ? `${t.anchor.lines[0] + 1}-${t.anchor.lines[1]}` : null,
    source_excerpt: sourceExcerpt(source, t.anchor),
    ...(t.kind === 'grade' ? { kind: 'grade_answer', question: t.question || null } : {}),
    conversation: t.messages.map((m) => ({ from: m.role === 'user' ? 'learner' : 'you', text: m.text })),
  }));
  const lead = resumed
    ? `You are continuing this session out-of-band. Since your last turn, the learner has been reading in their reader app and left comments on a file. Use everything from this session — what you taught, where they struggled, what you planned next — to answer them. This is a side conversation: do not resume your previous task, and do not update progress.md or any other file.`
    : `You are answering comments the learner left while reading a Markdown file in their reader app.`;
  return `${lead}

File: ${abs(rel)}
(Path relative to the vault: ${rel}. Read anything else in the topic folder you need for context.)
${fileBlock(source)}

How this app works — these rules override any in-file "@claude" answering convention from CLAUDE.md files:
- Comments live in a sidecar store, shown as threads in a side panel next to the highlighted passage. Your reply is placed into that thread.
- Do NOT edit the Markdown file or any other file. Do not write [!claude] callouts, ❓ headings, or @claude markers. Just return the reply text.
- Replies render as Markdown with KaTeX: inline $...$, display $$...$$ on its own lines. Tables, code, bold are fine. Keep the topic's KaTeX conventions.
- Apply the topic's teaching rules (CLAUDE.md, ../_meta/protocol.md, ../_meta/cross_topic_rules.md) for tone, grading marks, and depth, where they are about content rather than file placement.
- A question is often a defect report on the exposition. If the surrounding text is wrong or unclear, say so plainly in the reply and propose the corrected wording.
- Each thread may contain earlier turns; answer the latest learner message in that context.
- If the learner asks for a length ("one sentence", "2 sentences", "briefly"), obey it strictly.
- Write plain Markdown in the reply string; never backslash-escape quotes.
- Threads with kind "grade_answer" are the learner asking you to grade their answer to a probe/self-check question. quoted_text is their current answer; question is the prompt it answers; source_excerpt also contains the grade currently under the answer, if any. The app writes your reply into the file as a [!claude] callout under the answer, so return only the callout's body (no "> " prefixes, no [!claude] marker).
  - When the latest learner message asks for a grade (first time, or "I revised my answer…"): your reply REPLACES the existing grade. Grade the current answer afresh, standalone: verdict mark first (✓ / ~ / ✗), then what is right, what is wrong or missing, and the corrected answer or an interview-ready phrasing where useful.
  - Otherwise the latest learner message is a follow-up about the grade: answer just that question. Your reply is APPENDED under their question inside the same callout, so don't repeat the grade.
- Several threads in one batch may share a misunderstanding — it is fine to point to another thread's answer, but every thread must get its own reply.

Threads to answer (JSON):
${JSON.stringify(items, null, 2)}

Return one reply per thread id.`;
}

// Documents anywhere else: a reader/author prompt with suggested edits.
function docPrompt(rel, source, threads) {
  const items = threads.map((t) => ({
    id: t.id,
    quoted_text: t.anchor?.quote || null,
    source_lines: t.anchor?.lines ? `${t.anchor.lines[0] + 1}-${t.anchor.lines[1]}` : null,
    source_excerpt: sourceExcerpt(source, t.anchor),
    conversation: conversation(t, 'author'),
  }));
  return `You are answering comments left on a Markdown document in Vermilion, a reader app. The person commenting is reading the document and may also be its author.

File: ${abs(rel)}
${fileBlock(source)}
Read anything near it you need for context (related notes, data, code).

How this app works:
- Each comment is a thread in a side panel next to the highlighted passage. Your reply goes into that thread.
${EDIT_RULES('file', 'Most comments are questions: just answer them, and leave "edits" empty. Propose edits only when the person explicitly asks for a change to the text (rewrite, fix, shorten, add...).')}
${COMMON_RULES}

Threads to answer (JSON):
${JSON.stringify(items, null, 2)}

Return one reply per thread id.`;
}

const SYNTAX_PRIMER = `The deck uses a Slidev-compatible Markdown subset, rendered by this app:
- Slides are separated by a line containing only \`---\`. The YAML block at the very top is the headmatter (deck config + first slide's frontmatter). A slide may start with its own frontmatter: \`---\\nlayout: two-cols\\nclass: text-center\\n---\`.
- Layouts (frontmatter \`layout:\`): default, cover, intro, center, section, statement, fact, quote, end, full, two-cols (\`::right::\` starts the right column), two-cols-header (\`::left::\` / \`::right::\` after the header), image (\`image:\`), image-left / image-right (\`image:\` + content). \`background:\` sets a colour or image; \`class:\` adds CSS classes.
- Speaker notes are the HTML comment(s) at the end of a slide: \`<!-- notes -->\`.
- KaTeX math ($...$, $$...$$), fenced code with highlighting, tables, raw HTML. \`<v-click>…</v-click>\`, \`<v-clicks>\` and \`v-click\` attributes reveal content step by step when presenting.
- Images: \`/x.png\` means <deck folder>/public/x.png; other relative paths are relative to the deck file.
- Utility classes available: text-left/center/right, text-sm/lg/xl/2xl, opacity-50/75, grid-cols-2/3 (with class "grid"), gap-4, mt-4/mb-4, small, muted.`;

async function deckPrompt(rel, source, threads, where) {
  const D = await deckLib();
  const parsed = D.parseDeck(source);
  const lines = source.split('\n');
  const items = threads.map((t) => {
    const a = t.anchor || {};
    const si = Number.isInteger(where?.[t.id]) ? where[t.id] : a.slide;
    const s = parsed.slides[si] || null;
    const from = s ? (s.fmLines ? s.fmLines[0] : s.start) : null;
    const target = a.type === 'image'
      ? { type: 'image', image_src: a.src, image_file: a.file || null, alt: a.alt || null }
      : a.type === 'slide' ? { type: 'whole_slide' }
        : { type: 'text', quoted_text: a.quote, in_speaker_notes: !!a.inNotes };
    return {
      id: t.id,
      slide_number: s ? si + 1 : null,
      slide_source_lines: s ? `${from + 1}-${s.end}` : null,
      slide_source: s ? lines.slice(from, s.end).join('\n') : null,
      target,
      slide_snapshot_png: t.snapshot && fs.existsSync(t.snapshot) ? t.snapshot : null,
      conversation: conversation(t, 'author'),
    };
  });
  return `You are reviewing a slide deck with its author. They left comments on slides in their slide app; answer each one.

Deck file: ${abs(rel)}  (${parsed.slides.length} slides)
${fileBlock(source, 'deck file')}
Read anything near it you need (images, data, related notes). A slide_snapshot_png, when given, is a screenshot of the slide as rendered at the time of the comment: Read it to see the layout.

${SYNTAX_PRIMER}

How this app works:
- Your reply goes into the comment thread next to the slide.
${EDIT_RULES('deck file', 'Propose edits when the author asks for a change, or when the comment points at a clear defect (typo, wrong fact, broken layout, overflowing slide). Otherwise just answer.')} To insert a new slide, "find" an existing line next to it and include it in "replace".
- Slides are 980x552 px. If content will overflow, say so and propose a split or trim.
${COMMON_RULES}

Threads (JSON):
${JSON.stringify(items, null, 2)}

Return one reply per thread id.`;
}

function claudeArgs(rel, binding, schema, extraDirs = []) {
  const args = ['-p', '--output-format', 'json', '--json-schema', schema,
    // --tools limits which tool definitions are sent at all (--allowedTools alone only gates permission);
    // no MCP servers or skills. Together these cut the fixed per-call context from ~38k to ~6k tokens.
    '--tools', 'Read,Grep,Glob', '--allowedTools', 'Read', 'Grep', 'Glob', '--strict-mcp-config', '--disable-slash-commands',
    '--permission-mode', 'dontAsk', '--add-dir', vault];
  for (const d of extraDirs) args.push('--add-dir', d);
  let cwd = topicCwd(rel);
  if (binding) {
    // --resume looks the session up under the project dir of its original cwd.
    cwd = binding.cwd;
    args.push('--resume', binding.sessionId);
    if (binding.mode === 'continue') args.push('--add-dir', topicCwd(rel));
    else args.push('--fork-session', '--no-session-persistence');
  } else {
    args.push('--no-session-persistence');
  }
  return { args, cwd };
}

// Spawn claude -p, feed the prompt on stdin, resolve with { result, usage } or { error }.
function runClaude(runKey, { args, cwd }, prompt) {
  return new Promise((resolve) => {
    const child = spawn(claudeBin, args, {
      cwd,
      env: { ...process.env, PATH: `${path.dirname(claudeBin)}:/opt/homebrew/bin:/usr/local/bin:${process.env.PATH || ''}` },
    });
    running.set(runKey, child);
    let out = '', err = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.stdin.end(prompt);
    const done = (x) => { running.delete(runKey); resolve(x); };
    child.on('error', (e) => done({ error: 'Could not start claude: ' + e.message }));
    child.on('close', (code) => {
      if (code === null) return done({ error: 'Cancelled' });
      try {
        const res = JSON.parse(out);
        if (res.is_error) return done({ error: res.result || 'Claude returned an error' });
        const u = res.usage || {};
        done({
          result: res.structured_output || JSON.parse(res.result),
          usage: { cost: res.total_cost_usd, cacheWrite: u.cache_creation_input_tokens, cacheRead: u.cache_read_input_tokens },
        });
      } catch (e) {
        done({ error: `claude exited with code ${code}: ${(err || out).slice(-500) || e.message}` });
      }
    });
  });
}

const unescape = (s) => (s || '').replace(/\\"/g, '"');

async function askClaude(rel, threadIds, where) {
  needClaude();
  let targets = [];
  await mutate(rel, (data) => {
    targets = data.threads.filter((t) => (threadIds ? threadIds.includes(t.id) : true) &&
      !t.resolved && (t.status === 'pending' || t.status === 'error') && t.messages.at(-1)?.role === 'user');
    for (const t of targets) { t.status = 'running'; delete t.error; }
  });
  if (!targets.length) return { answered: 0 };

  const kind = kindCache.get(rel) || await kindOf(rel);
  const learn = kind === 'doc' && isLearn();
  const source = await fsp.readFile(abs(rel), 'utf8').catch(() => '');
  const ids = targets.map((t) => t.id);
  const runKey = rel + '#' + ids.join(',');
  // Comments are always answered by a fresh session; session history is only used by Learn's review.
  const res = kind === 'slides'
    ? await runClaude(runKey, claudeArgs(rel, null, replySchema(true), [path.dirname(abs(rel)), snapDir(rel)]), await deckPrompt(rel, source, targets, where))
    : learn
      ? await runClaude(runKey, claudeArgs(rel, null, replySchema(false)), learnDocPrompt(rel, source, targets, false))
      : await runClaude(runKey, claudeArgs(rel, null, replySchema(true), [path.dirname(abs(rel))]), docPrompt(rel, source, targets));

  const replies = res.result ? res.result.replies || [] : null;
  const usage = res.usage ? { ...res.usage, batch: ids.length } : null;
  // Learn grades live in the Markdown file, as a [!claude] callout under the answer.
  // Write them before the thread flips to answered, so the UI never shows a gap.
  const unwritable = replies && learn ? await writeGradesToFile(rel, targets, replies) : [];
  const toApply = []; // [threadId, msgId]: Claude's edits go straight into the file
  await mutate(rel, (data) => {
    for (const t of data.threads) {
      if (!ids.includes(t.id) || t.status !== 'running') continue;
      const r = replies && replies.find((x) => x.id === t.id);
      if (r) {
        const edits = (r.edits || []).filter((e) => e.find && e.find !== e.replace)
          .map((e) => ({ find: e.find, replace: e.replace, status: 'proposed' }));
        const msg = { id: id(), role: 'claude', text: unescape(r.reply), ts: now(), usage: usage || undefined, ...(edits.length ? { edits } : {}) };
        t.messages.push(msg);
        if (edits.length) toApply.push([t.id, msg.id]);
        t.status = 'answered';
        if (unwritable.includes(t.id)) { t.status = 'error'; t.error = 'Grading finished, but the question is no longer in the file (was it edited?), so nothing was written. Retry grades against the current question.'; }
      } else {
        t.status = 'error';
        t.error = res.error || 'Claude returned no reply for this thread';
      }
    }
  });
  for (const [tid, mid] of toApply) await applyEdits(rel, tid, mid, null);
  return { answered: replies ? replies.length : 0, error: res.error || null };
}

async function writeGradesToFile(rel, targets, replies) {
  const grades = targets.filter((t) => t.kind === 'grade' && replies.some((r) => r.id === t.id));
  if (!grades.length) return [];
  const A = await answers();
  const failed = [];
  await withLock('md:' + rel, async () => {
    let src = await fsp.readFile(abs(rel), 'utf8');
    for (const t of grades) {
      const asked = t.messages.at(-1); // the learner message this reply answers
      const text = unescape(replies.find((r) => r.id === t.id).reply);
      const slots = A.findSlots(src);
      const slot = slots.find((x) => A.slotKey(x) === t.slot) || slots.find((x) => x.question === t.question);
      if (!slot || !asked) { failed.push(t.id); continue; }
      const mode = A.isGradeRequest(asked) ? 'replace' : 'append';
      src = A.writeGrade(src, slot, { mode, text, question: asked.text });
    }
    await fsp.writeFile(abs(rel), src);
  });
  return failed;
}

// ---------------------------------------------------------------- suggested edits

function count(hay, needle) {
  let n = 0;
  for (let i = hay.indexOf(needle); i !== -1; i = hay.indexOf(needle, i + 1)) n++;
  return n;
}

// If the file is open in the editor, the renderer makes the change there (keeping unsaved typing)
// and saves; otherwise null and we edit the file on disk.
async function editInOpenEditor(rel, pairs) {
  if (!live() || !pairs.length) return null;
  try { return await win.webContents.executeJavaScript(`window.__editInEditor ? window.__editInEditor(${JSON.stringify(rel)}, ${JSON.stringify(pairs)}) : null`); }
  catch { return null; }
}
const findEdit = (d, threadId, msgId) => d.threads.find((t) => t.id === threadId)?.messages.find((x) => x.id === msgId);

// Apply one suggested edit (or all proposed edits of a message when editIdx is null).
async function applyEdits(rel, threadId, msgId, editIdx) {
  const result = { applied: 0, failed: 0 };
  const m0 = findEdit(await readComments(rel), threadId, msgId);
  const todo = (m0?.edits || []).map((e, i) => [e, i]).filter(([e, i]) => (editIdx == null || i === editIdx) && e.status !== 'applied');
  const viaEditor = await editInOpenEditor(rel, todo.map(([e]) => ({ find: e.find, replace: e.replace })));
  if (viaEditor) {
    await mutate(rel, (d) => {
      const m = findEdit(d, threadId, msgId);
      todo.forEach(([, i], k) => {
        const e = m?.edits?.[i]; if (!e) return;
        if (viaEditor[k]) { e.status = 'applied'; e.appliedAt = now(); delete e.error; result.applied++; }
        else { e.status = 'failed'; e.error = 'The text to replace is not in the file exactly once (it may have changed)'; result.failed++; }
      });
    });
    return result;
  }
  await withLock('md:' + rel, async () => {
    let src = await fsp.readFile(abs(rel), 'utf8');
    await mutate(rel, (d) => {
      const m = d.threads.find((t) => t.id === threadId)?.messages.find((x) => x.id === msgId);
      if (!m?.edits) return;
      m.edits.forEach((e, i) => {
        if (editIdx != null && i !== editIdx) return;
        if (e.status === 'applied') return;
        const n = count(src, e.find);
        if (n === 1) {
          src = src.replace(e.find, () => e.replace);
          e.status = 'applied'; e.appliedAt = now(); delete e.error; result.applied++;
        } else {
          e.status = 'failed';
          e.error = n === 0 ? 'The text to replace is not in the file (it may already have changed)' : `The text to replace occurs ${n} times in the file, so it is unclear which one to change`;
          result.failed++;
        }
      });
    });
    if (result.applied) await fsp.writeFile(abs(rel), src);
  });
  return result;
}

// Take an applied edit back: its replacement must still be in the file, exactly once.
async function undoEdit(rel, threadId, msgId, editIdx) {
  let error = null;
  const e0 = findEdit(await readComments(rel), threadId, msgId)?.edits?.[editIdx];
  if (e0?.status === 'applied') {
    const viaEditor = await editInOpenEditor(rel, [{ find: e0.replace, replace: e0.find }]);
    if (viaEditor) {
      if (!viaEditor[0]) return { error: 'The edited text has changed since, so it cannot be undone automatically' };
      await mutate(rel, (d) => { const e = findEdit(d, threadId, msgId)?.edits?.[editIdx]; if (e) { e.status = 'undone'; e.undoneAt = now(); } });
      return { error: null };
    }
  }
  await withLock('md:' + rel, async () => {
    let src = await fsp.readFile(abs(rel), 'utf8');
    let changed = false;
    await mutate(rel, (d) => {
      const e = d.threads.find((t) => t.id === threadId)?.messages.find((x) => x.id === msgId)?.edits?.[editIdx];
      if (!e || e.status !== 'applied') return;
      const n = count(src, e.replace);
      if (n !== 1) { error = n === 0 ? 'The edited text has changed since, so it cannot be undone automatically' : 'The edited text now occurs more than once, so it is unclear which one to undo'; return; }
      src = src.replace(e.replace, () => e.find);
      e.status = 'undone'; e.undoneAt = now(); delete e.error; changed = true;
    });
    if (changed) await fsp.writeFile(abs(rel), src);
  });
  return { error };
}

function setEditStatus(rel, threadId, msgId, editIdx, status) {
  return mutate(rel, (d) => {
    const e = d.threads.find((t) => t.id === threadId)?.messages.find((x) => x.id === msgId)?.edits?.[editIdx];
    if (e && e.status !== 'applied') { e.status = status; delete e.error; }
  });
}

// ---------------------------------------------------------------- Learn: document review

const REVIEW_SCHEMA = JSON.stringify({
  type: 'object',
  properties: {
    threads: {
      type: 'array',
      items: {
        type: 'object',
        properties: { id: { type: 'string' }, verdict: { type: 'string', enum: ['correct', 'partial', 'wrong'] }, note: { type: 'string' } },
        required: ['id', 'verdict', 'note'],
      },
    },
    summary: { type: 'string' },
    patterns_entry: { type: 'string' },
  },
  required: ['threads', 'summary', 'patterns_entry'],
});

function buildReviewPrompt(rel, source, threads, resumed) {
  const items = threads.map((t) => ({
    id: t.id,
    resolved: !!t.resolved,
    quoted_text: t.anchor?.quote || null,
    source_lines: t.anchor?.lines ? `${t.anchor.lines[0] + 1}-${t.anchor.lines[1]}` : null,
    conversation: t.messages.map((m) => ({ from: m.role === 'user' ? 'learner' : 'assistant (fresh session, no history)', at: m.ts, text: m.text })),
  }));
  const d0 = new Date();
  const today = `${d0.getFullYear()}-${String(d0.getMonth() + 1).padStart(2, '0')}-${String(d0.getDate()).padStart(2, '0')}`;
  return `${resumed ? 'You are continuing this session out-of-band, to review the learner\'s reading of a file. Use what you know about the learner from this session. Do not resume your previous task.\n\n' : ''}The learner has finished reading a Markdown file in their reader app and left comment threads on it. Each thread was answered by a fresh Claude session that had no history with the learner. Review the whole set.

File: ${abs(rel)}  (vault-relative: ${rel})
${fileBlock(source)}
Also Read the topic's setup.md, progress.md, ../_meta/protocol.md and ../_meta/expression_patterns.md for context.

Do three things:

1. For EVERY thread below (resolved ones too), judge whether the assistant's answers were right:
   - verdict "correct" / "partial" / "wrong";
   - note: one or two sentences. If partial or wrong, give the correction itself, not just a pointer. If the thread shows the learner still misunderstanding after the answer, say that too. Markdown + KaTeX ($...$) allowed.
2. summary: a short Markdown overview for the learner — what the questions reveal about where the exposition or their understanding was weak, and any passage in the file that should be fixed (quote it, propose wording). Be concrete, no filler.
3. patterns_entry: a new entry for the "## Session log" section of ../_meta/expression_patterns.md, in exactly the format the existing entries there use, headed "### ${today} — <topic folder> (reader review: ${path.basename(rel)})". Base it on how the learner asks questions and what kinds of confusion recur across these threads — cite the threads as evidence. Only claim a pattern the evidence supports; say so if it is a single instance. If there is genuinely nothing pattern-worthy, return an empty string.

Write plain Markdown in every string; never backslash-escape quotes.
Do NOT edit any file. The app shows your output to the learner, who decides whether to write the patterns entry.

Threads (JSON):
${JSON.stringify(items, null, 2)}`;
}

async function reviewDoc(rel) {
  needClaude();
  let threads = [];
  await mutate(rel, (d) => {
    threads = d.threads.filter((t) => t.messages.some((m) => m.role === 'claude'));
    if (threads.length) { d.reviewStatus = 'running'; delete d.reviewError; }
  });
  if (!threads.length) return { error: 'No comments have been answered by Claude yet' };
  const binding = await describeBinding(rel);
  const useBinding = binding && !binding.missing ? binding : null;
  const res = await runClaude(rel + '#review', claudeArgs(rel, useBinding, REVIEW_SCHEMA), buildReviewPrompt(rel, await fsp.readFile(abs(rel), 'utf8').catch(() => ''), threads, !!useBinding));
  await mutate(rel, (d) => {
    delete d.reviewStatus;
    if (res.error) { d.reviewError = res.error; return; }
    const ts = now();
    for (const v of res.result.threads || []) {
      const t = d.threads.find((x) => x.id === v.id);
      if (t) t.review = { verdict: v.verdict, note: unescape(v.note), ts };
    }
    d.reviews = d.reviews || [];
    d.reviews.push({
      id: id(), ts, summary: unescape(res.result.summary), patternsEntry: unescape(res.result.patterns_entry),
      threadCount: threads.length, usage: res.usage,
      via: useBinding ? { session: useBinding.sessionId, first: useBinding.first } : null, written: false,
    });
  });
  return { error: res.error || null };
}

// Insert the review's entry at the top of "## Session log" in _meta/expression_patterns.md.
async function writePatterns(rel, reviewId) {
  const file = path.join(vault, '_meta', 'expression_patterns.md');
  let text;
  try { text = await fsp.readFile(file, 'utf8'); } catch { throw new Error('_meta/expression_patterns.md not found'); }
  const data = await readComments(rel);
  const r = (data.reviews || []).find((x) => x.id === reviewId);
  if (!r || !r.patternsEntry.trim()) throw new Error('This review has no pattern entry');
  const lines = text.split('\n');
  const i = lines.findIndex((l) => /^##\s+Session log/i.test(l));
  let insertAt;
  if (i === -1) { lines.push('', '## Session log', ''); insertAt = lines.length; }
  else {
    // Skip the section's blockquote preamble ("> Append one entry ... Newest at top.").
    insertAt = i + 1;
    while (insertAt < lines.length && (lines[insertAt].trim() === '' || lines[insertAt].startsWith('>'))) insertAt++;
  }
  lines.splice(insertAt, 0, r.patternsEntry.trim(), '');
  await fsp.writeFile(file, lines.join('\n'));
  await mutate(rel, (d) => { const x = (d.reviews || []).find((y) => y.id === reviewId); if (x) { x.written = true; x.writtenAt = now(); } });
  return path.relative(vault, file);
}

function cancelClaude(rel) {
  for (const [key, child] of running) if (key.startsWith(rel + '#')) child.kill('SIGTERM');
}

// ---------------------------------------------------------------- watcher

function startWatcher() {
  if (watcher) watcher.close();
  if (!vault) return;
  watcher = chokidar.watch(vault, {
    ignored: (p) => {
      const parts = path.relative(vault, p).split(path.sep);
      return parts.some((s) => s !== COMMENTS_DIR && (IGNORED_DIRS.has(s) || (s.startsWith('.') && s.length > 1)));
    },
    ignoreInitial: true,
    awaitWriteFinish: { stabilityThreshold: 150, pollInterval: 50 },
  });
  const sidecarChanged = (p, fileRel) => {
    fsp.readFile(p, 'utf8').then((text) => {
      if (text === ownWrites.get(p)) return;
      send('comments:changed', { rel: fileRel, data: JSON.parse(text) });
    }).catch(() => {});
  };
  const emit = (kind) => (p) => {
    const rel = toRel(p);
    if (rel.startsWith(COMMENTS_DIR + '/')) {
      // External edits to a document's sidecar (e.g. a Claude session in the terminal).
      if (rel.endsWith('.json') && kind !== 'unlink') sidecarChanged(p, rel.slice(COMMENTS_DIR.length + 1, -5));
      return;
    }
    if (rel.endsWith('.md' + DECK_SIDECAR)) {
      if (kind !== 'unlink') sidecarChanged(p, rel.slice(0, -DECK_SIDECAR.length));
      return;
    }
    send('fs:changed', { kind, rel });
  };
  watcher.on('add', emit('add')).on('change', emit('change')).on('unlink', emit('unlink'))
    .on('addDir', emit('addDir')).on('unlinkDir', emit('unlinkDir'));
}

function setVault(v) {
  vault = v ? path.resolve(v) : null;
  kindCache.clear();
  if (vault) {
    updateConfig((c) => { c.vault = vault; });
    remember('recentVaults', vault);
  }
  startWatcher();
}

// The vault for a file: the current one if it contains it, else the nearest
// ancestor with .obsidian or _meta, else the file's own folder.
function vaultFor(file) {
  if (vault && !path.relative(vault, file).startsWith('..')) return vault;
  for (let d = path.dirname(file); d !== path.dirname(d); d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, '.obsidian')) || fs.existsSync(path.join(d, '_meta'))) return d;
  }
  return path.dirname(file);
}

// ---------------------------------------------------------------- opening files

// 0-based line of the first heading whose text starts with `q` (case-insensitive), else null.
function headingLine(file, q) {
  const want = q.trim().toLowerCase();
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  let fence = false;
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*(```|~~~)/.test(lines[i])) fence = !fence;
    const h = !fence && lines[i].match(/^#{1,6}\s+(.*)$/);
    if (h && h[1].trim().toLowerCase().startsWith(want)) return i;
  }
  return null;
}

let pendingOpen = null; // what the renderer should open once it is up

// Open an absolute file path: switch vault if needed, then hand { vault, rel, line, slide } to the renderer.
async function openPath(target) {
  if (!target || !fs.existsSync(target.file)) return null;
  const v = vaultFor(target.file);
  if (v !== vault) setVault(v);
  const rel = toRel(target.file);
  const kind = await kindOf(rel);
  let line = target.line ?? null, slide = null;
  if (target.heading != null) line = headingLine(target.file, target.heading);
  if (kind === 'slides' && target.line != null) { slide = target.line; line = null; }
  const msg = { vault, rel, line, slide };
  if (live() && !win.webContents.isLoading()) {
    send('app:open', msg);
    if (!TEST) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); app.focus({ steal: true }); }
  } else {
    pendingOpen = msg;
    if (app.isReady() && !live()) createWindow();
  }
  return msg;
}

// A command-line argument: `file.md`, `file.md:N` (line, or slide for a deck; 1-based) or `file.md#Heading start`.
function mdArg(argv, cwd) {
  const a = argv.slice(1).filter((x) => !x.startsWith('-') && /\.md(:\d+|#.*)?$/i.test(x)).at(-1);
  if (!a) return null;
  const m = a.match(/^(.*?\.md)(?::(\d+)|#(.*))?$/i);
  return { file: path.resolve(cwd || process.cwd(), m[1]), line: m[2] ? Number(m[2]) - 1 : null, heading: m[3] ?? null };
}

// ---------------------------------------------------------------- IPC

const handle = (name, fn) => ipcMain.handle(name, async (_e, ...args) => fn(...args));

const SKINS = ['vermilion', 'obsidian'];
const currentSkin = () => (SKINS.includes(loadConfig().skin) ? loadConfig().skin : 'vermilion');
function setSkin(skin) {
  if (!SKINS.includes(skin)) return;
  const cfg = loadConfig(); cfg.skin = skin; saveConfig(cfg);
  send('app:skin', skin);
  buildMenu();
}
handle('claude:status', () => { if (!claudeBin) claudeBin = findClaude(); return !!claudeBin; });
handle('app:info', () => ({ vault, learn: isLearn(), examples: EXAMPLES, skin: currentSkin() }));
handle('app:startFile', () => { const r = pendingOpen; pendingOpen = null; return r; });
handle('vault:choose', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openDirectory'], defaultPath: vault || os.homedir() });
  if (r.canceled || !r.filePaths[0]) return null;
  setVault(r.filePaths[0]);
  return { vault, learn: isLearn() };
});
handle('vault:set', (v) => { if (v && fs.existsSync(v)) setVault(v); return { vault, learn: isLearn() }; });
handle('recent:list', () => {
  const c = loadConfig();
  return {
    files: (c.recentFiles || []).filter((p) => fs.existsSync(p)),
    vaults: (c.recentVaults || []).filter((p) => fs.existsSync(p)),
  };
});
handle('file:openDialog', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'Markdown', extensions: ['md'] }], defaultPath: vault || os.homedir() });
  if (r.canceled || !r.filePaths[0]) return null;
  return openPath({ file: r.filePaths[0] });
});
// line: 0-based document line, or 0-based slide index for a deck (as openPath interprets it).
handle('file:openPath', (p, line) => openPath({ file: p, line: Number.isInteger(line) ? line : null }));
handle('file:newDeck', async () => {
  const r = await dialog.showSaveDialog(win, { defaultPath: path.join(vault || os.homedir(), 'slides.md'), filters: [{ name: 'Markdown', extensions: ['md'] }] });
  if (r.canceled || !r.filePath) return null;
  if (!fs.existsSync(r.filePath)) await fsp.copyFile(path.join(EXAMPLES, 'starter.md'), r.filePath);
  return openPath({ file: r.filePath });
});
handle('file:opened', async (rel) => {
  const file = abs(rel);
  remember('recentFiles', file, 20);
  kindCache.set(rel, await kindOf(rel));
  if (live()) win.setTitle(path.basename(file));
  return kindCache.get(rel);
});
handle('file:kind', (rel) => kindOf(rel));
handle('file:setKind', async (rel, kind) => { await setKind(rel, kind); kindCache.set(rel, kind); return kind; });
handle('fs:tree', () => (vault ? buildTree() : []));
handle('fs:read', (rel) => fsp.readFile(abs(rel), 'utf8'));
handle('fs:write', (rel, content) => withLock('md:' + rel, async () => { await fsp.writeFile(abs(rel), content); return true; }));
handle('fs:search', (q) => search(q));
handle('fs:abs', (rel) => abs(rel));
handle('fs:snippets', async () => {
  if (!vault) return '';
  try {
    const appearance = JSON.parse(await fsp.readFile(path.join(vault, '.obsidian', 'appearance.json'), 'utf8'));
    const css = await Promise.all((appearance.enabledCssSnippets || []).map((n) =>
      fsp.readFile(path.join(vault, '.obsidian', 'snippets', n + '.css'), 'utf8').catch(() => '')));
    return css.join('\n');
  } catch { return ''; }
});
// Right-click on a tree item / breadcrumb: native menu with Reveal in Finder + copy path.
handle('fs:contextMenu', (rel) => {
  const p = abs(rel);
  Menu.buildFromTemplate([
    { label: 'Reveal in Finder', click: () => shell.showItemInFolder(p) },
    { label: 'Copy Full Path', click: () => clipboard.writeText(p) },
    { label: 'Copy Relative Path', click: () => clipboard.writeText(rel) },
  ]).popup({ window: win });
});

// Documents and decks keep separate comment files: tell the panel how many wait in the other view.
async function otherViewCount(rel) {
  const kind = kindCache.get(rel) || await kindOf(rel);
  const other = kind === 'slides' ? 'doc' : 'slides';
  try {
    const d = JSON.parse(await fsp.readFile(sidecarFor(rel, other), 'utf8'));
    const n = Array.isArray(d?.threads) ? d.threads.filter((t) => !t.resolved).length : 0;
    return n ? { kind: other, count: n } : null;
  } catch { return null; }
}
handle('comments:load', async (rel) => ({ ...(await loadComments(rel)), otherView: await otherViewCount(rel) }));
async function loadComments(rel) {
  // Threads left "running" by a quit or crash have no process behind them any more.
  const data = await readComments(rel);
  const liveIds = [...running.keys()].filter((k) => k.startsWith(rel + '#')).flatMap((k) => k.split('#')[1].split(','));
  const stale = data.threads.filter((t) => t.status === 'running' && !liveIds.includes(t.id));
  const staleReview = data.reviewStatus === 'running' && !running.has(rel + '#review');
  if (!stale.length && !staleReview) return data;
  return mutate(rel, (d) => {
    if (staleReview) { delete d.reviewStatus; d.reviewError = 'The previous review was interrupted'; }
    for (const t of d.threads) if (t.status === 'running' && !liveIds.includes(t.id)) { t.status = 'error'; t.error = 'The previous answer was interrupted'; }
  });
}
handle('comments:add', (rel, anchor, text, meta = {}) => mutate(rel, (d) => {
  const extra = meta.kind === 'grade' ? { kind: 'grade', slot: String(meta.slot || ''), question: String(meta.question || '') } : {};
  d.threads.push({
    id: id(), anchor, ...(meta.snapshot ? { snapshot: meta.snapshot } : {}), createdAt: now(), status: 'pending', resolved: false, ...extra,
    messages: [{ id: id(), role: 'user', text, ts: now() }],
  });
}));
handle('comments:reply', (rel, threadId, text) => mutate(rel, (d) => {
  const t = d.threads.find((x) => x.id === threadId);
  if (!t) return;
  t.messages.push({ id: id(), role: 'user', text, ts: now() });
  t.status = 'pending';
  t.resolved = false;
}));
handle('comments:resolve', (rel, threadId, resolved) => mutate(rel, (d) => {
  const t = d.threads.find((x) => x.id === threadId);
  if (t) t.resolved = resolved;
}));
handle('comments:delete', (rel, threadId) => mutate(rel, (d) => { d.threads = d.threads.filter((x) => x.id !== threadId); }));
handle('comments:deleteMessage', (rel, threadId, msgId) => mutate(rel, (d) => {
  const t = d.threads.find((x) => x.id === threadId);
  if (!t) return;
  t.messages = t.messages.filter((m) => m.id !== msgId);
  if (!t.messages.length) d.threads = d.threads.filter((x) => x.id !== threadId);
  else if (t.messages.at(-1).role === 'user' && t.status === 'answered') t.status = 'pending';
}));
handle('comments:updateAnchor', (rel, threadId, anchor) => mutate(rel, (d) => {
  const t = d.threads.find((x) => x.id === threadId);
  if (t) t.anchor = anchor;
}));
// Edit one of your messages, only while Claude has not answered it (and is not answering now).
handle('comments:editMessage', (rel, threadId, msgId, text) => mutate(rel, (d) => {
  const t = d.threads.find((x) => x.id === threadId);
  const i = t ? t.messages.findIndex((m) => m.id === msgId) : -1;
  if (i < 0 || t.status === 'running' || t.messages[i].role !== 'user') return;
  if (t.messages.slice(i + 1).some((m) => m.role === 'claude')) return;
  t.messages[i].text = String(text);
  t.messages[i].editedAt = now();
}));
// Batch form, used when the reader refreshes anchors after the text moved or changed.
handle('comments:updateAnchors', (rel, updates) => mutate(rel, (d) => {
  for (const u of updates || []) { const t = d.threads.find((x) => x.id === u.id); if (t && u.anchor) t.anchor = u.anchor; }
}));
handle('edits:apply', (rel, threadId, msgId, editIdx) => applyEdits(rel, threadId, msgId, editIdx ?? null));
handle('edits:undo', (rel, threadId, msgId, editIdx) => undoEdit(rel, threadId, msgId, editIdx));
handle('edits:reject', (rel, threadId, msgId, editIdx) => setEditStatus(rel, threadId, msgId, editIdx, 'rejected'));
handle('edits:reopen', (rel, threadId, msgId, editIdx) => setEditStatus(rel, threadId, msgId, editIdx, 'proposed'));
handle('sessions:list', (rel) => listSessions(rel));
handle('sessions:binding', (rel) => describeBinding(rel));
handle('sessions:bind', (rel, binding) => setBinding(rel, binding));
handle('claude:ask', (rel, threadIds, where) => askClaude(rel, threadIds || null, where || {}));
handle('claude:review', (rel) => reviewDoc(rel));
handle('claude:writePatterns', (rel, reviewId) => writePatterns(rel, reviewId));
handle('claude:cancel', (rel) => cancelClaude(rel));

// Screenshot of the slide area (CSS px rect in the window) for Claude to look at.
handle('snapshot:save', async (rel, rect) => {
  if (!live()) return null;
  const r = { x: Math.max(0, Math.round(rect.x)), y: Math.max(0, Math.round(rect.y)), width: Math.round(rect.width), height: Math.round(rect.height) };
  if (r.width < 10 || r.height < 10) return null;
  const img = await win.webContents.capturePage(r);
  const dir = snapDir(rel);
  await fsp.mkdir(dir, { recursive: true });
  const file = path.join(dir, `${Date.now()}-${id()}.png`);
  await fsp.writeFile(file, img.toPNG());
  return file;
});
handle('app:pdf', async (rel, size) => {
  const out = process.env.VER_PDF_OUT || process.env.SLD_PDF_OUT;
  const r = out ? { filePath: out } : await dialog.showSaveDialog(win, { defaultPath: abs(rel).replace(/\.md$/i, '.pdf'), filters: [{ name: 'PDF', extensions: ['pdf'] }] });
  if (r.canceled || !r.filePath) return null;
  const data = await win.webContents.printToPDF({
    printBackground: true, preferCSSPageSize: true, margins: { marginType: 'none' },
    pageSize: { width: size.width / 96, height: size.height / 96 },
  });
  await fsp.writeFile(r.filePath, data);
  return r.filePath;
});
// Never in tests: going full screen would show the hidden test window over the user's work.
handle('app:fullscreen', (on) => { if (live() && !TEST) win.setFullScreen(!!on); });
handle('shell:reveal', (rel) => shell.showItemInFolder(abs(rel)));
handle('shell:open', (url) => shell.openExternal(url));

// ---------------------------------------------------------------- window + menu

function createWindow() {
  win = new BrowserWindow({
    width: 1560, height: 960, minWidth: 1000, minHeight: 640,
    titleBarStyle: 'hiddenInset', backgroundColor: '#ffffff', title: 'Vermilion',
    // Test runs (VER_TEST) stay in the background: hidden window, still painted so screenshots work.
    show: !TEST, paintWhenInitiallyHidden: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { e.preventDefault(); if (!url.startsWith('file://')) shell.openExternal(url); });
  win.on('leave-full-screen', () => send('menu', 'fullscreenLeft'));
  win.on('closed', () => { win = null; });
}

function buildMenu() {
  const cmd = (c) => () => send('menu', c);
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { role: 'appMenu' },
    { label: 'File', submenu: [
      { label: 'Open File…', accelerator: 'CmdOrCtrl+O', click: cmd('openFile') },
      { label: 'Open Folder…', accelerator: 'CmdOrCtrl+Shift+O', click: cmd('chooseVault') },
      { label: 'Open Recent…', click: cmd('recent') },
      { label: 'New Deck…', accelerator: 'CmdOrCtrl+N', click: cmd('newDeck') },
      { type: 'separator' },
      { label: 'Quick Switcher', accelerator: 'CmdOrCtrl+P', click: cmd('quickSwitch') },
      { label: 'Full-Text Search', accelerator: 'CmdOrCtrl+Shift+F', click: cmd('search') },
      { type: 'separator' },
      { label: 'Save', accelerator: 'CmdOrCtrl+S', click: cmd('save') },
      { label: 'Export PDF…', accelerator: 'CmdOrCtrl+Shift+E', click: cmd('pdf') },
      { label: 'Reveal in Finder', click: cmd('reveal') },
      { type: 'separator' },
      { label: 'Close Tab', accelerator: 'CmdOrCtrl+W', click: cmd('closeTab') },
      { label: 'Next Tab', accelerator: 'Ctrl+Tab', click: cmd('nextTab') },
      { label: 'Previous Tab', accelerator: 'Ctrl+Shift+Tab', click: cmd('prevTab') },
    ] },
    { role: 'editMenu' },
    { label: 'View', submenu: [
      { label: 'Edit Source', accelerator: 'CmdOrCtrl+E', click: cmd('toggleEdit') },
      { label: 'Present', accelerator: 'CmdOrCtrl+Enter', click: cmd('present') },
      { label: 'View as Document / Slides', click: cmd('toggleKind') },
      { type: 'separator' },
      { label: 'Comment Panel', accelerator: 'CmdOrCtrl+Shift+C', click: cmd('toggleComments') },
      { label: 'Sidebar', accelerator: 'CmdOrCtrl+\\', click: cmd('toggleSidebar') },
      { type: 'separator' },
      { label: 'Theme', submenu: [
        { label: 'Vermilion', type: 'radio', checked: currentSkin() === 'vermilion', click: () => setSkin('vermilion') },
        { label: 'Obsidian', type: 'radio', checked: currentSkin() === 'obsidian', click: () => setSkin('obsidian') },
      ] },
      { type: 'separator' },
      { role: 'reload' }, { role: 'toggleDevTools' }, { type: 'separator' },
      { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' },
    ] },
    { label: 'Comment', submenu: [
      { label: 'Comment on Selection', accelerator: 'CmdOrCtrl+Shift+M', click: cmd('commentSelection') },
      { label: 'Comment on Whole Slide', accelerator: 'CmdOrCtrl+Shift+K', click: cmd('commentSlide') },
      { label: 'Answer All Pending', accelerator: 'CmdOrCtrl+Shift+Enter', click: cmd('askAll') },
    ] },
    { role: 'windowMenu' },
  ]));
}

// ---------------------------------------------------------------- startup

// Files opened from Finder (double-click, Open With, `open -a Vermilion x.md`) arrive as open-file events,
// possibly before the app is ready.
let launchFile = null;
app.on('will-finish-launching', () => {
  app.on('open-file', (e, file) => {
    e.preventDefault();
    if (app.isReady()) openPath({ file });
    else launchFile = file;
  });
});

const gotLock = TEST || app.requestSingleInstanceLock();
if (!gotLock) app.quit();
else app.on('second-instance', (_e, argv, cwd) => openPath(mdArg(argv, cwd)));

app.whenReady().then(async () => {
  if (!gotLock) return;
  ensureExamples();
  if (TEST && process.platform === 'darwin') app.dock.hide(); // no Dock icon or activation during tests
  // Unpackaged (npm start), give the Dock the app's icon instead of Electron's.
  const devIcon = path.join(__dirname, 'build', 'icon.png');
  if (!app.isPackaged && process.platform === 'darwin' && fs.existsSync(devIcon)) app.dock.setIcon(devIcon);
  importLegacyConfig();
  const cfg = loadConfig();
  const envVault = process.env.VER_VAULT || process.env.MDR_VAULT;
  const envFile = process.env.VER_OPEN || process.env.SLD_DECK;
  const cli = mdArg(process.argv) || (launchFile ? { file: launchFile } : null);
  if (envVault && fs.existsSync(envVault)) setVault(envVault);
  else if (cfg.vault && fs.existsSync(cfg.vault)) setVault(cfg.vault);
  else setVault(EXAMPLES);
  claudeBin = findClaude();
  buildMenu();
  if (cli && fs.existsSync(cli.file)) await openPath(cli);
  else if (envFile && fs.existsSync(envFile)) await openPath({ file: path.resolve(envFile) });
  if (!live()) createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('before-quit', () => { for (const c of running.values()) c.kill('SIGTERM'); });
