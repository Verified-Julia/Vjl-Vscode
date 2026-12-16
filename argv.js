// Copyright (c) 2026 Kamila Szewczyk, Simon Brandhorst, Tobias Schnieders
// SPDX-License-Identifier: AGPL-3.0-only

const fs = require('fs');
const os = require('os');
const path = require('path');

function argvPath(appRoot, env) {
  if (env.VSCODE_PORTABLE) return path.join(env.VSCODE_PORTABLE, 'argv.json');
  let folder = '.vscode';
  try {
    folder = JSON.parse(fs.readFileSync(path.join(appRoot, 'product.json'), 'utf8')).dataFolderName || folder;
  } catch (e) {
    folder = '.vscode';
  }
  return path.join(os.homedir(), folder, 'argv.json');
}

function blankComments(text) {
  let out = '';
  let i = 0;
  let inString = false;
  while (i < text.length) {
    const c = text[i];
    if (inString) {
      if (c === '\\') {
        out += text.slice(i, i + 2);
        i += 2;
        continue;
      }
      if (c === '"') inString = false;
      out += c;
      i += 1;
    } else if (c === '"') {
      inString = true;
      out += c;
      i += 1;
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') {
        out += ' ';
        i += 1;
      }
    } else if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      const stop = end < 0 ? text.length : end + 2;
      out += text.slice(i, stop).replace(/[^\n]/g, ' ');
      i = stop;
    } else {
      out += c;
      i += 1;
    }
  }
  return out;
}

function proposalList(plain) {
  const key = plain.search(/"enable-proposed-api"\s*:\s*\[/);
  if (key < 0) return null;
  const open = plain.indexOf('[', key);
  return { open, close: plain.indexOf(']', open) };
}

function hasProposal(text, id) {
  const plain = blankComments(text);
  const list = proposalList(plain);
  return !!list && plain.slice(list.open + 1, list.close).split(',').some((s) => s.trim() === `"${id}"`);
}

function withProposal(text, id) {
  if (hasProposal(text, id)) return text;
  const plain = blankComments(text);
  const list = proposalList(plain);
  if (list) {
    const inside = plain.slice(list.open + 1, list.close);
    return text.slice(0, list.open + 1) + `"${id}"` + (inside.trim() ? ', ' : '') + text.slice(list.open + 1);
  }
  const brace = plain.indexOf('{');
  if (brace < 0) return `{\n\t"enable-proposed-api": ["${id}"]\n}\n`;
  const rest = plain.slice(brace + 1, plain.lastIndexOf('}'));
  return text.slice(0, brace + 1) + `\n\t"enable-proposed-api": ["${id}"]` + (rest.trim() ? ',' : '\n') + text.slice(brace + 1);
}

function enableProposal(file, id) {
  const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const next = withProposal(text, id);
  if (next !== text) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, next);
  }
  return next !== text;
}

module.exports = { argvPath, blankComments, hasProposal, withProposal, enableProposal };
