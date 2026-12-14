// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Axiumine

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mock, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { fetchSecret, loadInfisicalSdk, main, readConfig } from './infisical-secret.mjs';

const script = fileURLToPath(new URL('./infisical-secret.mjs', import.meta.url));

const ENV = {
  INFISICAL_CLIENT_ID: 'client-id',
  INFISICAL_CLIENT_SECRET: 'client-secret-value',
  INFISICAL_PROJECT_ID: 'project-id',
};

/** A stand-in for the SDK that records every call; `secretValue` is what getSecret answers. */
function fakeSdk(secretValue, { loginError, secretError } = {}) {
  const calls = { options: [], login: [], getSecret: [] };
  class InfisicalSDK {
    constructor(options) {
      calls.options.push(options);
    }
    auth() {
      return {
        universalAuth: {
          login: async (credentials) => {
            calls.login.push(credentials);
            if (loginError !== undefined) throw loginError;
            return {
              secrets: () => ({
                getSecret: async (query) => {
                  calls.getSecret.push(query);
                  if (secretError !== undefined) throw secretError;
                  return { secretValue };
                },
              }),
            };
          },
        },
      };
    }
  }
  return { calls, load: async () => ({ InfisicalSDK }) };
}

function capture() {
  const out = [];
  const err = [];
  return { out, err, io: { out: (text) => out.push(text), err: (text) => err.push(text) } };
}

test('readConfig fills in the defaults and trims every value', () => {
  assert.deepEqual(readConfig(ENV), {
    missing: [],
    clientId: 'client-id',
    clientSecret: 'client-secret-value',
    projectId: 'project-id',
    environment: 'prod',
    secretPath: '/',
    siteUrl: undefined,
  });
  const set = readConfig({
    INFISICAL_CLIENT_ID: ' a ',
    INFISICAL_CLIENT_SECRET: ' b ',
    INFISICAL_PROJECT_ID: ' c ',
    INFISICAL_ENVIRONMENT: ' staging ',
    INFISICAL_SECRET_PATH: ' /ci ',
    INFISICAL_SITE_URL: ' https://infisical.example.org ',
  });
  assert.equal(set.clientId, 'a');
  // nosemgrep: ajinabraham.njsscan.generic.hardcoded_secrets.node_secret -- test input, not a credential
  assert.equal(set.clientSecret, 'b');
  assert.equal(set.projectId, 'c');
  assert.equal(set.environment, 'staging');
  // nosemgrep: ajinabraham.njsscan.generic.hardcoded_secrets.node_secret -- test input, not a credential
  assert.equal(set.secretPath, '/ci');
  assert.equal(set.siteUrl, 'https://infisical.example.org');
});

test('readConfig names every required variable that is missing or blank', () => {
  assert.deepEqual(readConfig({}).missing, [
    'INFISICAL_CLIENT_ID',
    'INFISICAL_CLIENT_SECRET',
    'INFISICAL_PROJECT_ID',
  ]);
  assert.deepEqual(readConfig({ ...ENV, INFISICAL_CLIENT_SECRET: '   ' }).missing, [
    'INFISICAL_CLIENT_SECRET',
  ]);
});

test('fetchSecret logs in with Universal Auth, asks for the one secret and returns it trimmed', async () => {
  const sdk = fakeSdk('  the-token\n');
  const config = readConfig({
    ...ENV,
    INFISICAL_ENVIRONMENT: 'ci',
    INFISICAL_SECRET_PATH: '/qodana',
  });
  // nosemgrep: ajinabraham.njsscan.generic.hardcoded_secrets.node_secret -- test input, not a credential
  assert.equal(await fetchSecret('QODANA_TOKEN', config, sdk.load), 'the-token');
  assert.deepEqual(sdk.calls.options, [{}]);
  assert.deepEqual(sdk.calls.login, [
    { clientId: 'client-id', clientSecret: 'client-secret-value' },
  ]);
  assert.deepEqual(sdk.calls.getSecret, [
    {
      secretName: 'QODANA_TOKEN',
      projectId: 'project-id',
      environment: 'ci',
      secretPath: '/qodana',
      viewSecretValue: true,
    },
  ]);
});

test('fetchSecret passes a self-hosted server URL on to the SDK', async () => {
  const sdk = fakeSdk('v');
  await fetchSecret(
    'QODANA_TOKEN',
    readConfig({ ...ENV, INFISICAL_SITE_URL: 'https://infisical.example.org' }),
    sdk.load,
  );
  assert.deepEqual(sdk.calls.options, [{ siteUrl: 'https://infisical.example.org' }]);
});

