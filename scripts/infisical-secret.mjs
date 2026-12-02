#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Axiumine

// Reads one secret from Infisical (https://infisical.com) and prints its value, so that `yarn qodana`
// (scripts/qodana.sh) can take QODANA_TOKEN from Infisical instead of the dotenv file:
//
//   node scripts/infisical-secret.mjs [SECRET_NAME]    SECRET_NAME defaults to QODANA_TOKEN
//
// Environment (env.example, docs/security-scanning.md section "Qodana"):
//   INFISICAL_CLIENT_ID, INFISICAL_CLIENT_SECRET   a Universal Auth machine identity; required
//   INFISICAL_PROJECT_ID                           the Infisical project that holds the secret; required
//   INFISICAL_ENVIRONMENT                          environment slug, default "prod"
//   INFISICAL_SECRET_PATH                          folder of the secret, default "/"
//   INFISICAL_SITE_URL                             default: Infisical Cloud; set it for a self-hosted server
//
// The value is the only thing on stdout, and it never goes anywhere else: not into stderr, not into an error
// message (a copy of the client secret is removed from error messages too). Exit status: 0 the value was
// printed, 1 Infisical could not give it, 2 wrong usage or no Infisical settings.

import { pathToFileURL } from 'node:url';

// nosemgrep: ajinabraham.njsscan.generic.hardcoded_secrets.node_secret -- the NAME of the secret to read, not a value
const DEFAULT_SECRET = 'QODANA_TOKEN';
// An environment variable name: the same shape for every secret that this repository keeps in a dotenv file.
const SECRET_NAME = /^[A-Z][A-Z0-9_]{0,63}$/;
const REQUIRED = ['INFISICAL_CLIENT_ID', 'INFISICAL_CLIENT_SECRET', 'INFISICAL_PROJECT_ID'];

/** The Infisical settings in `env`, with the names of the required ones that are empty or missing in `missing`. */
export function readConfig(env) {
  const {
    INFISICAL_CLIENT_ID: clientId = '',
    INFISICAL_CLIENT_SECRET: clientSecret = '',
    INFISICAL_PROJECT_ID: projectId = '',
    INFISICAL_ENVIRONMENT: environment = '',
    INFISICAL_SECRET_PATH: secretPath = '',
    INFISICAL_SITE_URL: siteUrl = '',
  } = env;
  const given = {
    INFISICAL_CLIENT_ID: clientId,
    INFISICAL_CLIENT_SECRET: clientSecret,
    INFISICAL_PROJECT_ID: projectId,
  };
  return {
    missing: REQUIRED.filter((name) => Reflect.get(given, name).trim() === ''),
    clientId: clientId.trim(),
    clientSecret: clientSecret.trim(),
    projectId: projectId.trim(),
    environment: environment.trim() || 'prod',
    secretPath: secretPath.trim() || '/',
    siteUrl: siteUrl.trim() || undefined,
  };
}

/** The Infisical SDK. It is loaded on demand: it pulls in the AWS SDK, which a plain `yarn qodana` never needs. */
export function loadInfisicalSdk() {
  return import('@infisical/sdk');
}

/** Logs in with Universal Auth and returns the value of the secret `name`. Throws when Infisical has none. */
export async function fetchSecret(name, config, loadSdk) {
  const { InfisicalSDK } = await loadSdk();
  const client = new InfisicalSDK(config.siteUrl === undefined ? {} : { siteUrl: config.siteUrl });
  const session = await client
    .auth()
    .universalAuth.login({ clientId: config.clientId, clientSecret: config.clientSecret });
  const secret = await session.secrets().getSecret({
    secretName: name,
    projectId: config.projectId,
    environment: config.environment,
    secretPath: config.secretPath,
    viewSecretValue: true,
  });
  const value = typeof secret.secretValue === 'string' ? secret.secretValue.trim() : '';
  if (value === '') throw new Error(`the secret ${name} is empty`);
  return value;
}

/** An error message that cannot carry the client secret. */
function errorText(error, config) {
  const message = error instanceof Error ? error.message : 'unknown error';
  // nosemgrep: ajinabraham.njsscan.generic.hardcoded_secrets.node_secret -- removes the client secret from an error message and puts '***' there; no secret is written in the code
  return message.replaceAll(config.clientSecret, '***');
}

export async function main(
  argv,
  env = process.env,
  io = {
    out: (text) => process.stdout.write(`${text}\n`),
    err: (text) => process.stderr.write(`${text}\n`),
  },
  loadSdk = loadInfisicalSdk,
) {
  const [name = DEFAULT_SECRET, ...extra] = argv;
  if (extra.length > 0 || !SECRET_NAME.test(name)) {
    io.err(
      'usage: infisical-secret.mjs [SECRET_NAME]   (SECRET_NAME is an environment variable name, default QODANA_TOKEN)',
    );
    return 2;
  }
  const config = readConfig(env);
  if (config.missing.length > 0) {
    io.err(`Infisical is not configured: set ${config.missing.join(', ')} (env.example).`);
    return 2;
  }
  try {
    io.out(await fetchSecret(name, config, loadSdk));
    return 0;
  } catch (error) {
    io.err(`could not read ${name} from Infisical: ${errorText(error, config)}`);
    return 1;
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}
