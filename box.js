// Copyright (c) 2026 Kamila Szewczyk, Simon Brandhorst, Tobias Schnieders
// SPDX-License-Identifier: AGPL-3.0-only

const crypto = require('crypto');
const vscode = require('vscode');

const MAX_LINES = 24;

function estimateLines(clauses) {
  const sourceLines = (clauses || []).reduce((n, c) => n + Math.max(1, Math.ceil(c.length / 80)), 0);
  const px = 90 + 22 + 18 + 18 * (1 + (clauses || []).length) + 16 * sourceLines + 34 + 12;
  return Math.min(MAX_LINES, Math.max(8, Math.ceil(px / lineHeight())));
}

function lineHeight() {
  const config = vscode.workspace.getConfiguration('editor');
  const fontSize = config.get('fontSize') || 14;
  const configured = config.get('lineHeight') || 0;
  if (configured >= 8) return configured;
  if (configured > 0) return Math.round(fontSize * configured);
  return Math.round(fontSize * (process.platform === 'darwin' ? 1.5 : 1.35));
}

function page(webview, nonce) {
  return `<!DOCTYPE html>
<html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';">
<style>
html, body { margin: 0; padding: 0; background: transparent; overflow: hidden; }
body { font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); color: var(--vscode-editor-foreground); }
.box { width: fit-content; min-width: 26em; max-width: min(calc(100% - 14px), 90ch); box-sizing: border-box; min-height: calc(100vh - 8px); max-height: calc(100vh - 8px); overflow: auto; margin: 2px 12px 6px 0; border: 1px solid var(--vscode-editorWidget-border, var(--vscode-focusBorder)); border-radius: 4px;
  background: var(--vscode-editorWidget-background); box-shadow: 0 2px 8px var(--vscode-widget-shadow); padding: 6px 8px; }
.head { display: flex; align-items: center; gap: 6px; color: var(--vscode-descriptionForeground); margin-bottom: 5px; }
.head .title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.hint { margin-left: auto; padding-left: 16px; font-size: 0.85em; white-space: nowrap; }
.title code { color: var(--vscode-editor-foreground); }
code, input, .mono { font-family: var(--vscode-editor-font-family); font-size: var(--vscode-editor-font-size); }
.row { display: flex; gap: 6px; align-items: center; }
input { width: 44ch; min-width: 0; color: var(--vscode-input-foreground); background: var(--vscode-input-background);
  border: 1px solid var(--vscode-input-border, transparent); border-radius: 2px; padding: 3px 6px; outline: none; }
input:focus { border-color: var(--vscode-focusBorder); }
input:disabled { opacity: 0.6; }
button { font-family: var(--vscode-font-family); color: var(--vscode-button-foreground); background: var(--vscode-button-background);
  border: none; border-radius: 2px; padding: 4px 10px; cursor: pointer; }
button:hover { background: var(--vscode-button-hoverBackground); }
button:disabled { opacity: 0.5; cursor: default; }
button.icon { background: transparent; color: var(--vscode-icon-foreground); padding: 0 4px; font-size: 14px; }
button.icon:hover { background: var(--vscode-toolbar-hoverBackground); }
button.link { background: transparent; color: var(--vscode-textLink-foreground); padding: 0; font-size: 0.9em; }
.spin { width: 12px; height: 12px; border: 2px solid var(--vscode-progressBar-background); border-right-color: transparent;
  border-radius: 50%; animation: spin 0.8s linear infinite; flex: none; }
@keyframes spin { to { transform: rotate(360deg); } }
.entry.enter { animation: enter 220ms ease-out; }
.entry.settle > :not(.top) { animation: settle 260ms ease-out; }
@keyframes enter { from { opacity: 0; transform: translateY(-6px); } to { opacity: 1; transform: none; } }
@keyframes settle { from { opacity: 0; } to { opacity: 1; } }
@media (prefers-reduced-motion: reduce) { .entry.enter, .entry.settle > :not(.top) { animation: none; } }
.entry { margin-top: 7px; padding-top: 6px; border-top: 1px solid var(--vscode-editorWidget-border, var(--vscode-panel-border)); }
.entry .top { display: flex; gap: 8px; align-items: baseline; }
.entry .expr { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.verdict { font-weight: 600; white-space: nowrap; }
.ok { color: var(--vscode-testing-iconPassed, #3fb950); }
.bad { color: var(--vscode-testing-iconFailed, #f85149); }
.info { color: var(--vscode-descriptionForeground); }
table { border-collapse: collapse; margin-top: 4px; }
th { text-align: left; font-weight: normal; color: var(--vscode-descriptionForeground); padding: 1px 10px 1px 0; }
td { padding: 1px 10px 1px 0; vertical-align: top; }
td.label { white-space: nowrap; }
td.src { padding-bottom: 3px; color: var(--vscode-descriptionForeground); white-space: pre-wrap; word-break: break-word; }
td.mark { white-space: nowrap; text-align: center; }
.pending { display: flex; gap: 6px; align-items: center; color: var(--vscode-descriptionForeground); margin-top: 4px; }
.error { color: var(--vscode-errorForeground); white-space: pre-wrap; margin-top: 4px; }
.empty { margin-top: 10px; color: var(--vscode-descriptionForeground); max-width: 70ch; }
.note { margin-top: 6px; color: var(--vscode-descriptionForeground); font-size: 0.85em; }
[hidden] { display: none !important; }
.box.waiting { visibility: hidden; }
</style></head>
<body>
<div class="box waiting" id="box"><div id="content">
  <div class="head"><span class="title" id="title"></span><span class="hint">Enter evaluates · Escape closes</span><button class="icon" id="close" title="Close (Escape)">✕</button></div>
  <div class="row">
    <input id="input" spellcheck="false" autocomplete="off">
    <span class="spin" id="spin" hidden></span>
    <button id="go" title="Evaluate (Enter)">Evaluate</button>
  </div>
  <div id="list"></div>
  <div class="empty" id="empty">Type a call and press Enter. The result appears here: the value Julia returns, and each <code>@requires</code> and <code>@ensures</code> clause evaluated twice, by Julia and with its meaning in Lean.</div>
  <div class="note" id="note" hidden>Julia runs the program's own code with machine arithmetic. Lean evaluates the contract with VJL's meaning: exact integers, <code>none</code> where an expression is undefined.</div>
</div></div>
<script nonce="${nonce}">
const vscode = acquireVsCodeApi();
const input = document.getElementById('input');
const go = document.getElementById('go');
const spin = document.getElementById('spin');
const list = document.getElementById('list');
let entries = [];
let busy = false;
let recall = -1;
let drawn = [];
let start = '';
let primed = false;
function prefill() {
  input.value = start;
  const caret = start.endsWith('()') ? start.length - 1 : start.length;
  input.setSelectionRange(caret, caret);
}
function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }
function verdictClass(v) { return v === 'contract holds' || v === 'agree' ? 'ok' : /violated|disagree|throws|not run/.test(v) ? 'bad' : 'info'; }
function verdictIcon(v) { const c = verdictClass(v); return c === 'ok' ? '✓ ' : c === 'bad' ? '✗ ' : ''; }
function render() {
  list.textContent = '';
  entries.slice().reverse().forEach((e) => {
    const index = entries.indexOf(e);
    const box = el('div', 'entry' + (drawn[index] === undefined ? ' enter' : drawn[index] !== e.state ? ' settle' : ''));
    const top = el('div', 'top');
    top.appendChild(el('span', 'expr mono', '▸ ' + e.expression));
    if (e.state === 'done') {
      top.appendChild(el('span', 'verdict ' + verdictClass(e.verdict), verdictIcon(e.verdict) + e.verdict));
      const keep = el('button', 'link', 'keep as #> line');
      keep.title = 'Write this call into the file as a #> line, evaluated as you edit';
      keep.onclick = () => vscode.postMessage({ type: 'keep', expression: e.expression });
      top.appendChild(keep);
    }
    box.appendChild(top);
    if (e.state === 'pending') {
      const p = el('div', 'pending');
      p.appendChild(el('span', 'spin'));
      p.appendChild(el('span', '', 'Evaluating with Julia, and the contract with its meaning in Lean…'));
      box.appendChild(p);
    } else if (e.state === 'error') {
      box.appendChild(el('div', 'error mono', e.error));
    } else {
      const t = el('table');
      const h = el('tr');
      ['', '', 'Julia', 'Lean (contract meaning)'].forEach((x) => h.appendChild(el('th', '', x)));
      t.appendChild(h);
      e.table.forEach((r) => {
        const tr = el('tr');
        tr.appendChild(el('td', 'mark ' + (r.mark === '✓' ? 'ok' : r.mark === '✗' || r.mark === '≠' ? 'bad' : 'info'), r.mark));
        tr.appendChild(el('td', 'label', r.label));
        tr.appendChild(el('td', 'mono', r.julia));
        tr.appendChild(el('td', 'mono', r.lean));
        t.appendChild(tr);
        if (r.source) {
          const sr = el('tr');
          sr.appendChild(el('td'));
          const c = el('td', 'src mono', r.source);
          c.colSpan = 3;
          sr.appendChild(c);
          t.appendChild(sr);
        }
      });
      box.appendChild(t);
    }
    list.appendChild(box);
  });
  drawn = entries.map((e) => e.state);
  document.getElementById('note').hidden = !entries.some((e) => e.state === 'done');
  document.getElementById('empty').hidden = entries.length > 0;
  document.getElementById('box').scrollTop = 0;
  input.disabled = busy;
  go.disabled = busy;
  spin.hidden = !busy;
  if (!busy) input.focus();
}
function submit() {
  const expression = input.value.trim();
  if (!expression || busy) return;
  recall = -1;
  vscode.postMessage({ type: 'evaluate', expression });
}
go.onclick = submit;
document.getElementById('close').onclick = () => vscode.postMessage({ type: 'close' });
input.addEventListener('keydown', (ev) => {
  if (ev.key === 'Enter') { ev.preventDefault(); submit(); }
  else if (ev.key === 'Escape') { ev.preventDefault(); vscode.postMessage({ type: 'close' }); }
  else if (ev.key === 'ArrowUp' || ev.key === 'ArrowDown') {
    const past = entries.map((e) => e.expression);
    if (!past.length) return;
    ev.preventDefault();
    recall = ev.key === 'ArrowUp' ? Math.min(recall + 1, past.length - 1) : Math.max(recall - 1, -1);
    if (recall < 0) prefill();
    else input.value = past[past.length - 1 - recall];
  }
});
document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') vscode.postMessage({ type: 'close' }); });
window.addEventListener('message', (ev) => {
  const m = ev.data;
  if (m.type === 'state') {
    const title = document.getElementById('title');
    title.textContent = '';
    title.appendChild(document.createTextNode(m.signature ? 'Evaluate a call of ' : 'Evaluate an expression'));
    if (m.signature) title.appendChild(el('code', '', m.signature));
    input.placeholder = m.signature || 'An expression';
    entries = m.entries;
    busy = m.busy;
    start = m.start || '';
    document.getElementById('box').classList.remove('waiting');
    render();
    if (m.clear || !primed) prefill();
    primed = true;
  }
});
vscode.postMessage({ type: 'ready' });
</script>
</body></html>`;
}

