#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Axiumine

// Helpers for the Git hooks that lefthook runs (lefthook.yml, docs/quality-gates.md):
//
//   node scripts/git-hooks.mjs commit-msg <message file>   fails unless the commit carries a DCO sign-off
//   node scripts/git-hooks.mjs secrets                     fails when the staged change adds a secret
//   node scripts/git-hooks.mjs install                     installs the hooks; never fails, never overrides
//
// `install` runs as the root `postinstall`, so it must not break `yarn install` where there is nothing to
// install: CI, a release tarball or `git archive` source tree (no .git), a clone whose owner points
// `core.hooksPath` somewhere else, or a machine where the optional lefthook binary did not install.

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const SIGNOFF_PREFIX = 'Signed-off-by: ';
// Merge commits carry no sign-off (scripts/check-dco.sh skips them too). fixup!, squash! and amend! commits
// are folded into another commit by `git rebase --autosquash` before they are pushed.
const EXEMPT_SUBJECT = /^(Merge |fixup! |squash! |amend! )/;

/** True for "Signed-off-by: Name <email>": a name, then an address in angle brackets that ends the line. */
export function isSignoffLine(line) {
  if (!line.startsWith(SIGNOFF_PREFIX) || !line.endsWith('>')) return false;
  const open = line.lastIndexOf(' <');
  if (open < SIGNOFF_PREFIX.length) return false;
  const name = line.slice(SIGNOFF_PREFIX.length, open);
  const email = line.slice(open + 2, -1);
  const at = email.indexOf('@');
  return name.trim() !== '' && at > 0 && at < email.length - 1 && !/[<>\s]/.test(email);
}

/** True when the commit message has a sign-off line (comment lines do not count), or is exempt (see above). */
export function hasSignoff(message) {
  const lines = message.split('\n').filter((line) => !line.startsWith('#'));
  return EXEMPT_SUBJECT.test(lines.join('\n')) || lines.some(isSignoffLine);
}

// Files that hold secrets by convention. The committed templates (env.example, infra/test/test.env) do not match.
const SECRET_NAMES = new Set([
  '.env',
  '.envrc',
  '.npmrc',
  '.netrc',
  '.pgpass',
  'id_rsa',
  'id_dsa',
  'id_ecdsa',
  'id_ed25519',
  'credentials.json',
]);
const SECRET_SUFFIX = /\.(?:pem|key|p12|pfx|jks)$/;

