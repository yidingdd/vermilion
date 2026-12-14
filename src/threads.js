// Comment thread cards and the comment panel header, shared by both views.
import { renderComment } from './markdown.js';
import { api, $, h, S, flash, fmtTime, composer } from './ui.js';

export const threadStatus = (t) => (t.resolved ? 'resolved' : t.status);
export const pendingThreads = () => S.comments.threads.filter((t) => !t.resolved && (t.status === 'pending' || t.status === 'error'));

// "To do": waiting to be asked, failed, or holding a suggested edit nobody has applied or ignored yet.
const openEdits = (t) => t.messages.reduce((n, m) => n + (m.edits || []).filter((e) => e.status === 'proposed' || e.status === 'failed').length, 0);
export const needsAction = (t) => !t.resolved && (t.status === 'pending' || t.status === 'error' || openEdits(t) > 0 || !!S.orphans?.has(t.id) || isUnread(t));

// Unread: Claude answered after you last opened the card. Kept per file in localStorage.
const seenKey = () => `seen:${S.vault}/${S.rel}`;
const lastClaudeTs = (t) => [...t.messages].reverse().find((m) => m.role === 'claude')?.ts || null;
let seen = {};
export function initSeen() {
  const raw = localStorage.getItem(seenKey());
  seen = raw ? JSON.parse(raw) : {};
  if (!raw) { // first time this file is opened here: nothing counts as new
    for (const t of S.comments.threads) { const ts = lastClaudeTs(t); if (ts) seen[t.id] = ts; }
    localStorage.setItem(seenKey(), JSON.stringify(seen));
  }
}
export function markSeen(id) {
  const t = S.comments.threads.find((x) => x.id === id);
  const ts = t && lastClaudeTs(t);
  if (!ts || seen[id] === ts) return;
  seen[id] = ts;
  localStorage.setItem(seenKey(), JSON.stringify(seen));
}
export const isUnread = (t) => { const ts = lastClaudeTs(t); return !t.resolved && !!ts && (!seen[t.id] || seen[t.id] < ts); };

// Which threads the panel lists: the resolved drawer, or open threads under the current filter.
export function panelThreads(threads) {
  if (S.showResolved) return threads.filter((t) => t.resolved);
  const open = threads.filter((t) => !t.resolved);
  return S.filter === 'todo' ? open.filter(needsAction) : open;
}

