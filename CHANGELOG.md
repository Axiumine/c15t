# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/), and this project
adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html). Until 1.0.0, minor versions may
contain breaking changes.

Release process: set `version` in the root `package.json` to `x.y.z`, move the entries from "Unreleased"
to a new `## [x.y.z] - YYYY-MM-DD` section, update the compare links at the bottom, merge that to `main`,
and push a `vX.Y.Z` tag on the merged commit. The release workflow refuses a tag that differs from the
`package.json` version, so bump it first (a pushed tag cannot be moved when the recommended tag ruleset is
on: see `docs/scorecard.md`). It then builds, signs and publishes the assets (the dashboard-web tarball must contain `THIRD-PARTY-NOTICES.md`; `scripts/release-package.sh` refuses to pack without it) and uses the section for that
version as the release notes. Security fixes get
their own "Security" heading and name the advisory.

## [Unreleased]

## [0.7.0] - 2027-01-02

### Added

- The dashboard header shows the c15t version that consent-api runs, under the title.

## [0.6.1] - 2027-01-01

The `v0.6.0` tag was never published: a release gate failed. This release holds its change.

### Added

- **Consent records can be deleted automatically when they get old.** Set `CONSENT_RETENTION_MONTHS` in
  `consent-api.env` (for example `72`). consent-api then deletes, a minute after it starts and once a day, consents and
  c15t audit entries older than that, and the subjects and policy decisions nothing uses any more, for every website,
  disabled ones too. Deletion cannot be undone. **Unset, the default, nothing is deleted**, as before. There is no
  database migration.

## [0.5.0] - 2026-12-30

### Changed

- The site overview shows **Consents by country** instead of "Consents by jurisdiction". c15t v3 always stores an empty
  jurisdiction, so the old chart showed `unknown` for every consent. The country was stored all along: consents given
  before this version are in the new chart too. `GET /api/sites/:siteKey/stats` returns `countries` in place of
  `jurisdictions`. There is no database migration.
- **What live sites on `eu-opt-in`, `eu-us-opt-out` and `global-preferences` show changes: visitors with Cloudflare's
  country code `XX` (no country data) or `T1` (Tor) now see the opt-in banner.** c15t takes these codes for ordinary
  countries without a rule, so before they got no banner, although unknown locations are meant to opt in. Every other
  location gets the same rule as before, and EU visitors who already chose are not asked again: c15t's fingerprints of
  a rule do not depend on the countries it matches. The labels of `eu-us-opt-out` and `global-preferences` now say
  what unknown locations get. Preset names do not change, and there is no database migration.
- CI reads the Qodana token from Infisical with the job's GitHub OIDC token, not from the GitHub secret
  `QODANA_TOKEN`. The Qodana job therefore runs on the self-hosted runners and holds `id-token: write`
  (`docs/security-scanning.md`, "Qodana"; decisions.md D12).

### Fixed

- Primary database connections (dashboard-api, `yarn db:migrate`, `yarn admin:create`, the consent-api site registry
  and its `LISTEN` connection) now use `target_session_attrs: 'primary'` instead of `'read-write'`, so a hot standby is
  rejected when the connection opens. postgres.js judges `'read-write'` by `default_transaction_read_only` alone, which
  a PostgreSQL 14+ standby leaves off. A primary with `default_transaction_read_only = on` is now accepted at connect
  time, and its writes fail with `25006`.

### Security

- `minimatch` 11.0.10 to 11.0.30, the `resolutions` pin (GHSA-p9q2-3w37-w9wr, medium, Dependabot alert 76, affects
  11.0.0 to 11.0.24: slow compile of some patterns). The pin is still needed: `@ts-morph/common`, type-coverage and
  Stryker allow 10.x, which GHSA-g3hv-75wg-m249 covers. It also moves `brace-expansion` 5.0.12 to 5.1.6 and
  `@isaacs/nonrecursive-glob-match` 1.1.0 to 1.1.14. All users are development tools. The matching changes in this
  range are edge cases (`.` and `..` path portions, a `[.]` class, `partial` with `matchBase`, escaping, Windows
  paths).

## [0.4.2] - 2026-12-29

### Changed

- Semgrep is pinned to 1.190.0 (was 1.182.1), the same version as the other Axiumine repositories. The lockfile
  `.github/ci-tools/semgrep/requirements.txt` is regenerated with `uv pip compile` (`opentelemetry-*` 1.37.0 to
  1.45.3, which Semgrep 1.190.0 declares). Semgrep declares `mcp==1.29.0` and `wcmatch~=8.3`, which have
  GHSA-qx49-fqc8-xw99 (HIGH) and GHSA-53pm-wgxf-c6qf, so the new `.github/ci-tools/semgrep/overrides.txt` keeps
  `mcp` 1.30.0 and `wcmatch` 13.0 as before. `.github/ci-tools/semgrep/osv-scanner.toml` and its six obsolete
  ignores are deleted. See `docs/security-scanning.md`.
