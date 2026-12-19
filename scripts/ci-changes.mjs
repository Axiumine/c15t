#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Axiumine

// Tells the CI workflows whether a pull request changes documentation only, so that they skip the jobs
// that cannot be affected (database tests, build, static analysis, CodeQL, Semgrep, Qodana, dependency
// review). Called by .github/workflows/changes.yml, which the other workflows `need`.
//
//   node scripts/ci-changes.mjs   prints "docs_only=true|false" and appends it to $GITHUB_OUTPUT
//
// The answer is `true` only when the event is a pull request, git lists at least one changed file, and
// EVERY changed file is documentation (see isDocFile). Anything else, an error included, is `false`: a
// doubt runs the whole CI, it never skips a check.
//
// It reads the pull request's own changes from the merge commit that actions/checkout leaves
// (`git diff HEAD^1 HEAD`, with fetch-depth 2): the first parent is the tip of the base branch.

import { spawnSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const IMAGE_IN_DOCS = /^docs\/.+\.(png|jpe?g|gif|webp|svg)$/;

/** True for a file that is documentation: Markdown anywhere, or an image under docs/. Nothing else. */
export function isDocFile(file) {
  return file.endsWith('.md') || IMAGE_IN_DOCS.test(file);
}

/** True when the list is not empty and every file in it is documentation. */
export function isDocsOnly(files) {
  return files.length > 0 && files.every(isDocFile);
}

/** The files the pull request changes, or null when git cannot tell. Renames count as a delete and an add. */
export function changedFiles(exec = spawnSync) {
  const result = exec('git', ['diff', '--name-only', '--no-renames', '-z', 'HEAD^1', 'HEAD'], {
    encoding: 'utf8',
  });
  if (result.status !== 0) return null;
  return result.stdout.split('\0').filter((name) => name !== '');
}

/** What the workflow should do: `true` skips the code jobs. `io` is injectable for the tests. */
export function decide(env, io) {
  if (env['GITHUB_EVENT_NAME'] !== 'pull_request')
    return { docsOnly: false, why: 'not a pull request' };
  const files = io.changedFiles();
  if (files === null) return { docsOnly: false, why: 'git could not list the changed files' };
  if (files.length === 0) return { docsOnly: false, why: 'no changed files' };
  const code = files.filter((file) => !isDocFile(file));
  return code.length === 0
    ? { docsOnly: true, why: `${files.length} changed file(s), all documentation` }
    : {
        docsOnly: false,
        why: `${code.length} of ${files.length} changed file(s) are not documentation`,
      };
}

/** Command line entry. Returns the exit status. */
export function main(
  env = process.env,
  io = {
    changedFiles,
    out: (text) => process.stdout.write(`${text}\n`),
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- GITHUB_OUTPUT is set by the runner
    append: (file, text) => appendFileSync(file, text),
  },
) {
  const { docsOnly, why } = decide(env, io);
  io.out(`ci-changes: docs_only=${docsOnly} (${why})`);
  const output = env['GITHUB_OUTPUT'];
  if (output !== undefined && output !== '') io.append(output, `docs_only=${docsOnly}\n`);
  return 0;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main();
}
