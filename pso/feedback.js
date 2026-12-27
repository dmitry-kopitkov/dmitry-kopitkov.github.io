/* Private feedback on this guide, loaded when a reader first presses Feedback. In feedback mode the reader points at a
   passage (by selecting it), a figure or an equation (by its highlighted label) or the open section, and writes a note.
   The note goes to Dmitry's own receiver, a Google Apps Script that appends it to his private spreadsheet. The page
   never loads feedback, so no one sees a note once it is sent. */

const BLOCK = 'p, li, dd, dt, td, th, caption, figcaption, h1, h2, h3, h4, h5, h6, blockquote, pre, label, button, legend, summary, figure, table, section, aside, nav, header, footer, article, div';
const SKIP = 'script, style, noscript, template, textarea, option, title'; // text that is not page text
const tidy = s => (s || '').replace(/[\u00ad\u200b\u2060-\u2064]/g, '').replace(/\s+/g, ' ').trim();
const clip = (s, n) => { s = tidy(s); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const textOf = r => { const f = r.cloneContents(); f.querySelectorAll(SKIP).forEach(e => e.remove()); return tidy(f.textContent); };
const frame = fn => { let q = 0; return () => { q ||= requestAnimationFrame(() => { q = 0; fn(); }); }; };
const make = (tag, text) => { const e = document.createElement(tag); e.textContent = text; return e; };

/* ---------- what a note is about: a passage, a figure or equation, or a section ---------- */
function pathOf(el) { // a selector for el, from the nearest id
  const steps = [];
  for (; el && el !== document.documentElement; el = el.parentElement) {
    if (el.id) { steps.unshift('#' + CSS.escape(el.id)); break; }
    if (el === document.body) { steps.unshift('body'); break; }
    let i = 1;
    for (let s = el.previousElementSibling; s; s = s.previousElementSibling) if (s.localName === el.localName) i++;
    steps.unshift(`${el.localName}:nth-of-type(${i})`);
  }
  return steps.join(' > ');
}
function where(el) { // the view and the subsection of el: "6 · Where the pushes balance › When the balance holds"
  const sec = el.closest('main > section');
  if (!sec) return { section: '', context: 'PSO guide', at: '' };
  const home = sec.id === 'overview', h = sec.querySelector('h2'), num = h?.querySelector('.num');
  let sub = null;
  for (const x of sec.querySelectorAll(home ? 'h2' : 'h3')) if (x.contains(el) || x.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) sub = x;
  const top = home ? 'Overview' : num ? `${num.textContent} · ${tidy(h.textContent.slice(num.textContent.length))}` : clip(h?.textContent, 80);
  return { section: sec.id, context: [top, sub && clip(sub.textContent, 80)].filter(Boolean).join(' › '), at: sub?.id || sec.id };
}
function state(el) { // the settings of the figure around el, so it can be set up as the reader saw it
  const fig = el.closest('figure'), out = [];
  if (!fig) return undefined;
  for (const c of fig.querySelectorAll('input, select, [aria-pressed="true"]')) {
    if (out.length >= 30 || c.type === 'hidden' || c.closest('[hidden]')) continue;
    let v;
    if (c.localName === 'select') v = c.selectedOptions[0]?.textContent;
    else if (c.type === 'radio') { if (!c.checked) continue; v = 'chosen'; }
    else if (c.type === 'checkbox') v = c.checked ? 'on' : 'off';
    else if (c.localName === 'input') v = c.getAttribute('aria-valuetext') ?? c.value; // a log slider's value, not its position
    else v = 'pressed';
    out.push([clip(nameOf(c), 60), clip(String(v ?? ''), 60)]);
  }
  return out.length ? out : undefined;
}
function nameOf(c) { // a control's name, without the text of the controls inside its label (a menu's options)
  const l = c.labels?.[0]?.cloneNode(true);
  l?.querySelectorAll('select, input, output, textarea, button').forEach(e => e.remove());
  return c.getAttribute('aria-label') || tidy(l?.textContent) || c.title || c.name || c.textContent;
}
function fromText(r) {
  const c = r.commonAncestorContainer, el = c.nodeType === 1 ? c : c.parentElement, block = el.closest(BLOCK) || document.body;
  const before = document.createRange(), after = document.createRange();
  before.setStart(block, 0); before.setEnd(r.startContainer, r.startOffset);
  after.setStart(r.endContainer, r.endOffset); after.setEnd(block, block.childNodes.length);
  const { at, ...ctx } = where(el);
  return { at, anchor: { kind: 'text', quote: textOf(r).slice(0, 3500), prefix: textOf(before).slice(-48), suffix: textOf(after).slice(0, 48), selector: pathOf(block), ...ctx, state: state(el) } };
}
function fromLabel(t) { // a figure's "Figure 4." or an equation's "(6.3)"
  const box = t.closest('figure, .eq'), { at, ...ctx } = where(box);
  return { at: box.id || at, anchor: { kind: 'element', selector: pathOf(box), label: t.dataset.fb, ...ctx, state: state(box) } };
}
function fromSection() {
  const sec = document.querySelector('main > section:not([hidden])'), { at, ...ctx } = where(sec);
  return { at, anchor: { kind: 'section', selector: pathOf(sec), ...ctx } };
}

/* ---------- the layer: a bar while feedback mode is on, a Comment button at a selection, the note's dialog ---------- */
const ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 6A1.5 1.5 0 0 1 6 4.5h12A1.5 1.5 0 0 1 19.5 6v8.5A1.5 1.5 0 0 1 18 16h-7l-4.5 3.5V16H6a1.5 1.5 0 0 1-1.5-1.5z"/></svg>';
const host = document.createElement('pso-feedback'), root = host.attachShadow({ mode: 'open' });
root.innerHTML = `<style>
:host { font-size: .95rem; line-height: 1.45; }
* { box-sizing: border-box; }
[hidden] { display: none !important; }
svg { width: 1.1em; height: 1.1em; flex: none; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linejoin: round; }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.btn { min-height: 2.5rem; padding: .4rem 1rem; border: 1px solid var(--line); border-radius: 999px; background: var(--card); color: var(--fg); font: inherit; font-weight: 600; cursor: pointer; }
.btn:hover { border-color: var(--accent); }
.btn:disabled { opacity: .6; cursor: progress; }
.primary { border-color: var(--accent); background: var(--accent); color: var(--accent-fg); }
.bar { position: fixed; z-index: 60; left: 50%; bottom: max(1rem, env(safe-area-inset-bottom)); transform: translateX(-50%); display: flex; flex-wrap: wrap; align-items: center; gap: .6rem 1rem;
  width: min(46rem, 100vw - 1.5rem); padding: .75rem .8rem .75rem 1.1rem; border: 1px solid var(--line); border-radius: 16px; background: var(--card); color: var(--fg); box-shadow: 0 20px 50px -15px rgb(0 0 0 / .35); }
.bar p { margin: 0; }
#help { flex: 1 1 14rem; font-size: .88rem; color: var(--muted); }
.acts { display: flex; flex-wrap: wrap; gap: .45rem; }
.said { flex-basis: 100%; font-weight: 600; color: var(--accent); }
.said:empty { display: none; }
.add { position: fixed; z-index: 61; display: flex; align-items: center; gap: .4rem; padding: .45rem .9rem .45rem .75rem; border: 0; border-radius: 999px; background: var(--accent); color: var(--accent-fg);
  font: inherit; font-size: .88rem; font-weight: 600; box-shadow: 0 8px 22px -8px rgb(0 0 0 / .45); cursor: pointer; }
dialog { width: min(34rem, 100vw - 1.5rem); max-height: calc(100dvh - 2rem); padding: 1.3rem 1.4rem 1.1rem; overflow: auto; border: 1px solid var(--line); border-radius: 18px;
  background: var(--card); color: var(--fg); box-shadow: 0 30px 80px -20px rgb(0 0 0 / .5); }
dialog::backdrop { background: rgb(15 23 42 / .4); }
h2 { margin: 0 0 .75rem; font-size: 1.15rem; line-height: 1.25; }
.on { margin: 0; padding: .15rem 0 .15rem .8rem; border-left: 3px solid var(--accent); overflow-wrap: anywhere; }
.on q { font-style: italic; color: var(--muted); }
.on small { display: block; margin-top: .2rem; font-size: .8rem; color: var(--subtle); }
label { display: block; margin: 1rem 0 .35rem; font-size: .88rem; font-weight: 650; }
label span { font-weight: 400; color: var(--subtle); }
textarea, input { display: block; width: 100%; padding: .6rem .75rem; border: 1px solid var(--line); border-radius: 10px; background: var(--bg); color: var(--fg); font: inherit; font-size: 1rem; } /* iOS zooms into a field whose text is smaller */
textarea { min-height: 8rem; resize: vertical; line-height: 1.5; }
.fine { margin: .85rem 0 0; font-size: .8rem; color: var(--subtle); }
.err { margin: .75rem 0 0; font-size: .88rem; font-weight: 600; color: var(--up-ink); }
.err:empty { display: none; }
.row { display: flex; justify-content: flex-end; gap: .5rem; margin-top: 1.1rem; }
.trap { position: absolute; left: -100vw; width: 1px; height: 1px; overflow: hidden; }
@media (width < 40rem) {
  .bar { left: .5rem; right: .5rem; bottom: max(.5rem, env(safe-area-inset-bottom)); width: auto; transform: none; padding: .7rem; border-radius: 14px; }
  .acts { width: 100%; }
  .acts .btn { flex: 1 1 auto; }
}
@media print { :host { display: none; } }
</style>
<section class="bar" aria-labelledby="help" hidden>
  <p id="help">Feedback mode: select text, or press a highlighted figure or equation label, to comment on it.</p>
  <div class="acts">
    <button type="button" class="btn primary" data-do="text" hidden>Comment on the selection</button>
    <button type="button" class="btn" data-do="section">Comment on this section</button>
    <button type="button" class="btn" data-do="done">Done</button>
  </div>
  <p class="said" role="status"></p>
</section>
<button type="button" class="add" hidden>${ICON}Comment</button>
<dialog aria-labelledby="title">
  <form>
    <h2 id="title">Feedback to Dmitry</h2>
    <div class="on"></div>
    <label for="note">Your note</label>
    <textarea id="note" rows="5" maxlength="5000" required></textarea>
    <label for="email">Your email, if you’d like a reply <span>(optional)</span></label>
    <input id="email" type="email" maxlength="254" autocomplete="email" spellcheck="false">
    <div class="trap" inert><input name="website" tabindex="-1" autocomplete="off"></div>
    <p class="fine">Only Dmitry will see this. It is sent with its place in the guide, your screen size and your browser.</p>
    <p class="err" role="alert"></p>
    <div class="row"><button type="button" class="btn" data-do="cancel">Cancel</button><button type="submit" class="btn primary">Send</button></div>
  </form>
</dialog>`;
document.body.append(host);
// on the page, the labels that open a note; an equation's stays inside its formula's box, which clips what overflows
document.head.appendChild(document.createElement('style')).textContent = `@media screen {
  .fig figcaption b[data-fb], .eqno[data-fb] { border-radius: .3em; background: var(--accent-soft); box-shadow: 0 0 0 .2em var(--accent-soft); outline: 1.5px dashed var(--accent); outline-offset: .3em; color: var(--accent); cursor: pointer; }
  .fig figcaption b[data-fb]:is(:hover, :focus-visible), .eqno[data-fb]:is(:hover, :focus-visible) { background: var(--accent); box-shadow: 0 0 0 .2em var(--accent); color: var(--accent-fg); outline-style: solid; }
  .eqno[data-fb] { width: fit-content; margin: 0 .5em 0 auto; }
  @media (width < 36rem) { .eq:has(> .eqno[data-fb]) { padding-bottom: .5em; } } /* on phones the number sits at the box's foot, which clips the outline */
}`;

const $ = s => root.querySelector(s), act = name => $(`[data-do="${name}"]`);
const bar = $('.bar'), add = $('.add'), dlg = $('dialog'), form = $('form'), onBox = $('.on'), note = $('#note'), email = $('#email'), trap = $('.trap input'), err = $('.err'), said = $('.said'), send = $('[type="submit"]');
const fine = matchMedia('(pointer: fine)');
let inbox = '', on = false, draft = null, sel = null, busy = false, opener = null, quiet = 0;

// the page never hears what happens here: keys typed in a note must not drive a figure
for (const type of ['keydown', 'keyup', 'keypress', 'input', 'change', 'click', 'pointerdown', 'pointerup', 'mousedown', 'mouseup', 'focusin', 'focusout', 'selectstart'])
  root.addEventListener(type, e => e.stopPropagation());
for (const type of ['touchstart', 'touchend']) root.addEventListener(type, e => e.stopPropagation(), { passive: true });

/* ---------- feedback mode ---------- */
export function toggle(url, from) {
  inbox = url;
  if (on) stop(); else start(from);
}
function start(from) {
  on = true; opener = from;
  mark(true); press(true);
  bar.hidden = false; said.textContent = '';
  name(); track(); room();
  act('section').focus({ preventScroll: true });
}
function stop() {
  if (!on || dlg.open) return;
  on = false; sel = null;
  mark(false); press(false);
  bar.hidden = add.hidden = true; room();
  (opener?.getClientRects().length ? opener : [...document.querySelectorAll('.fb-open')].find(b => b.getClientRects().length))?.focus({ preventScroll: true }); // the opener may be hidden now, as the outline is on the overview
}
function mark(v) { // the figures' and equations' labels become buttons
  for (const t of document.querySelectorAll('.fig figcaption > b:first-child, .eqno')) {
    const label = t.localName === 'b' ? t.textContent.trim().replace(/\.$/, '') : `Equation ${t.textContent.trim()}`;
    if (t.localName === 'b' && !/^Figure \d+$/.test(label)) continue;
    if (v) { t.dataset.fb = label; t.tabIndex = 0; t.setAttribute('role', 'button'); t.setAttribute('aria-label', `Comment on ${label}`); }
    else { delete t.dataset.fb; for (const a of ['tabindex', 'role', 'aria-label']) t.removeAttribute(a); }
  }
}
const press = v => document.querySelectorAll('.fb-open').forEach(b => b.setAttribute('aria-pressed', v));
const room = () => { document.body.style.paddingBottom = on ? bar.offsetHeight + 24 + 'px' : ''; }; // the page's end can scroll clear of the bar
const name = () => { act('section').textContent = document.getElementById('overview')?.hidden === false ? 'Comment on the overview' : 'Comment on this section'; };
function selected() { // the reader's selection, if it is text of the guide
  const s = getSelection();
  if (!s?.rangeCount || s.isCollapsed) return null;
  const r = s.getRangeAt(0), c = r.commonAncestorContainer, el = c.nodeType === 1 ? c : c.parentElement;
  return el?.closest('main') && !el.closest('[hidden]') && tidy(r.toString()) ? r : null;
}
const track = frame(() => { // a selection offers a comment: in the bar, and at its end for mouse users
  if (!on) return;
  const r = selected();
  if (r) sel = r.cloneRange(); // kept when the selection collapses, as WebKit's does when focus moves to these buttons; a press elsewhere clears it
  else if (sel && !tidy(sel.toString())) sel = null; // its text was rewritten (a figure's readout), so there is nothing left to quote
  act('text').hidden = !sel; room();
  add.hidden = !sel || !fine.matches || dlg.open;
  if (add.hidden) return;
  // in the margin beside the selection's last line, as in Google Docs; under it where there is no margin
  const rs = sel.getClientRects(), b = rs[rs.length - 1] || sel.getBoundingClientRect(), w = add.offsetWidth, h = add.offsetHeight, floor = bar.getBoundingClientRect().top;
  const c = sel.commonAncestorContainer, edge = ((c.nodeType === 1 ? c : c.parentElement).closest(BLOCK) || document.body).getBoundingClientRect().right + 16;
  const side = edge + w <= innerWidth - 8, x = side ? edge : b.right - w / 2, y = side ? b.top + (b.height - h) / 2 : b.bottom + 8;
  add.style.left = Math.max(4, Math.min(x, innerWidth - w - 4)) + 'px';
  add.style.top = Math.max(4, Math.min(y, floor - h - 8)) + 'px';
});
function pick(e) { // a click, Enter or Space on a highlighted label
  const t = on && e.target instanceof Element ? e.target.closest('[data-fb]') : null;
  if (!t || e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ' || e.type === 'click' && !getSelection().isCollapsed) return;
  e.preventDefault(); e.stopPropagation();
  begin(fromLabel(t));
}
document.addEventListener('selectionchange', track);
document.addEventListener('click', pick, true);
document.addEventListener('keydown', pick, true);
addEventListener('scroll', () => { if (!add.hidden) track(); }, { passive: true });
addEventListener('resize', () => { if (on) track(); });
addEventListener('hashchange', () => { if (on) { name(); sel = null; add.hidden = true; track(); } }); // another view: the kept selection was in the old one
addEventListener('beforeunload', e => { if (busy || note.value.trim()) e.preventDefault(); }); // the browser asks before a note is lost, in the dialog or kept after it closed
document.addEventListener('pointerdown', e => { if (on && !e.composedPath().includes(host)) { sel = null; track(); } }, true); // a press outside the bar and its buttons ends the selection's offer
for (const b of [act('text'), add]) for (const type of ['pointerdown', 'mousedown']) b.addEventListener(type, e => e.preventDefault()); // keeps the selection
act('text').addEventListener('click', () => { if (sel) begin(fromText(sel)); });
add.addEventListener('click', () => { const r = selected() || sel; if (r) begin(fromText(r.cloneRange())); });
act('section').addEventListener('click', () => begin(fromSection()));
act('done').addEventListener('click', stop);
bar.addEventListener('keydown', e => { if (e.key === 'Escape') stop(); });

/* ---------- writing and sending a note ---------- */
function begin(d) {
  if (dlg.open) return;
  draft = d;
  const a = d.anchor;
  onBox.replaceChildren(...a.kind === 'text' ? [make('q', clip(a.quote, 300)), make('small', a.context)]
    : a.kind === 'element' ? [make('b', a.label), make('small', a.context + (a.state ? ' · with the figure’s current settings' : ''))]
    : [make('b', a.context), make('small', a.section === 'overview' ? 'The whole overview' : 'The whole section')]);
  err.textContent = '';
  getSelection()?.removeAllRanges();
  sel = null; act('text').hidden = add.hidden = true; room();
  dlg.showModal();
  note.focus();
}
const discard = () => !note.value.trim() || confirm('Discard your note?');
note.addEventListener('input', () => { if (note.value.trim()) err.textContent = ''; });
note.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.isComposing) { e.preventDefault(); form.requestSubmit(); } });
act('cancel').addEventListener('click', () => { if (discard()) { note.value = ''; dlg.close(); } });
dlg.addEventListener('cancel', e => { if (busy || !discard()) e.preventDefault(); else note.value = ''; });
dlg.addEventListener('close', () => { // it comes a task after close(), when the next note may be open
  if (dlg.open) return;
  draft = null;
  const a = document.activeElement, lost = !a || a === document.body || a === host && !root.activeElement?.getClientRects().length; // still in the closed dialog, or gone
  if (on && lost) act('section').focus({ preventScroll: true }); // its opener, a selection's button, is hidden
});
form.addEventListener('submit', async e => {
  e.preventDefault();
  const text = note.value.trim(), d = draft;
  if (busy || !d) return;
  if (!text) { err.textContent = 'Please write your note first.'; note.focus(); return; }
  busy = true; send.disabled = act('cancel').disabled = true; send.textContent = 'Sending…'; err.textContent = '';
  try {
    const body = JSON.stringify({
      comment: text, email: email.value.trim(), website: trap.value, anchor: d.anchor, link: location.href.replace(/#.*/, '') + '#' + d.at,
      env: { url: location.pathname + location.hash, viewport: `${innerWidth}×${innerHeight}`, scheme: matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light', ua: navigator.userAgent },
    });
    // a plain-text POST needs no preflight; the receiver answers through a redirect that any page may read
    const res = await fetch(inbox, { method: 'POST', body, credentials: 'omit', signal: AbortSignal.timeout?.(20000) });
    const j = await res.json().catch(() => ({}));
    if (!j.ok) throw new Error(j.error || 'The note could not be saved. Please try again later.');
    note.value = ''; busy = false; dlg.close();
    say('Sent. Thank you!');
  } catch (x) {
    err.textContent = x.name === 'TimeoutError' || x.name === 'AbortError' ? 'The inbox did not answer. Please try again.'
      : x instanceof TypeError ? 'The inbox could not be reached. Please check your connection and try again.' : x.message;
    if (!dlg.open) { draft = d; dlg.showModal(); } // closed while sending (Chrome closes it on a second Escape): the error, and the note, back in view
  } finally {
    busy = false; send.disabled = act('cancel').disabled = false; send.textContent = 'Send';
  }
});
function say(s) {
  said.textContent = s; room();
  clearTimeout(quiet); quiet = setTimeout(() => { said.textContent = ''; room(); }, 6000);
}