test('fetchSecret throws, without any value, when the secret is empty or not a string', async () => {
  const config = readConfig(ENV);
  await assert.rejects(
    fetchSecret('QODANA_TOKEN', config, fakeSdk('  ').load),
    /the secret QODANA_TOKEN is empty/,
  );
  await assert.rejects(
    fetchSecret('QODANA_TOKEN', config, fakeSdk(undefined).load),
    /the secret QODANA_TOKEN is empty/,
  );
});

test('main prints the value and nothing else, and exits 0', async () => {
  const { out, err, io } = capture();
  assert.equal(await main([], ENV, io, fakeSdk('the-token').load), 0);
  assert.deepEqual(out, ['the-token']);
  assert.deepEqual(err, []);
});

test('main reads the secret that was asked for', async () => {
  const sdk = fakeSdk('v');
  assert.equal(await main(['OTHER_SECRET'], ENV, capture().io, sdk.load), 0);
  // nosemgrep: ajinabraham.njsscan.generic.hardcoded_secrets.node_secret -- test input, not a credential
  assert.equal(sdk.calls.getSecret[0].secretName, 'OTHER_SECRET');
});

test('main refuses a secret name that is not an environment variable name, and extra arguments', async () => {
  for (const argv of [['qodana_token'], ['1TOKEN'], ['A B'], ['--help'], ['A', 'B']]) {
    const { out, err, io } = capture();
    assert.equal(await main(argv, ENV, io, fakeSdk('v').load), 2, argv.join(' '));
    assert.deepEqual(out, []);
    assert.match(err.join('\n'), /^usage: infisical-secret\.mjs/);
  }
});

test('main exits 2, naming only the variables, when Infisical is not configured', async () => {
  const { out, err, io } = capture();
  assert.equal(
    await main([], { INFISICAL_CLIENT_SECRET: 'client-secret-value' }, io, fakeSdk('v').load),
    2,
  );
  assert.deepEqual(out, []);
  assert.equal(err.length, 1);
  assert.match(err[0], /set INFISICAL_CLIENT_ID, INFISICAL_PROJECT_ID \(env\.example\)/);
  assert.doesNotMatch(err[0], /client-secret-value/);
});

test('main exits 1 when Infisical fails, and an error message never carries the client secret', async () => {
  const leaky = new Error('401 for client-secret-value on https://infisical.example.org');
  const { out, err, io } = capture();
  assert.equal(await main([], ENV, io, fakeSdk('v', { loginError: leaky }).load), 1);
  assert.deepEqual(out, []);
  assert.equal(
    err[0],
    'could not read QODANA_TOKEN from Infisical: 401 for *** on https://infisical.example.org',
  );
});

test('main exits 1 for an empty secret and for something that is not an Error', async () => {
  const empty = capture();
  assert.equal(await main([], ENV, empty.io, fakeSdk('').load), 1);
  assert.match(empty.err[0], /the secret QODANA_TOKEN is empty/);
  const odd = capture();
  assert.equal(await main([], ENV, odd.io, fakeSdk('v', { secretError: 'boom' }).load), 1);
  assert.equal(odd.err[0], 'could not read QODANA_TOKEN from Infisical: unknown error');
});

test('main writes to the real stdout and stderr by default', async () => {
  const out = mock.method(process.stdout, 'write', () => true);
  const err = mock.method(process.stderr, 'write', () => true);
  try {
    assert.equal(await main([], ENV, undefined, fakeSdk('the-token').load), 0);
    assert.equal(await main(['bad name'], ENV, undefined, fakeSdk('v').load), 2);
  } finally {
    out.mock.restore();
    err.mock.restore();
  }
  assert.deepEqual(
    out.mock.calls.map((call) => call.arguments[0]),
    ['the-token\n'],
  );
  assert.match(String(err.mock.calls[0].arguments[0]), /^usage: /);
});

test('the real SDK loads and has the class that the script uses', async () => {
  assert.equal(typeof (await loadInfisicalSdk()).InfisicalSDK, 'function');
});

test('run as a program without settings, it says what is missing and exits 2 with an empty stdout', () => {
  const result = spawnSync(process.execPath, [script], {
    env: { PATH: process.env.PATH },
    encoding: 'utf8',
  });
  assert.equal(result.status, 2);
  assert.equal(result.stdout, '');
  assert.match(
    result.stderr,
    /Infisical is not configured: set INFISICAL_CLIENT_ID, INFISICAL_CLIENT_SECRET, INFISICAL_PROJECT_ID/,
  );
});