- Dependencies are updated to their latest minor and patch releases (`@hono/node-server` 2.1.13,
  `postgres` 4.3.0, `better-auth` 1.7.32 and others). consent-api still answers 400 to an encoded dot segment in a
  path, but the server adapter now does it, with an empty body.
- c15t is updated to 3.4.0 (`@c15t/schema` 3.2.1). It needs no database migration.
- `hono` is updated to 5.0.5, a major release, for the three apps. The guards use `defineMiddleware` in place of the
  deprecated `createMiddleware`; the access tests pass unchanged. c15t keeps its own `hono` 4, now 4.13.28.

### Security

- `hono` 4.13.28, also the copy c15t uses, fixes GHSA-fchq-xxfc-3c5m (its AWS Lambda adapters, which this platform does not use).
- `semver` 6.3.2, a build-time dependency of the lockfile, fixes GHSA-rfgr-cjwv-66j6 (ReDoS in range parsing).

## [0.4.1] - 2026-12-28

### Changed

- The dashboard favicon is the project logo (a copy of `docs/images/logo.svg`) instead of a plain check mark.
- The Setup screen, `README.md` and `docs/adding-a-website.md` now warn that the banner blocks only what the website
  marks for it, and show how to gate scripts until consent. See `docs/adding-a-website.md`, "Block scripts until
  consent".

### Fixed

- The banner script tag now has `data-cfasync="false"` before `src`. Cloudflare ignores the attribute after `src`, so
  Rocket Loader could delay the banner. If Rocket Loader is on, update the tag on websites that already have it.
- The Setup screen and `docs/adding-a-website.md` gave the c15t v2 way to set `backendURL` for React. They now show
  `mode: hosted({ backendURL })` for `@c15t/react` and `c15t.config.ts` for `@c15t/nextjs`.

## [0.4.0] - 2026-12-24

**Upgrade note.** The migration `0002_world_presets` only widens the check on `app.site.policy_preset`, so release
0.3.0 still runs on the migrated database. It cannot read the two new values, though: before you roll back, set every
site that uses one of them back to an older preset, or the dashboard's site list fails and those sites are not served.

### Added

- Two website policy presets. `world-opt-in` asks every visitor, wherever they are, to opt in, and honors Global
  Privacy Control. `world-minimum` gives each country c15t has a rule for its own rule (opt-in, opt-out or opt-out
  with a notice; unknown locations, `XX` and Tor included, opt in) and every other country opt-out with no banner.
  Existing sites and the default, `eu-opt-in`, do not change. The presets are starting points, not legal advice;
  `world-minimum` covers only countries c15t has rules for, and US state and Quebec rules need Cloudflare's "Add
  visitor location headers". See `docs/adding-a-website.md`, "Policy presets".
- Alpine Linux (OpenRC) support. `infra/deploy.sh` picks OpenRC when there is no `systemctl` but an `rc-service`
  (`C15T_INIT=systemd|openrc` overrides). `infra/openrc/` has an init script for each systemd unit
  (`c15t-consent-api`, `c15t-dashboard-api`, `c15t-cloudflare-nft`) and the weekly Cloudflare refresh for crond
  (`c15t-cloudflare-ips`). `install` creates the user with `adduser`, makes the env files `root:root` (the init scripts
  read them as root, with a loader that never evaluates a value), enables the services and crond. nginx files go to
  `http.d` when there is no `conf.d` (`C15T_NGINX_CONF_D`). New `infra/test/openrc.test.sh`, run in CI. See
  `docs/installation.md`, "Supported distributions" and "Alpine Linux", and the table in `README.md`.
- FreeBSD support. `infra/deploy.sh` picks `INIT=freebsd` by `uname -s` (`C15T_INIT=freebsd` forces it): rc.d scripts in
  `infra/freebsd/` (`daemon(8)` as supervisor, `proccontrol -m nonewprivs`, the env file read as root), the weekly refresh
  as a periodic script (`800.c15t-cloudflare-ips`), `service` and `sysrc`, `pw` for the user, every default path below
  `/usr/local`. The Cloudflare allowlist is a pf table and a pf rules file (`pfctl -T replace`), written by
  `update-cloudflare-ips.sh`. BSD userland: `mv -h`, `stat -f %m`, `rm -x`, a `sed` and a `chmod` that FreeBSD accepts.
  Tested on a FreeBSD 15.2 virtual machine. New `infra/test/freebsd.test.sh`, run in CI.
- The infra test scripts run on FreeBSD as well as Linux (no `stat -c`, `find -printf` or `sed -i`).
- `docs/installation.md` lists the supported distributions, with notes for Fedora and RHEL (nginx not started after
  install, Node 26, `noexec` `/tmp`, SELinux and firewalld, untested) found by a full run on Fedora 45.
