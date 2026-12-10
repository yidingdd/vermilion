// "Answer:" slots in the Markdown source, and the grade callout under each.
// Shared by the renderer (display) and the main process (writing grades).
//
//   **Probe 0.3a.** question…          <- question: nearest paragraph above
//
//   Answer: the learner's answer…       <- slot.line .. slot.end
//
//   > [!claude]                         <- slot.grade: consecutive [!claude*]
//   > ✓ grade…                             callouts right after the answer
//   >
//   > **Follow-up:** follow-up…
//   >
//   > reply…

const BOUNDARY = /^(>|#{1,6}\s|\*\*|\||```|~~~|Answer:|\s*([-*_])(\s*\2){2,}\s*$)/;
const CLAUDE_CALLOUT = /^>\s*\[!claude[\w-]*\]/i;

export const FOLLOWUP_LABEL = '**Follow-up:**';

export function findSlots(src) {
  const lines = src.split('\n');
  const slots = [];
  let fence = null;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const f = /^\s*(```|~~~)/.exec(l);
    if (f) { fence = fence ? (l.trim().startsWith(fence) ? null : fence) : f[1]; continue; }
    if (fence || !/^Answer:/.test(l)) continue;

    let end = i + 1;
    for (let j = i + 1; j < lines.length; j++) {
      if (BOUNDARY.test(lines[j])) break;
      if (lines[j].trim()) end = j + 1;
    }
    const body = [l.replace(/^Answer:\s?/, ''), ...lines.slice(i + 1, end)].join('\n').replace(/^\s*\n/, '').trimEnd();

    // The question is the nearest non-blank paragraph above.
    let q = i - 1;
    while (q >= 0 && !lines[q].trim()) q--;
    let qs = q;
    while (qs > 0 && lines[qs - 1].trim()) qs--;
    const question = q >= 0 ? lines.slice(qs, q + 1).join('\n').trim() : '';
    const label = (/^\*\*(.+?)\*\*/.exec(question)?.[1] || question.slice(0, 40)).replace(/[.:：。]\s*$/, '');

    // Grade: [!claude*] callouts directly after the answer (blank lines between allowed).
    let grade = null;
    let k = end;
    for (;;) {
      let s = k;
      while (s < lines.length && !lines[s].trim()) s++;
      if (s >= lines.length || !CLAUDE_CALLOUT.test(lines[s])) break;
      let e = s;
      while (e < lines.length && lines[e].startsWith('>')) e++;
      grade = grade ? { start: grade.start, end: e } : { start: s, end: e };
      k = e;
    }

    slots.push({ line: i, end, body, question, label, grade });
    i = Math.max(end, grade ? grade.end : 0) - 1;
  }
  return slots;
}

// Replace a slot's answer lines with a new answer body (grade untouched).
export function writeSlot(src, slot, text) {
  const lines = src.split('\n');
  const body = text.replace(/\s+$/, '');
  const repl = body ? ('Answer: ' + body).split('\n') : ['Answer:'];
  lines.splice(slot.line, slot.end - slot.line, ...repl);
  return lines.join('\n');
}

const quoteLines = (md) => md.trim().split('\n').map((l) => (l.trim() ? '> ' + l : '>'));

// Write a grade into the file. mode 'replace': the grade replaces whatever
// callout was under the answer. mode 'append': a follow-up Q&A is added to it.
export function writeGrade(src, slot, { mode, text, question }) {
  const lines = src.split('\n');
  if (mode === 'append' && slot.grade) {
    const add = ['>', ...quoteLines(`${FOLLOWUP_LABEL} ${question.trim()}`), '>', ...quoteLines(text)];
    lines.splice(slot.grade.end, 0, ...add);
    return lines.join('\n');
  }
  const body = mode === 'append' ? `${FOLLOWUP_LABEL} ${question.trim()}\n\n${text}` : text;
  const callout = ['> [!claude]', ...quoteLines(body)];
  if (slot.grade) {
    lines.splice(slot.grade.start, slot.grade.end - slot.grade.start, ...callout);
  } else {
    const after = lines[slot.end] ?? '';
    lines.splice(slot.end, 0, '', ...callout, ...(after.trim() ? [''] : []));
  }
  return lines.join('\n');
}

export function removeGrade(src, slot) {
  if (!slot.grade) return src;
  const lines = src.split('\n');
  let s = slot.grade.start;
  while (s > slot.end && !lines[s - 1].trim()) s--;
  lines.splice(s, slot.grade.end - s);
  return lines.join('\n');
}

export const slotKey = (slot) => slot.question.slice(0, 160);

export const GRADE_AGAIN = 'I revised my answer. Please grade the current version again.';
export const gradeFirst = (label) => `Please grade my answer to "${label}".`;
// The Chinese forms are what older versions stored in comment threads.
const LEGACY_GRADE_AGAIN = '\u6211\u6539\u4e86\u7b54\u6848\uff0c\u8bf7\u6309\u73b0\u5728\u7684\u7248\u672c\u91cd\u65b0\u6279\u6539\u3002';
const LEGACY_GRADE_FIRST = /^\u8bf7\u6279\u6539\u6211\u5bf9\u300c.*\u300d\u7684\u7b54\u6848\u3002$/;
export const isGradeRequest = (m) => m.role === 'user' && (m.text === GRADE_AGAIN || m.text === LEGACY_GRADE_AGAIN || /^Please grade my answer to ".*"\.$/.test(m.text) || LEGACY_GRADE_FIRST.test(m.text));
