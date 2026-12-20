// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Axiumine

import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { changedFiles, decide, isDocFile, isDocsOnly, main } from './ci-changes.mjs';
import { run as exec } from './git-hooks.mjs';

const script = fileURLToPath(new URL('./ci-changes.mjs', import.meta.url));

/** Fixture helper: every path is inside a temporary directory that the calling test created. */
function put(file, text) {
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- fixture in a temporary directory
  writeFileSync(file, text);
}

test('Markdown anywhere and images under docs/ are documentation', () => {
  for (const file of [
    'README.md',
    'docs/installation.md',
    'apps/consent-api/CLAUDE.md',
    '.github/ci-tools/README.md',
    'docs/images/screenshot.png',
    'docs/images/a.b.svg',
    'docs/x.jpeg',
  ]) {
    assert.equal(isDocFile(file), true, file);
  }
});

test('code, configuration, workflows, scripts and images outside docs/ are not documentation', () => {
  for (const file of [
    'docs/run.sh',
    'docs/data.json',
    'docs/images/page.html',
    'docs/.png',
    'apps/dashboard-web/public/logo.png',
    'package.json',
    'yarn.lock',
    '.github/workflows/ci.yml',
    'scripts/ci-changes.mjs',
    'README.md.bak',
    'notes.MD',
    'docsx/a.png',
  ]) {
    assert.equal(isDocFile(file), false, file);
  }
});

test('a change is documentation only when it is not empty and every file is documentation', () => {
  assert.equal(isDocsOnly([]), false);
  assert.equal(isDocsOnly(['README.md', 'docs/a.md']), true);
  assert.equal(isDocsOnly(['README.md', 'package.json']), false);
});

/** A stand-in for spawnSync that records its call. */
function fakeGit(result) {
  const calls = [];
  const exec = (command, args, options) => {
    calls.push({ command, args, options });
    return result;
  };
  return { exec, calls };
}

test('changedFiles reads the diff between the first parent and the merge commit, with renames split', () => {
  const git = fakeGit({ status: 0, stdout: 'docs/a.md\0src/b ü.ts\0' });
  assert.deepEqual(changedFiles(git.exec), ['docs/a.md', 'src/b ü.ts']);
  assert.equal(git.calls.length, 1);
  assert.equal(git.calls[0].command, 'git');
  assert.deepEqual(git.calls[0].args, [
    'diff',
    '--name-only',
    '--no-renames',
    '-z',
    'HEAD^1',
    'HEAD',
  ]);
});

test('changedFiles gives an empty list for an empty diff and null when git fails', () => {
  assert.deepEqual(changedFiles(fakeGit({ status: 0, stdout: '' }).exec), []);
  assert.equal(changedFiles(fakeGit({ status: 128, stdout: '' }).exec), null);
  assert.equal(changedFiles(fakeGit({ status: null, stdout: '' }).exec), null);
});

const pr = { GITHUB_EVENT_NAME: 'pull_request' };
const withFiles = (files) => ({ changedFiles: () => files });

test('decide skips the code jobs only for a pull request of documentation files', () => {
  assert.deepEqual(decide(pr, withFiles(['docs/a.md', 'README.md'])), {
    docsOnly: true,
    why: '2 changed file(s), all documentation',
  });
});

test('decide runs everything when one file is not documentation, when there is none, or when git fails', () => {
  assert.deepEqual(decide(pr, withFiles(['docs/a.md', 'apps/x.ts', 'y.ts'])), {
    docsOnly: false,
    why: '2 of 3 changed file(s) are not documentation',
  });
  assert.deepEqual(decide(pr, withFiles([])), { docsOnly: false, why: 'no changed files' });
  assert.deepEqual(decide(pr, withFiles(null)), {
    docsOnly: false,
    why: 'git could not list the changed files',
  });
});

test('decide runs everything for any event that is not a pull request, without asking git', () => {
  const io = {
    changedFiles: () => {
      throw new Error('git must not be called');
    },
  };
  for (const env of [{}, { GITHUB_EVENT_NAME: 'push' }, { GITHUB_EVENT_NAME: 'schedule' }]) {
    assert.deepEqual(decide(env, io), { docsOnly: false, why: 'not a pull request' });
  }
});

/** main() with captured output and a captured $GITHUB_OUTPUT. */
function run(env, files) {
  const out = [];
  const appended = [];
  const status = main(env, {
    changedFiles: () => files,
    out: (text) => out.push(text),
    append: (file, text) => appended.push([file, text]),
  });
  return { status, out, appended };
}

test('main prints the answer and writes it to GITHUB_OUTPUT', () => {
  const result = run({ ...pr, GITHUB_OUTPUT: 'out/github-output' }, ['docs/a.md']);
  assert.equal(result.status, 0);
  assert.deepEqual(result.out, [
    'ci-changes: docs_only=true (1 changed file(s), all documentation)',
  ]);
  assert.deepEqual(result.appended, [['out/github-output', 'docs_only=true\n']]);
});

test('main writes false for a code change, and writes no file when GITHUB_OUTPUT is unset or empty', () => {
  const code = run({ ...pr, GITHUB_OUTPUT: 'out/github-output' }, ['a.ts']);
  assert.deepEqual(code.appended, [['out/github-output', 'docs_only=false\n']]);
  assert.deepEqual(run(pr, ['a.ts']).appended, []);
  assert.deepEqual(run({ ...pr, GITHUB_OUTPUT: '' }, ['a.ts']).appended, []);
});

test('the command line entry point reads a real merge commit and writes GITHUB_OUTPUT', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ci-changes-'));
  try {
    // Only PATH: a git hook (lefthook runs this test before a push) exports GIT_DIR and GIT_INDEX_FILE, and a
    // child that inherits them would commit into the repository being pushed instead of this temporary one.
    const env = { PATH: process.env.PATH };
    const git = (...args) =>
      exec('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.org', ...args], {
        cwd: dir,
        env,
      });
    git('init', '-q', '-b', 'main');
    put(join(dir, 'a.ts'), 'x\n');
    git('add', '.');
    git('commit', '-q', '-m', 'base');
    git('switch', '-q', '-c', 'topic');
    put(join(dir, 'README.md'), 'docs\n');
    git('add', '.');
    git('commit', '-q', '-m', 'docs');
    git('switch', '-q', 'main');
    git('merge', '-q', '--no-ff', '-m', 'merge', 'topic');
    const output = join(dir, 'github-output');
    const result = exec(process.execPath, [script], {
      cwd: dir,
      env: { ...env, GITHUB_EVENT_NAME: 'pull_request', GITHUB_OUTPUT: output },
    });
    assert.equal(result.status, 0);
    assert.match(result.stdout, /docs_only=true/);
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- fixture in a temporary directory
    assert.equal(readFileSync(output, 'utf8'), 'docs_only=true\n');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