// Narrow on purpose: a guard that fires on placeholders gets skipped. Semgrep (p/secrets) and Trivy look
// wider, before a push and in CI.
const SECRET_VALUES = [
  ['a private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['an AWS access key id', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ['a GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{36}|github_pat_\w{60})/],
  ['an npm token', /\bnpm_[A-Za-z0-9]{36}\b/],
  ['an age secret key', /AGE-SECRET-KEY-1[0-9A-Z]{20}/],
];
const ENV_SECRETS = new Set([
  'QODANA_TOKEN',
  'BETTER_AUTH_SECRET',
  'C15T_ADMIN_API_KEY',
  'PGPASSWORD',
  'INFISICAL_CLIENT_SECRET',
]);
// A literal value: not a variable, not a <placeholder>. After `:` (YAML, object literals) it must also look like
// a token and end the line, so that `NAME: z.string().min(16)` does not count.
const LITERAL = /^[^\s"'$<]{16}/;
const TOKEN = /^[\w+/=-]{16,}["']?,?$/;
const URL_PASSWORD = /:\/\/[^:/\s]+:([^@\s$<{]{12,})@/;
const PLACEHOLDER = /^(?:test|dummy|fake|example|placeholder|changeme|throwaway|ci-only|your[-_])/i;

/** True for a path that is a secret file by its name. */
function isSecretPath(file) {
  const folders = file.split('/');
  const name = folders.pop();
  if (folders.includes('secrets') || SECRET_NAMES.has(name)) return true;
  return name.startsWith('.env.') || SECRET_SUFFIX.test(name);
}

/** `NAME=value` or `NAME: value`, also commented out, after `export` or in systemd's `Environment=`. */
function assignment(line) {
  const text = line
    .trim()
    .replace(/^#+ */, '')
    .replace(/^export /, '')
    .replace(/^Environment="?/, '');
  const at = text.search(/[=:]/);
  if (at === -1) return null;
  const value = text.slice(at + 1).trim();
  return {
    name: text.slice(0, at).replaceAll(/["']/g, '').trim(),
    operator: text.charAt(at),
    value: value.replace(/^["']/, ''),
  };
}

/** True for a secret variable or a database URL of this repository with a real-looking value. */
function isEnvSecret(line) {
  const found = assignment(line);
  if (found === null) return false;
  const { name, operator, value } = found;
  if (name.startsWith('DATABASE_URL')) {
    const password = URL_PASSWORD.exec(value)?.[1];
    return password !== undefined && !PLACEHOLDER.test(password);
  }
  const shape = operator === '=' ? LITERAL : TOKEN;
  return ENV_SECRETS.has(name) && shape.test(value) && !PLACEHOLDER.test(value);
}

/** What the added line looks like it holds, or null. */
export function secretKind(line) {
  if (isEnvSecret(line)) return 'a secret in an env line';
  return SECRET_VALUES.find(([, pattern]) => pattern.test(line))?.[0] ?? null;
}

/** Runs a command; returns its exit status and stdout, trimmed unless `raw` (status is null when it cannot start). */
export function run(command, args, { raw = false, ...options } = {}) {
  const result = spawnSync(command, args, { encoding: 'utf8', ...options });
  const stdout = result.stdout ?? '';
  return { status: result.status, stdout: raw ? stdout : stdout.trim() };
}

/** Output of a git command about the index. Throws when git fails: a guard that could not look must not pass. */
function staged(exec, root, args) {
  const result = exec('git', ['--literal-pathspecs', 'diff', '--cached', ...args], {
    cwd: root,
    maxBuffer: 256 * 1024 * 1024,
    // A file name can start with a space.
    raw: true,
  });
  if (result.status !== 0) throw new Error('git could not read the staged change');
  return result.stdout;
}

/** The kinds of secret that the added lines of one staged file look like. */
function addedSecrets(exec, root, file) {
  // --text: a NUL byte must not hide the rest of a file. T: a symlink replaced by a regular file.
  const flags = [
    '-U0',
    '--text',
    '--no-color',
    '--no-ext-diff',
    '--no-textconv',
    '--diff-filter=ACMRT',
  ];
  const lines = staged(exec, root, [...flags, '--', file]).split('\n');
  // Everything before the first hunk is the header ("+++ b/<file>" included).
  const firstHunk = lines.findIndex((line) => line.startsWith('@@'));
  if (firstHunk === -1) return [];
  const added = lines.slice(firstHunk).filter((line) => line.startsWith('+'));
  return [...new Set(added.map((line) => secretKind(line.slice(1))).filter(Boolean))];
}

/**
 * One message per staged file that is, or adds, a secret. Messages name the file and the kind, never the
 * value.
 */
export function stagedSecrets({ root = process.cwd(), exec = run } = {}) {
  const names = staged(exec, root, ['--name-only', '-z', '--diff-filter=ACMRT']);
  return names
    .split('\0')
    .filter(Boolean)
    .flatMap((file) => {
      if (isSecretPath(file)) return [`${file}: a secret file must not be committed`];
      return addedSecrets(exec, root, file).map((kind) => `${file}: looks like it adds ${kind}`);
    });
}

/** Why there is nothing to install here, or null when the hooks should be installed. */
function skipReason({ env, root, exec, lefthook }) {
  if (env['CI'] || env['C15T_SKIP_HOOKS'] === '1') return 'CI or C15T_SKIP_HOOKS=1';
  if (exec('git', ['rev-parse', '--is-inside-work-tree'], { cwd: root }).stdout !== 'true') {
    return 'not a git checkout';
  }
  const hooksPath = exec('git', ['config', '--get', 'core.hooksPath'], { cwd: root }).stdout;
  if (hooksPath !== '') return `core.hooksPath is set to ${hooksPath}`;
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- the path is the repository root plus a fixed name
  return existsSync(lefthook) ? null : 'lefthook is not installed';
}

/**
 * Installs the lefthook-managed hooks into this clone. Returns a one-line message saying what was done
 * or why nothing was; it only reports problems, so a failed hook install never fails `yarn install`.
 */
export function installHooks({ env = process.env, root = process.cwd(), exec = run } = {}) {
  const lefthook = join(root, 'node_modules', '.bin', 'lefthook');
  const reason = skipReason({ env, root, exec, lefthook });
  if (reason !== null) return `git hooks: skipped (${reason})`;
  const result = exec(lefthook, ['install'], { cwd: root });
  return result.status === 0
    ? 'git hooks: installed (lefthook.yml; skip one run with LEFTHOOK=0 or git --no-verify)'
    : 'git hooks: lefthook install failed; run `yarn lefthook install` to see why';
}

/** Command line entry. Returns the exit status; `io` is injectable for the tests. */
export function main(
  argv,
  io = {
    out: (text) => process.stdout.write(`${text}\n`),
    err: (text) => process.stderr.write(`${text}\n`),
    read: readFileSync,
    install: installHooks,
    secrets: stagedSecrets,
  },
) {
  const [command, file] = argv;
  if (command === 'install') {
    io.out(io.install());
    return 0;
  }
  if (command === 'commit-msg' && file !== undefined) {
    if (hasSignoff(io.read(file, 'utf8'))) return 0;
    io.err('commit-msg: no "Signed-off-by: Name <email>" line (Developer Certificate of Origin).');
    io.err('Amend with `git commit -s --amend`, or commit with `git commit -s`.');
    return 1;
  }
  if (command === 'secrets') {
    const found = io.secrets();
    if (found.length === 0) return 0;
    for (const message of found) io.err(`pre-commit: ${message}`);
    io.err('Keep secrets in the env file. A false positive: LEFTHOOK_EXCLUDE=secrets git commit.');
    return 1;
  }
  io.err('usage: git-hooks.mjs install | secrets | commit-msg <message file>');
  return 2;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