- `yarn qodana` can read `QODANA_TOKEN` from [Infisical](https://infisical.com): when the token is not in the
  environment and `INFISICAL_CLIENT_ID`, `INFISICAL_CLIENT_SECRET` and `INFISICAL_PROJECT_ID` are set, `scripts/qodana.sh`
  runs the new `scripts/infisical-secret.mjs` (Universal Auth through the `@infisical/sdk` devDependency, 5.3.1). The
  script prints the value and nothing else, and has its own tests in `yarn test:scripts-coverage` (100% coverage). The
  SDK is loaded only when Infisical is used. The SDK asks for `zod` ^3, which has an advisory (GHSA-mrhx-c7xc-m3w5), so a
  `resolutions` entry makes it use `zod` 4.6.7 like the rest of the tree. See `docs/security-scanning.md`, "Qodana", and
  `env.example`.
- Visual regression spec, `e2e/visual.spec.ts`: four dashboard screenshots (login on desktop and phone, the sites list,
  the account page) compared with committed baselines. It has its own Playwright project and script,
  `yarn test:e2e:visual`, and is not part of `yarn test:e2e`, because the dashboard uses system fonts and a baseline is
  only valid on the platform that made it. The baselines are made on the GitHub runner image by the manual workflow
  `.github/workflows/visual.yml` (`update` and `verify`); see `docs/quality-gates.md`, "Visual regression". The four
  baselines are committed in `e2e/__screenshots__/`; the run id in the rendered text is pinned to a fixed value instead
  of masked, because a mask moves with the width of the random text under it.

### Changed

- Contributors: the Git hooks are light (a secret guard, format and lint before a commit; types and static checks
  before a push; no tests). Qodana, mutation testing, the Playwright suite and the nginx container test now run in CI
  for a `v*` tag, and a release is published only when they and the other checks pass
  (`docs/decisions.md` D12).
- `deploy.sh` stops before the build when nginx is not running (the switch reloads it). Before, the first deploy on
  a host whose nginx was installed but not started built, migrated, switched and then rolled back.
- `infra/deploy.sh uninstall` on a host where `install` ran but no deploy did says the app directory is empty instead
  of "kept the contents ... Is C15T_APP_DIR the directory you deployed to?".
- `install` needs `cmp` and `useradd` (or `adduser`) and stops with `missing tool: <name>`. The Requirements say so.
- The nginx step now says the `conf.d` include must be inside `http { }`.
- `deploy.sh` checks before the build that `TMPDIR` (or `/tmp`) allows running programs. On a `noexec` file system
  the build used to stop about ten seconds in with `permission denied: tsc`. `missing tool: <name>` says so when
  `deploy.sh` itself runs under `sudo`, where `PATH` is `secure_path` (no `/usr/local/bin` on the RHEL family).
- `deploy.sh` warns before the build when SELinux is enforcing and nginx may not connect to the services
  (`httpd_can_network_connect` off): the health checks bypass nginx, so such a host looked healthy and answered 503.
  Fedora 45 with SELinux enforcing, firewalld and a reboot is tested; the docs list what it needs.
- `deploy.sh` warns before the build when nginx is older than 1.25.1 (Ubuntu 24.04 has 1.24, RHEL 9 has 1.20): the
  dashboard vhost uses `http2 on;`, which an older nginx rejects. The docs name the two ways out.
- RHEL family: tested on Rocky Linux 9.9 and AlmaLinux 10.3 containers. `docs/installation.md` and `README.md` say
  which nginx, Node and PostgreSQL modules to enable, correct the SELinux notes (the `http_port_t` label alone does not
  let nginx reach the upstreams; `httpd_can_network_connect` does), and say not to run `sudo infra/deploy.sh`.
- Minor and patch updates of 24 dependencies, among them `postgres` 4.1.0 -> 4.2.0, better-auth 1.7.29 -> 1.7.30,
  hono 4.13.23 -> 4.13.24, Vite 8.3.8 -> 8.4.1 and recharts 3.11.2 -> 3.11.3. The migration runner no longer relies on
  a transaction having no `begin` (4.2.0 adds one, which opens a savepoint), and the dashboard's test setup gives
  jsdom elements a size, which recharts now measures.
- `@c15t/backend` and `@c15t/cli` 3.2.2 -> 3.3.0, `@c15t/schema` 3.1.3 -> 3.2.0. The backend code differs only in its
  version string.
- `yarn install` no longer reports eight of the nine YN0086 peer-dependency problems. `packageExtensions` in the Yarn
  rc file marks the unused peers of `hono-openapi`, `@standard-community/standard-json`,
  `@standard-community/standard-openapi` and `@hono/standard-validator` as optional, and gives `type-coverage` the
  `typescript` peer it forgot. The last one stays: two of those packages ask for `effect` ^3 while `@c15t/backend` uses
  4.0.0, and a package extension cannot change a peer range.
- Minor and patch updates of the development and runtime dependencies: better-auth 1.7.14 to 1.7.18 (the password
  hashing code is unchanged; the four exposed endpoints and the options in use are unaffected), Vite 8.3.6, Tailwind CSS
  4.3.4, lucide-react 1.66.0, @tanstack/react-query 5.105.3, @electric-sql/pglite 0.5.15, Biome 2.6.5 (the `$schema`
  URLs follow), knip 6.44.1, type-coverage 2.31.2 and globals 17.14.0.
- `@c15t/backend` and `@c15t/cli` 3.2.0 -> 3.2.2 and `@c15t/schema` 3.1.1 -> 3.1.3, moved as one set. The `@c15t/backend`
  `dist/` differs only in `version.js`. `@c15t/schema` replaces `structuredClone` with a small `copyPlainData` in the
  policy presets and `Object.hasOwn` with `Object.prototype.hasOwnProperty.call`; the `@c15t/cli` change is its version
  string. The CORS and `trustedOrigins` code, the `domain` check on a consent save, the API-key comparison, the subject
  routes and the IP and geo header handling are unchanged, so the statements in `CLAUDE.md`, `docs/security-model.md`
  and `docs/assurance-case.md` still hold and now name 3.2.2. `@effect/sql-pg` stays at 4.0.0.
- Minor and patch updates, second round: hono 4.13.18 and @hono/node-server 2.1.7, better-auth 1.7.20 (the password
  hashing and `dist/crypto/password.mjs` are unchanged; the admin `createUser` now creates the user and its credential
  account in one transaction), @electric-sql/pglite 0.5.16, Vite 8.3.8, Vitest and @vitest/coverage-v8 5.1.0,
  @vitejs/plugin-react 6.2.1, Tailwind CSS 4.3.5, @tanstack/react-query 5.107.1, lucide-react 1.70.0,
  @testing-library/user-event 14.6.9, Biome 2.6.6 (the `$schema` URLs follow), Playwright 1.65.0, knip 6.44.2 and
  typescript-eslint 8.72.2. The lockfile keeps one `hono` entry (`yarn dedupe hono`), so c15t's own Hono app gets 4.13.18
  too. The local end-to-end specs (auth-roles, headers-robots, a11y) pass on these versions.
- `postgres` (postgres.js) 3.4.9 -> 4.1.0, a rewrite of the pool, the connection and the protocol below the same API. The
  options the failover rules rely on (`target_session_attrs`, `connect_timeout`, `keep_alive`, `max_lifetime`, `onnotify`,
  `onclose`, `LISTEN`) were checked against a real primary and hot standby: same behaviour, and the failover errors now
  carry more detail (a session killed by the server rejects with `57P01`, an idle connection that was cut with
  `CONNECTION_CLOSED` and `57P01` as its cause), all of them already in `isFailoverError`. Code changes: `onnotice` is
  `false` instead of a no-op function (`ParsedOptions` no longer lists it), and the integration test passes arrays with
  `${ xs }::text[]` because `sql.array()` is gone. A pool with `prefer-standby` now falls back to a non-standby host, so
  `DATABASE_URL_DASHBOARD_REPLICA` may point at a plain server. `target_session_attrs: 'read-write'` still accepts a hot
  standby on PostgreSQL 14 and later, as it did in 3.4.9: it only looks at `default_transaction_read_only`.
- The dashboard favicon (`apps/dashboard-web/public/favicon.svg`) uses the brand color `#2563eb`, the color of the
  project logo in `docs/images/`, instead of `#256abf`.
- The dashboard theme uses the brand color too: `--primary` (both color schemes) and the light `--link` in
  `apps/dashboard-web/src/styles.css` are `#2563eb` instead of `#256abf`. White text on it has a contrast of 5.17:1,
  and it has 4.90:1 on the page background (WCAG AA needs 4.5:1). The hover shades and the dark `--link` are unchanged.
  The three visual baselines that show a primary button (`login-light`, `login-phone-dark`, `account-dark`) were made
  again for it.

### Removed

- `yarn qodana` (`scripts/qodana.sh`) and the Infisical token reader that only it used. Qodana runs in CI only.

### Fixed

- Alpine: `c15t-cloudflare-nft` used `use nftables`, which starts the `nftables` service when only this one is enabled
  (Alpine 3.25). That loads the stock ruleset, and new SSH connections time out. It is now `after nftables`.
- `deploy.sh` ran `git` for the release id and the export with its error hidden, so a checkout that another user owns
  (`doas infra/deploy.sh`, "dubious ownership") was deployed as a plain copy of the working tree under a timestamp,
  with uncommitted and untracked files. It now stops with git's message and the two ways out.
- `uninstall` on OpenRC and FreeBSD no longer says it stops and disables `cloudflare-ips.timer` (there is no timer),
  and `uninstall --remove-cloudflare` on FreeBSD says the pf table stays until a reboot or `pfctl -t c15t_cloudflare -T kill`.
- Documentation from the Debian 12, Ubuntu 22.04 and 26.04, Fedora 44, Oracle Linux 9, Alpine 3.23 and FreeBSD 14.5 runs: memory for
  the first `yarn install`, `libatomic1`, `ssl_reject_handshake` needing nginx 1.19.4, PostgreSQL 16 from PGDG on
  Debian 12 and Ubuntu 22.04, the corepack link on RHEL, Node 24 on Alpine 3.23, the stock nftables ruleset on Alpine,
  `sudo service ... status`, `/etc/pf.conf` and PostgreSQL `trust` on FreeBSD.
- `c15t-cloudflare-nft.service` did not start at boot on SELinux (Fedora, the RHEL family): `NoNewPrivileges=yes` makes
  SELinux refuse the transition of `nft` to `iptables_t` (`status=203/EXEC`), so the allowlist was missing after a reboot
  and ports 80 and 443 were open to everyone. The unit now sets `NoNewPrivileges=no` (root, `CAP_NET_ADMIN` only).
- A deploy whose new release crash-loops left consent-api down: systemd refused the revert's restart with `Start request
  repeated too quickly`, so the previous release was not healthy either. Every restart now resets the failed state first.
  Found on Debian 13 and Ubuntu 24.04, 3 runs out of 3.
- `update-cloudflare-ips.sh` restored the previous real-IP file with `mv` from a temporary directory when `nginx -t`
  rejected the new one. On SELinux that keeps the `tmp_t` label, which nginx cannot read; it now writes the file next
  to its destination like every other write.
- `uninstall` on busybox (`rm` without `--one-file-system`) deleted nothing below `releases/` and failed. It now checks
  `/proc/mounts` for a mount below `releases/` instead.
- CI: the Semgrep, Trivy and Qodana install steps remove their tool directory in `RUNNER_TEMP` before they create
  it. A self-hosted runner that kept the directory of an earlier job failed every security scan.
- CI: the Qodana job clears `RUNNER_TEMP/qodana` before the scan. On the `proxmox1` runner a JetBrains Runtime
  directory left by an earlier job made every scan stop with `failed to compute Qodana JBR path`.
- `SECURITY.md`, `docs/installation.md` and the release notes now name the minimum `slsa-verifier`, 2.7.0.
  slsa-github-generator v2.1.0 records the provenance in Rekor as a DSSE entry, which older versions cannot read:
  they fail with `unexpected tlog entry type: expected intoto:0.0.2, got dsse:0.0.1`. Every release so far
  (v0.1.0 to v0.3.0) verifies with 2.7.1.

### Security

- Trivy found 22 HIGH `node-tar` 7.5.22 vulnerabilities in `yarn.lock` (23 Dependabot alerts, 43 to 60 and 62 to 66; fixed
  in tar 8.0.0, one of them in 8.0.2). They were listed in `.trivyignore` because `tar` is a lockfile-only
  dependency of `node-gyp`, which Yarn adds for the macOS-only `fsevents`, and is never installed. Forcing tar 8 did
  not work with `node-gyp` 13.1.0 (tar 8 changed `extract()`). `node-gyp` 13.2.0 depends on tar `^8.0.2`, so the lock
  entry of `node-gyp@npm:latest` was resolved again: `node-gyp` 13.1.0 to 13.2.0, `tar` 7.5.22 to 8.1.8. The 22
  `.trivyignore` lines are gone, and Trivy and `yarn npm audit` report nothing.
- `minimatch` 11.0.8 to 11.0.10, the `resolutions` pin (GHSA-3924-r96c-gp9w, low, Dependabot alert 61, affects 11.0.6
  to 11.0.9). It is a development-tool dependency only, as before.
- `minimatch` 11.0.1 to 11.0.8, the `resolutions` pin that covers every copy in the tree (CVE-2026-140008, quadratic
  compile time for a long wildcard pattern; fixed in 11.0.7, and 11.0.8 is the version Dependabot alert #42 names;
  GitHub alerts #40 and #42). It also moves `@isaacs/nonrecursive-glob-match` 1.0.3 to 1.1.0, and the lockfile still
  holds one `minimatch`. All users are development tools (ESLint, `@eslint/config-array`, typescript-estree,
  eslint-plugin-sonarjs, type-coverage, Stryker, `@ts-morph/common`); none ships in a release asset, and they call only
  `minimatch()` and `Minimatch#match()`. 11.0.8 drops Node 18 (the repository runs Node 26), makes `minimatch()` cache
  its compiled patterns, and throws a `RangeError` when a brace expansion passes `braceExpandMax`; the only removed
  public type is `Minimatch#partsMatch`, which nothing here calls.
- `hono` 4.13.14 to 4.13.16 and `@hono/node-server` 2.1.5 to 2.1.6, in every workspace and in the single `hono` copy
  that `@c15t/backend` uses (the lockfile held a second, older one). The advisories: RegExpRouter skipped wildcard
  middleware for paths with an encoded line terminator (GHSA-h7mg-cq63-vhpq; consent-api and dashboard-api register
  their guards with `app.use('*' | '/api/*', ...)`, so this one reached the code), `mount()` could forward a path past
  scoped middleware, `validator('form')` skipped validation for some multipart bodies, `csrf()` ignored hyperlink
  auditing pings, and the `css` helper did not escape a split closing tag; for `@hono/node-server`, a backslash in the
  request path was parsed as a separator (GHSA-jpvv-r467-5p4w) and a socket error during a WebSocket upgrade was
  unhandled. The code uses neither `mount()`, `validator('form')`, `csrf()`, `css` nor WebSocket upgrades, and
  consent-api already refuses a backslash in the path. A raw backslash now gets the server's own 400 (a
  `RequestError` in `@hono/node-server`) before the app's JSON error.

