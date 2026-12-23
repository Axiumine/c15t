// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Axiumine

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  hasSignoff,
  installHooks,
  isSignoffLine,
  main,
  run,
  secretKind,
  stagedSecrets,
} from './git-hooks.mjs';

const script = fileURLToPath(new URL('./git-hooks.mjs', import.meta.url));

// Fixture helpers: every path is inside a temporary directory that the calling test created.
function put(file, text) {
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- fixture in a temporary directory
  writeFileSync(file, text);
}
function mkdirp(dir) {
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- fixture in a temporary directory
  mkdirSync(dir, { recursive: true });
}
/** The value for `key` in a plain object used as a lookup table, or `fallback`. */
function lookup(table, key, fallback) {
  return Object.hasOwn(table, key) ? Reflect.get(table, key) : fallback;
}

test('a sign-off line is "Signed-off-by: " + a name + an address in angle brackets that ends the line', () => {
  assert.equal(isSignoffLine('Signed-off-by: Ada Lovelace <ada@example.org>'), true);
  assert.equal(isSignoffLine('Signed-off-by: A <b <c@d.e>'), true);
  for (const line of [
    'signed-off-by: Ada <ada@example.org>',
    'Signed-off-by: Ada <ada@example.org> ',
    'Signed-off-by: Ada Lovelace',
    'Signed-off-by: <ada@example.org>',
    'Signed-off-by:  <ada@example.org>',
    'Signed-off-by: Ada <adaexample.org>',
    'Signed-off-by: Ada <@example.org>',
    'Signed-off-by: Ada <ada@>',
    'Signed-off-by: Ada <a da@example.org>',
    'Signed-off-by: Ada <a>b@c.d>',
    '',
  ]) {
    assert.equal(isSignoffLine(line), false, line);
  }
});

test('a commit message needs a Signed-off-by line with a name and an email', () => {
  assert.equal(hasSignoff('feat: x\n\nSigned-off-by: Ada Lovelace <ada@example.org>\n'), true);
  assert.equal(
    hasSignoff(
      'feat: x\n\nbody\n\nSigned-off-by: Ada <ada@example.org>\nCo-Authored-By: B <b@c.d>',
    ),
    true,
  );
  assert.equal(hasSignoff('feat: x\n'), false);
  assert.equal(hasSignoff('feat: x\n\nSigned-off-by: Ada Lovelace\n'), false);
  assert.equal(hasSignoff('feat: x\n\nSigned-off-by: <ada@example.org>\n'), false);
  assert.equal(hasSignoff('feat: x\n\nSigned-off-by: Ada <ada@example.org> trailing\n'), false);
});

test('comment lines of the message file do not count, merges and autosquash commits are exempt', () => {
  assert.equal(hasSignoff('feat: x\n# Signed-off-by: Ada <ada@example.org>\n'), false);
  assert.equal(hasSignoff("Merge branch 'a' into b\n"), true);
  assert.equal(hasSignoff('fixup! feat: x\n'), true);
  assert.equal(hasSignoff('squash! feat: x\n'), true);
  assert.equal(hasSignoff('amend! feat: x\n'), true);
  assert.equal(hasSignoff('Merged nothing\n'), false);
});

test('run returns the exit status and trimmed output, and null when the command cannot start', () => {
  const ok = run(process.execPath, ['-e', 'console.log("  hi  ")']);
  assert.deepEqual(ok, { status: 0, stdout: 'hi' });
  assert.equal(run(process.execPath, ['-e', 'process.exit(3)']).status, 3);
  assert.deepEqual(run(join(tmpdir(), 'c15t-no-such-command-xyz'), []), {
    status: null,
    stdout: '',
  });
});