class Box {
  constructor(editor, line, name, signature, clauses, evaluate, keep, onClose) {
    this.editor = editor;
    this.uri = editor.document.uri.toString();
    this.line = line;
    this.signature = signature;
    this.start = name ? `${name}()` : '';
    this.evaluateCall = evaluate;
    this.keepCall = keep;
    this.onClose = onClose;
    this.entries = [];
    this.busy = false;
    this.height = estimateLines(clauses);
    this.closed = false;
    const inset = vscode.window.createWebviewTextEditorInset(editor, line, this.height, { enableScripts: true });
    this.inset = inset;
    this.ready = new Promise((r) => { this.markReady = r; });
    inset.webview.html = page(inset.webview, crypto.randomBytes(16).toString('base64'));
    inset.webview.onDidReceiveMessage((m) => this.receive(m));
    inset.onDidDispose(() => this.close());
  }

  receive(m) {
    if (m.type === 'ready') {
      this.post();
      this.markReady();
    } else if (m.type === 'evaluate') {
      this.evaluate(m.expression);
    } else if (m.type === 'close') {
      this.close();
    } else if (m.type === 'keep') {
      this.keepCall(m.expression);
    }
  }

  post(extra) {
    if (!this.inset || this.closed) return;
    this.inset.webview.postMessage(Object.assign({ type: 'state', signature: this.signature, start: this.start, entries: this.entries, busy: this.busy }, extra || {}));
  }

  async evaluate(expression) {
    if (this.busy || this.closed || !expression) return undefined;
    await this.ready;
    this.busy = true;
    const entry = { expression, state: 'pending' };
    this.entries.push(entry);
    this.post({ clear: true });
    try {
      const item = await this.evaluateCall(expression);
      Object.assign(entry, { state: 'done', verdict: item.verdict, table: item.table || [] });
    } catch (e) {
      Object.assign(entry, { state: 'error', error: e && e.message ? e.message : String(e) });
    }
    this.busy = false;
    this.post();
    return entry;
  }

  state() {
    return { uri: this.uri, line: this.line, height: this.height, busy: this.busy, closed: this.closed,
      entries: this.entries.map((e) => Object.assign({}, e)) };
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    if (this.inset) this.inset.dispose();
    this.onClose(this);
  }
}

module.exports = { Box };