## [0.3.0] - 2026-11-02

Moves the c15t stack to 3.2.0, which changes two consent-api answers: a consent save whose `domain` field the site's
domains do not cover gets `400 DOMAIN_NOT_ALLOWED`, and `POST`/`PATCH /subjects` without a JSON body get `415`. Adds
mutation testing, ESLint and the other quality gates, Qodana and git hooks, and resolves the `qs` and `minimatch`
advisories. 39 source files were split into smaller modules with the same behaviour; dashboard-api and dashboard-web
behave as in 0.2.0.

### Added

- Mutation testing with StrykerJS 10.1.1 (exact pins, Apache-2.0; the vitest runner and the TypeScript checker):
  `yarn mutation` runs incrementally on the logic files of `packages/shared`, `packages/db`, consent-api and
  dashboard-api, on PGlite only (`stryker.config.mjs` removes the database variables), and fails below a score of
  90 (`thresholds.break`). `.github/workflows/mutation.yml` runs it weekly (Mondays) and on demand on the
  self-hosted runners, with the incremental file in `actions/cache` and the HTML report as an artifact. It is not a
  pull request check. New tests pin what the surviving mutants had shown to be unpinned: the zod contracts, the
  environment messages, the request guard, the registry bookkeeping, the failover classification, audit, validation
  and range handling. Measured scores and what still survives: `docs/quality-gates.md`.
