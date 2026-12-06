#!/usr/bin/env node
// Facts that docs and the help skill restate from the code. Fail when a named
// repo file is renamed or deleted, or a skill, mode or default drifts.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.join(__dirname, '..');
const skills = fs.readdirSync(path.join(root, 'skills'))
  .filter(n => fs.existsSync(path.join(root, 'skills', n, 'SKILL.md'))).sort();
const readDoc = rel => fs.readFileSync(path.join(root, rel), 'utf8').replace(/\r\n/g, '\n');
const doc = readDoc('docs/agent-portability.md');
const help = readDoc('skills/ponytail-help/SKILL.md');

// Body of one `## ` section, up to the next one.
function section(text, heading) {
  const start = text.indexOf(`\n## ${heading}\n`);
  assert.ok(start !== -1, `## ${heading} not found`);
  const end = text.indexOf('\n## ', start + 1);
  return text.slice(start, end === -1 ? undefined : end);
}

function tableRows(text) {
  return text.split('\n').filter(l => l.startsWith('| ')).slice(1).map(l => l.split('|').slice(1, -1).map(c => c.trim()));
}

test('every repo path in the adapter table exists', () => {
  const rows = tableRows(section(doc, 'Supported Adapters')).filter(r => !/^-+$/.test(r[0]));
  assert.ok(rows.length > 10, 'adapter table not found');
  for (const [host, files, notes] of rows) {
    // ~/... is the user's machine; a path the notes say something installs "into" is an install destination.
    const installTargets = new Set([...notes.matchAll(/\binto `([^`]+)`/g)].map(m => m[1]));
    for (const [, p] of files.matchAll(/`([^`]+)`/g)) {
      if (p.startsWith('~') || installTargets.has(p)) continue;
      const found = p.includes('*') ? fs.globSync(p, { cwd: root }).length > 0 : fs.existsSync(path.join(root, p));
      assert.ok(found, `${host}: ${p} named in docs/agent-portability.md is missing`);
    }
  }
});

test('Portable Behavior lists exactly the skills in skills/', () => {
  const listed = [...section(doc, 'Portable Behavior').matchAll(/^- `skills\/([^/]+)\/SKILL\.md`/gm)].map(m => m[1]).sort();
  assert.deepEqual(listed, skills);
});

test('ponytail-help skill table lists exactly the skills in skills/', () => {
  const listed = tableRows(section(help, 'Skills')).map(r => r[0].replace(/\*/g, '')).filter(n => !/^-+$/.test(n)).sort();
  assert.deepEqual(listed, skills);
});

test('ponytail-help levels and default match the config resolver', () => {
  const { DEFAULT_MODE, RUNTIME_MODES } = require('../hooks/ponytail-config');
  const rows = tableRows(section(help, 'Levels')).filter(r => !/^-+$/.test(r[0]));
  const levels = rows.map(r => r[0].replace(/\*/g, '').toLowerCase());
  for (const [label, trigger, what] of rows) {
    const mode = label.replace(/\*/g, '').toLowerCase();
    const isDefault = /\bDefault\.$/.test(what);
    assert.equal(isDefault, mode === DEFAULT_MODE, `${mode} row: "Default." marker drifted`);
    assert.equal(trigger, isDefault ? '`/ponytail`' : `\`/ponytail ${mode}\``, `${mode} row trigger drifted`);
  }
  assert.ok(section(help, 'Deactivate').includes('`/ponytail off`'), 'help card is missing /ponytail off');
  assert.deepEqual([...levels, 'off'].sort(), [...RUNTIME_MODES].sort());

  const configure = section(help, 'Configure Default Mode');
  assert.ok(configure.includes(`Default mode = \`${DEFAULT_MODE}\``), '"Default mode =" drifted');
  assert.ok(configure.includes(`Resolution: env var > config file > \`${DEFAULT_MODE}\`.`), '"Resolution:" line drifted');
});

test('ponytail-help env var and config examples resolve as documented', t => {
  const config = require('../hooks/ponytail-config');
  const configure = section(help, 'Configure Default Mode');
  const envMode = configure.match(/export PONYTAIL_DEFAULT_MODE=(\w+)/)[1];
  // The config example is used exactly as written: its fenced JSON goes to the path the card names.
  const docPaths = configure.match(/\*\*Config file\*\* \(`([^`]+)`, Windows: `([^`]+)`\)/);
  assert.ok(docPaths, 'config file paths not found');
  const json = configure.match(/```json\n([\s\S]*?)```/)[1];
  const fileMode = JSON.parse(json).defaultMode;
  assert.ok(new Set([envMode, fileMode, config.DEFAULT_MODE]).size === 3, 'examples must differ to test precedence');

  const keys = ['PONYTAIL_DEFAULT_MODE', 'XDG_CONFIG_HOME', 'HOME', 'USERPROFILE', 'APPDATA'];
  const saved = Object.fromEntries(keys.map(k => [k, process.env[k]]));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ponytail-help-'));
  t.after(() => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
    fs.rmSync(dir, { recursive: true, force: true });
  });
  for (const k of keys) delete process.env[k];
  process.env.HOME = process.env.USERPROFILE = process.env.APPDATA = dir;
  const documented = path.normalize(process.platform === 'win32'
    ? docPaths[2].replace('%APPDATA%', dir)
    : docPaths[1].replace(/^~/, dir));
  assert.equal(documented, config.getConfigPath(), 'documented config path is not where the resolver reads');

  assert.equal(config.getDefaultMode(), config.DEFAULT_MODE);
  fs.mkdirSync(path.dirname(documented), { recursive: true });
  fs.writeFileSync(documented, json);
  assert.equal(config.getDefaultMode(), fileMode);
  process.env.PONYTAIL_DEFAULT_MODE = envMode;
  assert.equal(config.getDefaultMode(), envMode, 'env var must beat the config file');
});

// A Windows checkout with core.autocrlf gives the docs CRLF endings; the facts must still parse.
test('doc facts hold on a CRLF checkout', { skip: !!process.env.PONYTAIL_DOC_FACTS_CHILD }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ponytail-crlf-'));
  try {
    fs.cpSync(root, dir, { recursive: true, filter: src => !/[\\/](\.git|node_modules)$/.test(src) });
    for (const rel of ['docs/agent-portability.md', 'skills/ponytail-help/SKILL.md']) {
      const p = path.join(dir, rel);
      fs.writeFileSync(p, fs.readFileSync(p, 'utf8').replace(/\r?\n/g, '\r\n'));
    }
    // Without NODE_TEST_CONTEXT the child reports its own failures in its exit status.
    const env = { ...process.env, PONYTAIL_DOC_FACTS_CHILD: '1' };
    delete env.NODE_TEST_CONTEXT;
    const r = spawnSync(process.execPath, ['--test', path.join(dir, 'tests', 'doc-facts.test.js')], { encoding: 'utf8', env });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /(#|ℹ) pass [1-9]/, 'child ran no tests');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