// Monochrome line icons (currentColor), so card actions don't look like emoji stickers.
const svg = (d) => `<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const ICON = {
  check: svg('<path d="M3.5 8.5l3 3 6-7"/>'),
  trash: svg('<path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5"/>'),
  clip: svg('<path d="M10.5 5.5l-4.6 4.6a1.4 1.4 0 002 2l5-5a2.8 2.8 0 00-4-4l-5 5a4.2 4.2 0 006 6l4-4"/>'),
};
const STATUS_LABEL = { pending: 'Pending', running: 'Claude is answering…', answered: 'Answered', error: 'Error', resolved: 'Resolved' };
const EDIT_LABEL = { proposed: 'Edit', applied: 'Applied', undone: 'Undone', rejected: 'Ignored', failed: 'Could not apply' };
const VERDICT = { correct: 'Review ✓', partial: 'Review ~', wrong: 'Review ✗' };

// Line diff of one edit: shared leading/trailing lines are context.
function diffView(e) {
  const a = e.find.split('\n'), b = e.replace.split('\n');
  let p = 0; while (p < a.length && p < b.length && a[p] === b[p]) p++;
  let s = 0; while (s < a.length - p && s < b.length - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
  const rows = [];
  const ctx = (l) => rows.push(h('div', { class: 'd ctx' }, l || ' '));
  a.slice(Math.max(0, p - 2), p).forEach(ctx);
  a.slice(p, a.length - s).forEach((l) => rows.push(h('div', { class: 'd del' }, l || ' ')));
  b.slice(p, b.length - s).forEach((l) => rows.push(h('div', { class: 'd add' }, l || ' ')));
  a.slice(a.length - s, a.length - s + 2).forEach(ctx);
  return h('div', { class: 'diff' }, rows);
}

function editsView(t, m) {
  const rel = S.rel;
  const open = m.edits.filter((e) => e.status === 'proposed' || e.status === 'failed').length;
  return h('div', { class: 'edits' },
    m.edits.map((e, i) => h('div', { class: `edit e-${e.status}` },
      h('div', { class: 'edit-head' },
        h('span', { class: 'edit-label' }, `${EDIT_LABEL[e.status] || e.status}${m.edits.length > 1 ? ` ${i + 1}` : ''}`),
        h('span', { class: 'spacer' }),
        e.status === 'applied'
          ? h('button', { class: 'small', onclick: async () => { const r = await api.edits.undo(rel, t.id, m.id, i); if (r?.error) flash(r.error); } }, 'Undo')
          : e.status === 'failed'
            ? h('button', { class: 'small', onclick: async () => { const r = await api.edits.apply(rel, t.id, m.id, i); if (r.failed) flash('Still could not apply it; see the card'); } }, 'Retry')
            : e.status === 'proposed' || e.status === 'undone' || e.status === 'rejected'
              ? h('button', { class: 'small ghost', onclick: async () => { const r = await api.edits.apply(rel, t.id, m.id, i); if (r.failed) flash('Could not apply it; see the card'); } }, e.status === 'proposed' ? 'Apply' : 'Apply again')
              : null),
      e.error ? h('div', { class: 'error' }, e.error) : null,
      diffView(e))),
    null);
}

function editsChip(m) {
  const open = m.edits.filter((e) => e.status === 'proposed' || e.status === 'failed').length;
  const label = open ? `✎ ${open} edit${open > 1 ? 's' : ''} to check` : `✎ ${m.edits.length} edit${m.edits.length > 1 ? 's' : ''} · ${EDIT_LABEL[m.edits[0].status] || ''}`;
  return h('div', { class: `edits-chip${open ? ' open' : ''}` }, label);
}

function costBadge(u) {
  if (!u || u.cost == null) return null;
  // md reader stored the batch total + batch size; slide reader stored a per-thread cost.
  const per = u.batch ? u.cost / u.batch : u.cost;
  const title = (u.batch ? `Cache write ${u.cacheWrite ?? '?'} · cache read ${u.cacheRead ?? '?'} · ${u.batch} in this batch ` : '') + '(list price; not what a subscription is actually charged)';
  return h('span', { class: 'cost', title }, '$' + per.toFixed(2));
}

// opts: { orphan, anchorView(anchor) -> Node, onClick(thread), ask(ids) }
export function threadCard(t, opts) {
  const rel = S.rel;
  const st = threadStatus(t);
  if (t.id === S.activeThread) markSeen(t.id); // an open card is a read card
  const unread = isUnread(t);
  // Collapsed: the question and Claude's latest answer, clipped; the rest folds into "N more".
  const collapsed = !!opts.collapsed;
  let shown = t.messages;
  if (collapsed && t.messages.length > 2) {
    const lastClaude = [...t.messages].reverse().find((m) => m.role === 'claude');
    shown = [t.messages[0], lastClaude].filter((m, i, a) => m && a.indexOf(m) === i);
  }
  const hidden = t.messages.length - shown.length;
  // Your message can be edited until Claude answers it.
  const editable = (m) => m.role === 'user' && st !== 'running' && !t.resolved
    && !t.messages.slice(t.messages.indexOf(m) + 1).some((x) => x.role === 'claude');
  const startEdit = (m, e) => {
    const body = e.target.closest('.msg').querySelector('.msg-body');
    const box = composer({
      value: m.text, autofocus: true, hint: 'Enter to save · Esc to cancel',
      onSubmit: (v) => api.comments.editMessage(rel, t.id, m.id, v),
      onCancel: () => box.replaceWith(body),
    });
    body.replaceWith(box);
  };
  const msgs = shown.map((m) => h('div', { class: `msg ${m.role}` },
    h('div', { class: 'msg-head' },
      h('span', { class: 'who' }, m.role === 'user' ? 'Me' : 'Claude'),
      h('span', { class: 'when' }, fmtTime(m.ts)),
      m.editedAt ? h('span', { class: 'edited', title: 'Edited ' + fmtTime(m.editedAt) }, 'edited') : null,
      costBadge(m.usage),
      editable(m) ? h('button', { class: 'icon edit-msg', title: 'Edit (until Claude answers)', onclick: (e) => startEdit(m, e) }, '✎') : null,
      h('button', { class: 'icon', title: 'Delete this message', onclick: () => api.comments.removeMessage(rel, t.id, m.id) }, '×')),
    h('div', { class: 'msg-body markdown-rendered', html: renderComment(m.text) }),
    m.edits?.length ? (collapsed ? editsChip(m) : editsView(t, m)) : null));
  if (hidden > 0) msgs.splice(1, 0, h('div', { class: 'more-replies' }, `${hidden} more ${hidden === 1 ? 'reply' : 'replies'}`));

  const actions = [];
  if (st === 'pending' || st === 'error') actions.push(h('button', { class: 'primary small', onclick: () => opts.ask([t.id]) }, st === 'error' ? 'Retry' : 'Ask now'));
  if (st === 'running') actions.push(h('span', { class: 'spinner' }), h('button', { class: 'small', onclick: () => api.cancel(rel) }, 'Cancel'));

  return h('div', {
    class: `thread status-${st}${t.id === S.activeThread ? ' active' : ''}${collapsed ? ' collapsed' : ''}${opts.orphan ? ' orphan' : ''}${S.reattach === t.id ? ' reattaching' : ''}${unread ? ' unread' : ''}`, 'data-id': t.id,
    onclick: (e) => { if (!e.target.closest('button, textarea, a, .diff')) opts.onClick(t); },
  },
  unread ? h('span', { class: 'unread-dot', title: 'New reply' }) : null,
  h('div', { class: `thread-head${(st === 'answered' || st === 'resolved') && t.kind !== 'grade' && !opts.orphan ? ' bare' : ''}` },
    st === 'answered' || st === 'resolved' ? null : h('span', { class: `badge ${st}` }, STATUS_LABEL[st]),
    t.kind === 'grade' ? h('span', { class: 'badge grade', title: t.question || '' }, 'Grade · question changed') : null,
    opts.orphan ? h('span', { class: 'badge orphan', title: 'The original text has changed and cannot be found' }, 'Text changed') : null,
    h('span', { class: 'spacer' }),
    opts.reattach && !opts.orphan && !collapsed ? h('button', { class: 'icon', title: 'Point this comment at different text', onclick: () => opts.reattach(t), html: ICON.clip }) : null,
    t.resolved
      ? h('button', { class: 'small reopen', title: 'Reopen this comment', onclick: () => api.comments.resolve(rel, t.id, false) }, 'Reopen')
      : h('button', { class: `icon resolve${st === 'answered' ? ' ready' : ''}`, title: 'Resolve (hides it in the Resolved list)', onclick: () => api.comments.resolve(rel, t.id, true), html: ICON.check }),
    h('button', { class: 'icon trash', title: 'Delete whole thread', onclick: () => { if (confirm('Delete this comment thread?')) api.comments.remove(rel, t.id); }, html: ICON.trash })),
  opts.anchorView(t.anchor),
  S.reattach === t.id
    ? h('div', { class: 'reattach-note' }, 'Select the text this comment should point to, then click “📎 Attach here”. ', h('button', { class: 'small', onclick: () => opts.cancelReattach?.() }, 'Cancel'))
    : opts.orphan && opts.reattach ? h('div', { class: 'reattach-note' }, 'The text this comment was on has changed or been removed. ', h('button', { class: 'small', onclick: () => opts.reattach(t) }, 'Re-attach…')) : null,
  msgs,
  t.error ? h('div', { class: 'error' }, t.error) : null,
  actions.length ? h('div', { class: 'actions' }, actions) : null,
  t.review && !collapsed ? h('div', { class: `review-note v-${t.review.verdict}` },
    h('span', { class: 'rv' }, VERDICT[t.review.verdict] || t.review.verdict),
    h('div', { class: 'markdown-rendered', html: renderComment(t.review.note) })) : null,
  !collapsed && st !== 'running' && !t.resolved ? composer({ placeholder: 'Follow up…', onSubmit: async (v) => { await api.comments.reply(rel, t.id, v); if (S.replyMode === 'instant') opts.ask([t.id]); } }) : null);
}

// Panel header + top bar counters. Grade threads (Learn) are not listed in the panel.
export function renderPanelChrome() {
  const note = $('#panel-notice');
  if (note) {
    const ov = S.comments.otherView;
    const other = ov ? h('div', { class: 'other-view' }, `${ov.count} open comment${ov.count > 1 ? 's' : ''} in the ${ov.kind === 'slides' ? 'slide' : 'document'} view. `,
      h('button', { class: 'small', onclick: () => document.dispatchEvent(new CustomEvent('ver:toggleKind')) }, ov.kind === 'slides' ? 'View as slides' : 'View as document')) : null;
    const noClaude = S.noClaude ? h('div', { class: 'no-claude' }, 'Claude Code was not found, so comments cannot be answered yet. Install it (claude.com/claude-code), run ', h('code', {}, 'claude'), ' once in a terminal to sign in, then restart Vermilion.') : null;
    note.replaceChildren(...[noClaude, S.comments.notice ? h('div', {}, S.comments.notice) : null, other].filter(Boolean));
    note.hidden = !note.childNodes.length;
  }
  const pend = pendingThreads().length;
  const askAll = $('#ask-all');
  askAll.textContent = pend ? `Answer all pending (${pend})` : 'Answer all pending';
  askAll.disabled = !pend;
  const runningN = S.comments.threads.filter((t) => t.status === 'running').length;
  const status = $('#status');
  status.textContent = runningN ? `Claude is answering ${runningN}…` : '';
  status.classList.toggle('busy', !!runningN);
  const listed = S.comments.threads.filter((t) => t.kind !== 'grade');
  const resolvedN = listed.filter((t) => t.resolved).length;
  const tr = $('#toggle-resolved');
  tr.textContent = S.showResolved ? '← Open comments' : `Resolved (${resolvedN})`;
  tr.hidden = !resolvedN && !S.showResolved;
  tr.classList.toggle('on', S.showResolved);
  const f = $('#filter');
  f.hidden = S.showResolved;
  const counts = { all: listed.filter((t) => !t.resolved).length, todo: listed.filter(needsAction).length };
  for (const b of f.querySelectorAll('button')) {
    b.classList.toggle('on', b.dataset.filter === (S.filter || 'all'));
    b.textContent = `${b.dataset.filter === 'todo' ? 'To do' : 'All'} ${counts[b.dataset.filter]}`;
  }
}

// Keep an in-progress reply when the panel re-renders while typing.
export function keepTyping(container, render) {
  const focused = document.activeElement;
  const focusedThread = focused?.closest?.('.thread')?.dataset.id;
  const focusedValue = focused?.tagName === 'TEXTAREA' && container.contains(focused) ? focused.value : null;
  // Re-rendering replaces every card: the list briefly empties and cards above may grow or shrink.
  // Keep the scroll position, and keep the active card at the same height on screen.
  const top = container.scrollTop;
  const pin = (id) => id && container.querySelector(`.thread[data-id="${id}"]`);
  const before = pin(S.activeThread);
  const offset = before ? before.getBoundingClientRect().top : null;
  render();
  container.scrollTop = top;
  const after = pin(S.activeThread);
  if (after && offset != null && !container.querySelector('.track')) container.scrollTop += after.getBoundingClientRect().top - offset;
  if (focusedThread && focusedValue != null) {
    const ta = container.querySelector(`.thread[data-id="${focusedThread}"] textarea`);
    if (ta) { ta.value = focusedValue; ta.focus({ preventScroll: true }); }
  }
}