- Vitest snapshots of the dashboard API's JSON shapes and of the CSV export bytes
  (`apps/dashboard-api/src/api-snapshots.test.ts`, run on PGlite and on a real database; volatile values are
  replaced by labels in `src/testing/normalize.ts`). A changed snapshot is a contract change.
- `docs/local-database.md`: a PostgreSQL for development, the tests and the e2e suite. It lists which suites need a
  real database and what happens when the variables are missing, how to run a throwaway server without root, how to
  create the roles and a separate test database, the connection URLs, every environment variable (dotenv file versus
  shell, and Yarn's precedence rules, including the nested-checkout trap), the commands for the tests and Playwright,
  the CI equivalent, safety rules and a troubleshooting table.
- Quality gates beyond Biome and `tsc`, all passing with zero findings and documented in `docs/quality-gates.md`: ESLint
  (typescript-eslint `strictTypeChecked`, sonarjs, security, no-unsanitized, complexity and size rules), knip,
  type-coverage (100%), FTA, a code-caps ratchet (`scripts/check-code-caps.ts`), Semgrep and Trivy (`docs/security-scanning.md`).
  CI has a new "Static analysis" job and a "Security scan" workflow.
- JetBrains Qodana (`jetbrains/qodana-js`) as an advisory static-analysis layer: `qodana.yaml`, a token-guarded workflow
  (`.github/workflows/qodana.yml`: push to `main`, pull requests, weekly, manual; skipped with a notice when the
  `QODANA_TOKEN` repository secret is missing, so it is not a required check) and `yarn qodana` (`scripts/qodana.sh`).
  It has never run with a token: its quality gate is a placeholder ceiling until the first real result is read
  (`docs/security-scanning.md`, "Qodana").
- Git hooks with lefthook, installed by `yarn install`: pre-commit (Biome, SPDX, code caps, shellcheck), commit-msg
  (DCO sign-off), pre-push (typecheck, analysers, tests at 100% coverage, scans).

### Changed

- `@c15t/backend` and `@c15t/cli` 3.1.0 -> 3.2.0 and `@c15t/schema` 3.1.0 -> 3.1.1, moved as one set (Dependabot had
  bumped only `@c15t/schema`, which left two copies of it and of `@c15t/translations` in the lockfile). `@effect/sql-pg`
  stays at the 4.0.0 peer. The geo, client-IP and `/init` override handling, the options consent-api passes, the
  migrations and the database schema are unchanged, so `request-guard.ts` and `c15t.generated.ts` stay as they are.
  New in 3.2.0: `trustedOrigins` (our `site.domains`) also gates consent saves, so a `POST /subjects` whose `domain`
  field the list does not cover gets `400 DOMAIN_NOT_ALLOWED`; `POST`/`PATCH /subjects` without a JSON body get `415`.
  `CLAUDE.md`, `docs/security-model.md`, `docs/assurance-case.md` and `docs/cryptography.md` were re-checked against
  3.2.0 and updated.
- The FTA maintainability cap is now 50 (was 65): 39 source files in consent-api, dashboard-api, dashboard-web and
  `packages/*` were split into smaller modules, with the same behaviour and the same tests. The size-cap ratchet
  (`.code-caps-baseline.json`) is down to three remaining violations. Source pointers in the documentation follow
  the moved symbols.
- The README is a front page again (about 150 lines, 50 of them the architecture diagram). The text moved unchanged into `docs/decisions.md` (D1 to D11),
  `docs/dashboard.md` (roles, data model, screens, API), `docs/configuration.md`, `docs/getting-started.md`,
  `docs/adding-a-website.md` and `docs/status.md` (status and open questions). The "Security notes" bullets were
  already in `docs/security-model.md`; its two missing sentences were added there. Every pointer follows the move:
  "README D9" in code comments is now "docs/decisions.md D9", and the links in `docs/`, `CLAUDE.md`,
  `CONTRIBUTING.md`, `SUPPORT.md` and the OpenSSF evidence file were updated. `GOVERNANCE.md` now says that
  architecture decisions are recorded in `docs/decisions.md`.

### Fixed

- The message of the consent-api integration tests for a missing database variable (`apps/consent-api/src/testing/db.ts`)
  named `yarn workspace @consent/consent-api test`, which fails with `command not found: vitest`. It now names
  `yarn vitest run --project consent-api`.
- The comments in `infra/postgres/init.sql` and `scripts/ci-bootstrap-db.sh`, and `docs/database-setup.md`, said that a
  role with `CREATEROLE` and `CREATEDB` can run the bootstrap. On PostgreSQL 16 and newer only a superuser can (the
  `ALTER ROLE ... NOSUPERUSER` statements stop with `permission denied to alter role`).

### Security

- Resolved `qs` to 6.16.2 for `typed-rest-client`, which `@stryker-mutator/core` pulls in and which pins 6.15.1
  ([GHSA-q8mj-m7cp-5q26](https://github.com/advisories/GHSA-q8mj-m7cp-5q26),
  [GHSA-4mjr-xmp4-gh2g](https://github.com/advisories/GHSA-4mjr-xmp4-gh2g),
  [GHSA-x5fp-wj9c-mxmx](https://github.com/advisories/GHSA-x5fp-wj9c-mxmx) and
  [GHSA-6pq8-jhm2-2vcw](https://github.com/advisories/GHSA-6pq8-jhm2-2vcw), denial of service and an array-limit
  bypass). Mutation testing is a development tool and ships in no release asset.
- `.github/ci-tools/semgrep/osv-scanner.toml` ignores the five MEDIUM advisories that Semgrep's own pins hold in its
  lockfile (`mcp` 1.29.0, `opentelemetry-api` 1.37.0), each with a reason and an `ignoreUntil` date, so the Scorecard
  Vulnerabilities check matches the dismissed Dependabot alerts. `docs/security-scanning.md` has a new section,
  "Semgrep lockfile advisories".
- Resolved every `minimatch` in the tree to 11.0.1, not only the one under `@ts-morph/common`
  ([GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249), fixed only in 11.x). The quality-gate
  tools added in 0.2.0 (ESLint, `@eslint/config-array`, typescript-eslint, eslint-plugin-sonarjs, type-coverage) had
  brought back 10.2.6. All of them are development tools and none ships in a release asset. They call only
  `minimatch()` and `Minimatch#match()`, which 11.x keeps; 11.x drops `makeRe`, `AST` and `matchOne`, which none of
  them uses.

## [0.2.0] - 2026-11-01

Adds `deploy.sh install` and `uninstall`, the security and cryptography documentation, a reproducible-build check and
a 100% coverage gate. There is no intended change in the behaviour of consent-api, dashboard-api or dashboard-web:
the code changes are test-driven clean-ups, with the same behaviour.

### Added

- `infra/deploy.sh install` and `uninstall` (both with `--dry-run`; `--purge-config` and `--remove-cloudflare` for uninstall;
  uninstall keeps the host-wide Cloudflare real_ip file and nftables allowlist unless `--remove-cloudflare` is given),
  tested by `infra/test/uninstall.test.sh` in CI, and `docs/installation.md` with the install, upgrade, rollback, uninstall
  and release-verification steps.
- `docs/assurance-case.md` (threat model, trust boundaries, design principles and common weaknesses, each tied to code and a
  test, with the known gaps) and `docs/cryptography.md` (where each algorithm is chosen and who can change it).
  `docs/security-model.md` now records that c15t 3.1.0 `GET` and `PATCH /subjects/:id` need no key.
- `scripts/verify-reproducible-build.sh` and the CI job "Reproducible build": two clean builds of the same commit,
  from different directories, time zones and file times, must give byte-identical `dist/` trees and release files
  (tarballs, SBOMs, `SHA256SUMS`). `CONTRIBUTING.md` documents it.
- `CONTRIBUTING.md`: a "Code review" section (how a review is done, what is checked, what makes a change
  acceptable, who reviews) and a "Where to start" section for new contributors.

### Changed

- The README is shorter. The production steps and the nginx listings moved to `docs/installation.md` ("Setting up by hand",
  "What a deploy does") and the new `docs/nginx.md`, and the license explanation moved to the new `docs/licensing.md`; the content
  is the same. The README keeps short "Production" and "License" sections and a "Documentation" index.
- Test coverage of all hand-written source in `apps/*/src` and `packages/*/src` is now 100% (statements,
  branches, functions and lines), including the process entry points, and `vitest.config.ts` enforces it, so
  CI fails when a change leaves code untested. A few unreachable defensive branches were removed instead of
  being excluded; behaviour is unchanged. Two flaky tests (`admin-create`, `ddl`) are now deterministic.

### Security

- Resolved `minimatch` to 11.0.1 for the `@ts-morph/common` that `@c15t/cli` pulls in
  ([GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249), a denial of service through glob
  parts amplification; fixed only in 11.x). The affected code is the migration CLI, a development tool: it is
  not part of any release asset. Dependabot cannot open this update itself because the dependency is transitive.

## [0.1.0] - 2026-10-30

First release. The project is pre-1.0: minor versions may contain breaking changes.

### Added

- The platform itself: consent-api (one c15t instance per registered site), dashboard-api (Hono and Better
  Auth, admin and read-only user roles), dashboard-web (React single-page app), the shared packages, the
  PostgreSQL layer (`app` and `c15t` schemas) and `infra/` (nginx, systemd, `deploy.sh` with rollback).
- Licensed under AGPL-3.0-or-later, with an SPDX header in every source file and `REUSE.toml` for the
  rest (`scripts/add-spdx-headers.mjs`).
- Community and project-health files: `SECURITY.md`, `CONTRIBUTING.md` (DCO sign-off), `CODE_OF_CONDUCT.md`,
  `GOVERNANCE.md`, `SUPPORT.md`, `CODEOWNERS`, issue and pull-request templates.
- GitHub Actions: CI (typecheck, lint, unit tests, build, integration tests against PostgreSQL,
  coverage), CodeQL, dependency review, OpenSSF Scorecard, and a release workflow that signs release
  assets with cosign, attaches SLSA provenance and a CycloneDX SBOM.
- Dependabot configuration for GitHub Actions and npm.
- Property-based (fuzz) tests with fast-check for the security-sensitive parsing and validation code.
- Documentation: `docs/architecture.md`, `docs/security-model.md`, `docs/dependency-policy.md`,
  `docs/database-setup.md`, `docs/scorecard.md`, `docs/openssf-best-practices.md`.

### Changed

- The coverage report counts every source file under `apps/*/src` and `packages/*/src`. Entry points that no
  test imports (the servers, `admin-create`, `migrate`, `main.tsx`) now show up at 0% instead of being left
  out.
- README: the getting-started steps begin with `git clone`.

### Fixed

- Code scanning alerts in scripts and tests: a file-system race in `scripts/add-spdx-headers.mjs`, biased
  random subject ids in the end-to-end helpers, a script end-tag pattern in an end-to-end spec that
  HTML parsers accept more loosely, an incomplete path sanitization in the route coverage test, and an
  absolute checkout path reaching a shell command in `scripts/check-dco.test.mjs`.
- The cursor pagination fuzz test no longer times out on a loaded CI runner.

[Unreleased]: https://github.com/Axiumine/c15t/compare/v0.7.0...HEAD
[0.7.0]: https://github.com/Axiumine/c15t/compare/v0.6.1...v0.7.0
[0.6.1]: https://github.com/Axiumine/c15t/compare/v0.5.0...v0.6.1
[0.5.0]: https://github.com/Axiumine/c15t/compare/v0.4.2...v0.5.0
[0.4.2]: https://github.com/Axiumine/c15t/compare/v0.4.1...v0.4.2
[0.4.1]: https://github.com/Axiumine/c15t/compare/v0.4.0...v0.4.1
[0.4.0]: https://github.com/Axiumine/c15t/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/Axiumine/c15t/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/Axiumine/c15t/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/Axiumine/c15t/releases/tag/v0.1.0
