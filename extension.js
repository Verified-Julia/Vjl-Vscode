// Copyright (c) 2026 Kamila Szewczyk, Simon Brandhorst, Tobias Schnieders
// SPDX-License-Identifier: AGPL-3.0-only

const fs = require('fs');
const path = require('path');
const vscode = require('vscode');
const { LanguageClient, RevealOutputChannelOn, State, WorkDoneProgress } = require('vscode-languageclient/node');
const argv = require('./argv');
const { Box } = require('./box');

const EXTENSION_ID = 'vjl.vjl';

let client;
let log;
let status;
let verdict;
let started;
const reports = new Map();
const reportChanged = new vscode.EventEmitter();
let lastReport;
let box;

function serverCommand() {
  const configured = vscode.workspace.getConfiguration('vjl').get('server.path');
  if (configured && configured.length > 0) return configured;
  for (const folder of vscode.workspace.workspaceFolders || []) {
    let dir = folder.uri.fsPath;
    while (true) {
      const candidate = path.join(dir, 'bin', 'vjl-lsp');
      if (fs.existsSync(candidate)) return candidate;
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }
  return 'vjl-lsp';
}

function checkoutOf(server) {
  if (!path.isAbsolute(server) || path.basename(server) !== 'vjl-lsp') return null;
  const root = path.dirname(path.dirname(server));
  return fs.existsSync(path.join(root, 'scripts', 'install.sh')) ? root : null;
}

function leanInstalled(root) {
  return fs.existsSync(path.join(root, '.lake', 'packages', 'mathlib'));
}

function runSetup(root, args) {
  const scope = (vscode.workspace.workspaceFolders || [])[0] || vscode.TaskScope.Global;
  const task = new vscode.Task({ type: 'vjl', task: 'setup' }, scope, 'set up', 'VJL',
    new vscode.ShellExecution(path.join(root, 'scripts', 'install.sh'), args, { cwd: root }));
  task.presentationOptions = { reveal: vscode.TaskRevealKind.Always, panel: vscode.TaskPanelKind.Dedicated, clear: true };
  return new Promise(async (resolve) => {
    let execution;
    const done = vscode.tasks.onDidEndTaskProcess((e) => {
      if (e.execution !== execution) return;
      done.dispose();
      resolve(e.exitCode === 0);
    });
    execution = await vscode.tasks.executeTask(task);
  });
}

async function setup(context, root, asked) {
  if (!root) {
    showReport('set up', 'VJL: set up needs a VJL checkout: open it, or set vjl.server.path to its bin/vjl-lsp.', true);
    return false;
  }
  const withJulia = 'Install, with the Julia language server';
  let args = ['--with-lsp'];
  if (asked) {
    const choice = await vscode.window.showInformationMessage(
      "VJL needs Lean's packages, including Mathlib (about 12 GB to download), to verify and check proofs. Install them now?",
      'Install', withJulia, 'Not now', "Don't ask again");
    if (choice === "Don't ask again") await context.globalState.update('vjl.setupDeclined', true);
    if (choice !== 'Install' && choice !== withJulia) return false;
    if (choice === withJulia) args = ['--with-julia-ls'];
  }
  const ok = await runSetup(root, args);
  vscode.window.setStatusBarMessage(ok ? '$(check) VJL: set up finished' : '$(error) VJL: set up failed; the VJL set up terminal shows why', 10000);
  return ok;
}

function initializationOptions() {
  const config = vscode.workspace.getConfiguration('vjl');
  const options = { typeHints: config.get('typeHints') };
  const julia = config.get('juliaLanguageServer');
  const lean = config.get('leanServer');
  if (julia !== null && julia !== undefined) options.juliaLanguageServer = julia;
  if (lean !== null && lean !== undefined) options.leanServer = lean;
  return options;
}

function setStatus(icon, tooltip, warning) {
  status.text = `${icon} VJL`;
  status.tooltip = new vscode.MarkdownString(tooltip + '\n\n_Click for VJL actions._');
  status.backgroundColor = warning ? new vscode.ThemeColor(`statusBarItem.${warning}Background`) : undefined;
  status.show();
}

function showStarting() {
  started = Date.now();
  setStatus('$(sync~spin)', 'Starting the VJL language server. The first start installs and precompiles VJL, which takes a few minutes.');
}

function showRunning() {
  const parts = (client && client.initializeResult && client.initializeResult.vjl) || {};
  const root = checkoutOf(serverCommand());
  const seconds = started ? Math.round((Date.now() - started) / 1000) : 0;
  const lines = [
    `VJL is ready (started in ${seconds} s).`,
    `* VJL contracts, evaluation and commands: on`,
    `* Julia language server: ${parts.julia ? 'on' : 'off (VJL: Set up with the Julia language server installs it)'}`,
    `* Lean server: ${parts.lean ? 'on' : 'off'}`
  ];
  if (!parts.lean && root && !leanInstalled(root)) {
    lines.push('', "Lean's packages are not installed, so proofs cannot be checked. Run **VJL: Set up**.");
    setStatus('$(warning)', lines.join('\n'), 'warning');
  } else {
    setStatus('$(check)', lines.join('\n'));
  }
}

function showStopped() {
  setStatus('$(error)', 'The VJL language server stopped. **VJL: Show the server log** shows why; **VJL: Restart the language server** starts it again.', 'error');
}

function reportUri(title) {
  return vscode.Uri.from({ scheme: 'vjl-report', path: '/' + title.replace(/[\\/]/g, '-') + '.log' });
}

async function showReport(title, text, reveal) {
  const uri = reportUri(title);
  reports.set(uri.toString(), text);
  reportChanged.fire(uri);
  lastReport = uri;
  if (!reveal) return;
  const doc = await vscode.workspace.openTextDocument(uri);
  await vscode.window.showTextDocument(doc, { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true, preview: true });
}

function fileName(args) {
  const uri = args && args[0] && args[0].uri;
  return uri ? path.basename(vscode.Uri.parse(uri).fsPath) : 'file';
}

function showVerdict(command, args, result) {
  const name = fileName(args);
  const verb = command === 'vjl.verify' ? 'verify' : 'check';
  const ok = result.exitcode === 0;
  const title = `${verb} ${name}`;
  const headline = (result.headline || (ok ? 'ok' : `exit ${result.exitcode}`)).replace(/:\s*$/, '');
  showReport(title, `${headline}\n\n$ ${result.command || 'vjl ' + verb}\n\n${result.output || ''}`, !ok);
  verdict.text = `${ok ? '$(pass)' : '$(error)'} ${name}: ${headline.length > 60 ? headline.slice(0, 57) + '…' : headline}`;
  verdict.tooltip = `VJL ${title}: ${headline}\nClick for the full report.`;
  verdict.backgroundColor = ok ? undefined : new vscode.ThemeColor('statusBarItem.errorBackground');
  verdict.command = 'vjl.showReport';
  verdict.show();
}

function showProgress(verb, name, message, percentage) {
  const filled = Math.round(Math.max(0, Math.min(100, percentage)) / 10);
  verdict.text = `$(sync~spin) ${verb} ${name} ${'▰'.repeat(filled)}${'▱'.repeat(10 - filled)} ${percentage}% · ${message}`;
  verdict.tooltip = `VJL ${verb} ${name}: ${message}`;
  verdict.backgroundColor = undefined;
  verdict.command = undefined;
  verdict.show();
}

async function runCommand(command, args) {
  if (!client || client.state !== State.Running) {
    vscode.window.setStatusBarMessage('$(sync~spin) VJL is still starting', 4000);
    return undefined;
  }
  let result;
  let listener;
  const params = { command, arguments: args };
  if (command === 'vjl.verify' || command === 'vjl.check') {
    const verb = command === 'vjl.verify' ? 'verify' : 'check';
    const name = fileName(args);
    params.workDoneToken = `vjl-${verb}-${Date.now()}`;
    showProgress(verb, name, 'starting', 0);
    listener = client.onProgress(WorkDoneProgress.type, params.workDoneToken, (value) => {
      if (value.kind !== 'end') showProgress(verb, name, value.message || 'starting', value.percentage || 0);
    });
  }
  try {
    result = await client.sendRequest('workspace/executeCommand', params);
  } catch (e) {
    if (listener) listener.dispose();
    verdict.hide();
    const message = e && e.message ? e.message : String(e);
    await showReport(`${command} failed`, `VJL: ${command} failed\n\n${message}`, true);
    vscode.window.setStatusBarMessage(`$(error) VJL: ${command} failed`, 10000);
    return undefined;
  }
  if (listener) listener.dispose();
  if ((command === 'vjl.verify' || command === 'vjl.check') && result) showVerdict(command, args, result);
  if (command === 'vjl.insertCases' && result && result.message) vscode.window.setStatusBarMessage(`VJL: ${result.message}`, 4000);
  return result;
}

function onActive(command) {
  return () => {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return undefined;
    return runCommand(command, [{ uri: editor.document.uri.toString() }]);
  };
}

async function offerInsets() {
  const file = argv.argvPath(vscode.env.appRoot, process.env);
  let enabled = false;
  try {
    enabled = argv.hasProposal(fs.readFileSync(file, 'utf8'), EXTENSION_ID);
  } catch (e) {
    enabled = false;
  }
  if (enabled) {
    vscode.window.showInformationMessage('VJL: quit VS Code and open it again to use the evaluation box; VS Code reads argv.json only when it starts.');
    return;
  }
  const choice = await vscode.window.showInformationMessage(
    `The VJL evaluation box opens between code lines through VS Code's editorInsets API, which each VS Code installation enables once. Add "enable-proposed-api": ["${EXTENSION_ID}"] to ${file}?`,
    'Enable', 'Not now');
  if (choice !== 'Enable') return;
  try {
    argv.enableProposal(file, EXTENSION_ID);
  } catch (e) {
    showReport('enable the evaluation box', `VJL could not write ${file}:\n\n${e && e.message ? e.message : e}`, true);
    return;
  }
  vscode.window.showInformationMessage(`VJL: added to ${file}. Quit VS Code and open it again to use the evaluation box.`);
}

async function openEvaluation(args) {
  const active = vscode.window.activeTextEditor;
  const uri = (args && args.uri) || (active && active.document.uri.toString());
  if (!uri) return undefined;
  if (!client || client.state !== State.Running) {
    vscode.window.setStatusBarMessage('$(sync~spin) VJL is still starting', 4000);
    return undefined;
  }
  const line = args && typeof args.line === 'number' ? args.line : active ? active.selection.start.line : 0;
  const editor = await vscode.window.showTextDocument(vscode.Uri.parse(uri), { preserveFocus: true });
  if (box) box.close();
  const evaluate = (expression) => client.sendRequest('workspace/executeCommand', { command: 'vjl.evaluate', arguments: [{ uri, expression }] });
  const keep = (expression) => runCommand('vjl.addExample', [{ uri, line, expression }]);
  try {
    box = new Box(editor, line, args && args.name, args && args.signature, args && args.clauses, evaluate, keep, (closed) => {
      if (box === closed) box = undefined;
    });
  } catch (e) {
    box = undefined;
    const message = e && e.message ? e.message : String(e);
    if (/API proposal/.test(message)) await offerInsets();
    else showReport('open the evaluation box', `VJL could not open the evaluation box:\n\n${message}`, true);
    return undefined;
  }
  editor.revealRange(new vscode.Range(line, 0, line + 1, 0), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
  const expression = args && !args.prompt && args.expression ? args.expression.trim().replace(/^#>\s*/, '') : '';
  if (expression) return box.evaluate(expression);
  return box.state();
}

function evaluateSelection() {
  const editor = vscode.window.activeTextEditor;
  if (!editor) return undefined;
  const expression = editor.selection.isEmpty ? '' : editor.document.getText(editor.selection).trim();
  return openEvaluation({ uri: editor.document.uri.toString(), line: editor.selection.start.line, expression, prompt: !expression });
}

async function menu(context) {
  const items = [
    { label: '$(pass) Verify this file', run: onActive('vjl.verify') },
    { label: '$(checklist) Check this proof', run: onActive('vjl.check') },
    { label: '$(symbol-event) Evaluate an expression', run: evaluateSelection },
    { label: '$(file-code) Show the generated Lean module', run: onActive('vjl.showGenerated') },
    { label: '$(output) Show the last report', run: () => vscode.commands.executeCommand('vjl.showReport') },
    { label: '$(list-flat) Show the server log', run: () => log.show(true) },
    { label: '$(debug-restart) Restart the language server', run: () => restart(context) },
    { label: "$(cloud-download) Set up (install Lean's packages)", run: () => vscode.commands.executeCommand('vjl.setup') }
  ];
  const choice = await vscode.window.showQuickPick(items, { placeHolder: 'VJL' });
  if (choice) await choice.run();
}

async function showDocumentInTab(params, next) {
  if (params.external === true) return next(params);
  try {
    const options = { preview: false, preserveFocus: params.takeFocus !== true };
    if (params.selection) {
      const s = params.selection;
      options.selection = new vscode.Range(s.start.line, s.start.character, s.end.line, s.end.character);
    }
    await vscode.window.showTextDocument(vscode.Uri.parse(params.uri), options);
    return { success: true };
  } catch (e) {
    return { success: false };
  }
}

function skipTakenCommands(client) {
  const feature = client.getFeature('workspace/executeCommand');
  if (!feature) return;
  const register = feature.register.bind(feature);
  const unregister = feature.unregister.bind(feature);
  const parts = new Map();
  feature.register = (data) => {
    const ids = [];
    for (const command of data.registerOptions.commands || []) {
      const id = `${data.id}/${command}`;
      try {
        register({ id, registerOptions: Object.assign({}, data.registerOptions, { commands: [command] }) });
        ids.push(id);
      } catch (e) {
        log.appendLine(`VJL: the command ${command} of the language server is already registered by another extension, which now runs it.`);
      }
    }
    parts.set(data.id, ids);
  };
  feature.unregister = (id) => {
    for (const part of parts.get(id) || []) unregister(part);
    parts.delete(id);
  };
}

function start(context) {
  showStarting();
  client = new LanguageClient('vjl', 'VJL', { command: serverCommand(), args: [] }, {
    documentSelector: [{ scheme: 'file', language: 'julia' }, { scheme: 'file', language: 'lean4' }],
    initializationOptions: initializationOptions(),
    outputChannel: log,
    revealOutputChannelOn: RevealOutputChannelOn.Never,
    middleware: {
      executeCommand: (command, args) => (command === 'vjl.evaluate' ? openEvaluation(args && args[0]) : runCommand(command, args)),
      window: { showDocument: showDocumentInTab }
    }
  });
  skipTakenCommands(client);
  client.onDidChangeState((e) => {
    if (e.newState === State.Starting) showStarting();
    else if (e.newState === State.Running) showRunning();
    else if (e.newState === State.Stopped) showStopped();
  });
  return client.start().then(showRunning, (e) => {
    log.appendLine(`VJL: the language server did not start: ${e && e.message ? e.message : e}`);
    showStopped();
  });
}

async function restart(context) {
  if (client) await client.stop().catch(() => undefined);
  await start(context);
}

function enableInsets(context) {
  const manifest = context.extension.packageJSON;
  const proposals = Array.isArray(manifest.enabledApiProposals) ? manifest.enabledApiProposals : [];
  if (!proposals.includes('editorInsets')) manifest.enabledApiProposals = proposals.concat(['editorInsets']);
}

async function activate(context) {
  enableInsets(context);
  log = vscode.window.createOutputChannel('VJL Language Server');
  status = vscode.window.createStatusBarItem('vjl.status', vscode.StatusBarAlignment.Left, 10);
  status.name = 'VJL';
  status.command = 'vjl.menu';
  verdict = vscode.window.createStatusBarItem('vjl.verdict', vscode.StatusBarAlignment.Left, 9);
  verdict.name = 'VJL verdict';
  context.subscriptions.push(
    log, status, verdict,
    { dispose: () => box && box.close() },
    vscode.workspace.registerTextDocumentContentProvider('vjl-report', {
      onDidChange: reportChanged.event,
      provideTextDocumentContent: (uri) => reports.get(uri.toString()) || ''
    }),
    vscode.commands.registerCommand('vjl.menu', () => menu(context)),
    vscode.commands.registerCommand('vjl.setup', async () => {
      if (await setup(context, checkoutOf(serverCommand()), false)) await restart(context);
    }),
    vscode.commands.registerCommand('vjl.evaluateInput', evaluateSelection),
    vscode.commands.registerCommand('vjl.verifyFile', onActive('vjl.verify')),
    vscode.commands.registerCommand('vjl.checkFile', onActive('vjl.check')),
    vscode.commands.registerCommand('vjl.showGeneratedFile', onActive('vjl.showGenerated')),
    vscode.commands.registerCommand('vjl.insertCaseStubs', onActive('vjl.insertCases')),
    vscode.commands.registerCommand('vjl.showReport', async () => {
      if (!lastReport) return vscode.window.setStatusBarMessage('VJL: no report yet', 4000);
      const doc = await vscode.workspace.openTextDocument(lastReport);
      await vscode.window.showTextDocument(doc, { viewColumn: vscode.ViewColumn.Beside, preview: true });
    }),
    vscode.commands.registerCommand('vjl.showLog', () => log.show(true)),
    vscode.commands.registerCommand('vjl.restartServer', () => restart(context))
  );
  const root = checkoutOf(serverCommand());
  if (root && !leanInstalled(root) && !context.globalState.get('vjl.setupDeclined')) {
    setup(context, root, true).then((ok) => ok && restart(context));
  }
  start(context);
  return { evaluationBox: () => (box ? box.state() : undefined) };
}

function deactivate() {
  return client ? client.stop() : undefined;
}

module.exports = { activate, deactivate };