/** installHooks with a scripted `exec`: `answers` maps "command arg ..." to { status, stdout }. */
function install(answers, { env = {}, withLefthook = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'c15t-hooks-'));
  try {
    if (withLefthook) {
      mkdirp(join(root, 'node_modules', '.bin'));
      put(join(root, 'node_modules', '.bin', 'lefthook'), '');
    }
    const calls = [];
    const exec = (command, args, options) => {
      const key = [
        command === join(root, 'node_modules', '.bin', 'lefthook') ? 'lefthook' : command,
        ...args,
      ].join(' ');
      calls.push({ key, cwd: options.cwd === root });
      return lookup(answers, key, { status: 1, stdout: '' });
    };
    return { message: installHooks({ env, root, exec }), calls };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const inside = { 'git rev-parse --is-inside-work-tree': { status: 0, stdout: 'true' } };
const noHooksPath = { 'git config --get core.hooksPath': { status: 1, stdout: '' } };

test('install does nothing in CI or when asked to skip, and does not even look at git', () => {
  for (const env of [{ CI: 'true' }, { C15T_SKIP_HOOKS: '1' }]) {
    const { message, calls } = install({}, { env });
    assert.match(message, /skipped \(CI or C15T_SKIP_HOOKS=1\)/);
    assert.deepEqual(calls, []);
  }
  assert.match(
    install(
      { ...inside, ...noHooksPath, 'lefthook install': { status: 0, stdout: '' } },
      { env: { C15T_SKIP_HOOKS: '0' } },
    ).message,
    /installed/,
  );
});

test('install skips a tree that is not a git checkout', () => {
  assert.match(install({}).message, /not a git checkout/);
  assert.match(
    install({ 'git rev-parse --is-inside-work-tree': { status: 0, stdout: 'false' } }).message,
    /not a git checkout/,
  );
});

test('install leaves a clone alone when core.hooksPath is set', () => {
  const { message } = install({
    ...inside,
    'git config --get core.hooksPath': { status: 0, stdout: '.githooks' },
  });
  assert.match(message, /core\.hooksPath is set to \.githooks/);
});

test('install skips when the lefthook binary is missing', () => {
  assert.match(
    install({ ...inside, ...noHooksPath }, { withLefthook: false }).message,
    /lefthook is not installed/,
  );
});

test('install runs lefthook in the repository root and reports success or failure', () => {
  const good = install({
    ...inside,
    ...noHooksPath,
    'lefthook install': { status: 0, stdout: '' },
  });
  assert.match(good.message, /installed/);
  assert.deepEqual(
    good.calls.map((call) => call.key),
    ['git rev-parse --is-inside-work-tree', 'git config --get core.hooksPath', 'lefthook install'],
  );
  assert.ok(good.calls.every((call) => call.cwd));
  assert.match(
    install({ ...inside, ...noHooksPath, 'lefthook install': { status: 2, stdout: '' } }).message,
    /install failed/,
  );
});

test('installHooks has working defaults: it reports something for the real checkout and never throws', () => {
  assert.match(installHooks({ env: { CI: 'true' } }), /^git hooks: /);
});

/** main() with captured output; `files` maps a path to the message file's text. */
function cli(argv, files = {}) {
  const out = [];
  const err = [];
  const status = main(argv, {
    out: (text) => out.push(text),
    err: (text) => err.push(text),
    read: (file) => lookup(files, file, ''),
    install: () => 'git hooks: stand-in',
    secrets: () => lookup(files, 'secrets', []),
  });
  return { status, out, err };
}

test('main commit-msg passes a signed message and rejects an unsigned one with the fix', () => {
  const files = { good: 'x\n\nSigned-off-by: Ada <ada@example.org>\n', bad: 'x\n' };
  assert.deepEqual(cli(['commit-msg', 'good'], files), { status: 0, out: [], err: [] });
  const bad = cli(['commit-msg', 'bad'], files);
  assert.equal(bad.status, 1);
  assert.match(bad.err.join('\n'), /Signed-off-by/);
  assert.match(bad.err.join('\n'), /git commit -s --amend/);
});

test('main install prints the outcome and exits 0 even if nothing was installed', () => {
  assert.deepEqual(cli(['install']), { status: 0, out: ['git hooks: stand-in'], err: [] });
});

test('main prints the usage for anything else', () => {
  for (const argv of [[], ['commit-msg'], ['nope']]) {
    const result = cli(argv);
    assert.equal(result.status, 2);
    assert.match(result.err.join(''), /usage/);
  }
});

test('the command line entry point exits with the status of main', () => {
  const dir = mkdtempSync(join(tmpdir(), 'c15t-hooks-cli-'));
  try {
    const message = join(dir, 'COMMIT_EDITMSG');
    put(message, 'feat: x\n');
    const bad = run(process.execPath, [script, 'commit-msg', message]);
    assert.equal(bad.status, 1);
    put(message, 'feat: x\n\nSigned-off-by: Ada <ada@example.org>\n');
    assert.equal(run(process.execPath, [script, 'commit-msg', message]).status, 0);
    assert.equal(run(process.execPath, [script]).status, 2);
    assert.equal(
      run(process.execPath, [script, 'install'], {
        cwd: dir,
        env: { PATH: process.env.PATH, CI: 'true' },
      }).status,
      0,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// The fake secrets are put together at run time, so that no scanner finds one in this file.
const fake = (prefix, length, fill = 'A') => `${prefix}${fill.repeat(length)}`;
const dashes = '-'.repeat(5);

test('secretKind recognises keys and tokens, and leaves placeholders alone', () => {
  for (const line of [
    `${dashes}BEGIN OPENSSH PRIVATE KEY${dashes}`,
    fake('AKIA', 16),
    fake('ghp_', 36),
    fake('github_pat_', 60),
    fake('npm_', 36),
    fake('AGE-SECRET-KEY-1', 20),
    fake('BETTER_AUTH_SECRET=', 32, 'f'),
    fake('export QODANA_TOKEN="', 40, 'e'),
    fake('# BETTER_AUTH_SECRET=', 32, 'f'),
    fake('  BETTER_AUTH_SECRET: ', 32, 'f'),
    `${fake('  "C15T_ADMIN_API_KEY": "', 32, 'f')}",`,
    fake('Environment=PGPASSWORD=', 24, 'f'),
    `${fake('DATABASE_URL_DASHBOARD=postgresql://dashboard:', 24, 'f')}@db.internal:5432/c15t`,
  ]) {
    assert.notEqual(secretKind(line), null, line.slice(0, 12));
  }
  for (const line of [
    '',
    'BETTER_AUTH_SECRET=',
    '# BETTER_AUTH_SECRET=',
    'BETTER_AUTH_SECRET: z.string().min(32),',
    ['C15T_ADMIN_API_KEY: ', '{{ secrets.C15T_ADMIN_API_KEY }}'].join('$'),
    'DATABASE_URL_C15T=postgresql://c15t_api:<password>@db.internal/c15t',
    `${fake('DATABASE_URL_C15T=postgresql://c15t_api:test-', 24)}@localhost/c15t`,
    'DATABASE_URL_C15T=',
    'PGPASSWORD=ci-only-throwaway-admin-password',
    ['PGPASSWORD=', '{{ env.CI_PG_ADMIN_PASSWORD }}'].join('$'),
    fake('BETTER_AUTH_SECRET=test-', 32),
    fake('ghp_', 10),
  ]) {
    assert.equal(secretKind(line), null, line);
  }
});

/** A throwaway repository with `files` staged; returns what the guard says about it. */
function stage(files, prepare = () => {}) {
  const root = mkdtempSync(join(tmpdir(), 'c15t-secrets-'));
  try {
    assert.equal(run('git', ['init', '--quiet'], { cwd: root }).status, 0);
    prepare(root);
    for (const [name, text] of Object.entries(files)) {
      mkdirp(dirname(join(root, name)));
      put(join(root, name), text);
    }
    assert.equal(run('git', ['add', '--force', '--all'], { cwd: root }).status, 0);
    return stagedSecrets({ root });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test('stagedSecrets names a secret file and an added secret, and never prints the value', () => {
  const token = fake('ghp_', 36);
  const found = stage({
    '.env': 'A=1\n',
    'certs/server.pem': 'x\n',
    'src/a.ts': `const a = '${token}';\nconst b = '${token}';\n`,
    'env.example': '# QODANA_TOKEN=\n',
    'empty.txt': '',
  });
  assert.deepEqual(found, [
    '.env: a secret file must not be committed',
    'certs/server.pem: a secret file must not be committed',
    'src/a.ts: looks like it adds a GitHub token',
  ]);
  assert.ok(!found.join(' ').includes(token));
  assert.deepEqual(stage({ 'a.txt': '++ plain\n' }), []);
});

test('stagedSecrets looks past a NUL byte, a space before a name and a symlink that becomes a file', () => {
  const token = fake('ghp_', 36);
  assert.deepEqual(stage({ 'blob.bin': `\0\n${token}\n` }), [
    'blob.bin: looks like it adds a GitHub token',
  ]);
  assert.deepEqual(stage({ ' lead.txt': `${token}\n` }), [
    ' lead.txt: looks like it adds a GitHub token',
  ]);
  const commitLink = (root) => {
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- fixture in a temporary directory
    symlinkSync('nowhere', join(root, 'key'));
    const git = (...args) =>
      run('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.org', ...args], { cwd: root });
    assert.equal(git('add', 'key').status, 0);
    assert.equal(git('commit', '--quiet', '--no-verify', '-m', 'link').status, 0);
    rmSync(join(root, 'key'));
  };
  assert.deepEqual(stage({ key: `${token}\n` }, commitLink), [
    'key: looks like it adds a GitHub token',
  ]);
});

test('stagedSecrets refuses to pass when git cannot be read', () => {
  assert.throws(
    () => stagedSecrets({ exec: () => ({ status: 128, stdout: '' }) }),
    /could not read the staged change/,
  );
});

test('main secrets exits 0 on a clean change and 1 with the finding and the way out', () => {
  assert.deepEqual(cli(['secrets']), { status: 0, out: [], err: [] });
  const bad = cli(['secrets'], { secrets: ['.env: a secret file must not be committed'] });
  assert.equal(bad.status, 1);
  assert.match(bad.err.join('\n'), /\.env: a secret file/);
  assert.match(bad.err.join('\n'), /LEFTHOOK_EXCLUDE=secrets/);
});
