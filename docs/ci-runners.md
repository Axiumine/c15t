<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- Copyright (C) 2026 Axiumine -->

# CI runners

Where each workflow runs, what a runner host needs, and why CI of a public repository on self-hosted runners
is gated by a maintainer's approval.

## Where each workflow runs

**Dependabot pull requests are the exception to the table below.** Every job they start runs on the organisation's
CI runners outside the LAN (label `dependabot-ci`, nothing else): `changes`, *Docs (SPDX headers)*, *Verify*,
*Static analysis*, *Reproducible build*, *Test*, both CodeQL jobs, DCO, dependency review, Semgrep and Trivy. Those
hosts need what the table of ["What a runner host needs"](#what-a-runner-host-needs) lists, Docker included. The
fork check comes first. Only Dependabot's own update jobs stay on GitHub, and PR-Agent is skipped.

| Workflow | Runner |
|---|---|
| `ci.yml` jobs `verify`, `static-analysis` and `reproducible`, `dco.yml`, `dependency-review.yml`, `security-scan.yml` (Semgrep, Trivy) | The organisation's self-hosted runners (`[self-hosted, Linux, X64]`, the `Default` runner group). A pull request from a fork, or one whose head repository cannot be read, runs on `ubuntu-24.04` instead. |
| `codeql.yml` | The organisation's runners with the `codeql` label (`["codeql"]`), same fork fallback. CodeQL has needed up to 6 GB of RAM for this repository. |
| `ci.yml` job `test` (PostgreSQL container) | The same self-hosted runners (`[self-hosted, Linux, X64]`), for their Docker. A pull request from a fork, or one whose head repository cannot be read, runs on `ubuntu-24.04` instead. |
| `mutation.yml` (StrykerJS) | The same Docker-capable self-hosted runners, always: plain `[self-hosted, Linux, X64]`, no fork fallback. It starts only for a release (`release.yml`, a `v*` tag) and on `workflow_dispatch`, never on `pull_request` or `pull_request_target`, so a fork cannot make it run. It is not a pull request check. A release waits while no such runner is online. |
| `qodana.yml` | The same Docker-capable self-hosted runners, always: plain `[self-hosted, Linux, X64]`, no fork fallback. It reads its token from Infisical, which does not answer a GitHub-hosted runner. It starts only for a release (`release.yml`, a `v*` tag) and on `workflow_dispatch`, never on `pull_request` or `pull_request_target`, so a fork cannot make it run. It is not a pull request check. A release waits while no such runner is online. |
| `e2e.yml` (Playwright, nginx container) | GitHub-hosted `ubuntu-24.04`, always. It starts for a release and on `workflow_dispatch`. |
| `visual.yml` (screenshot baselines) | GitHub-hosted `ubuntu-24.04`, always: no fork fallback and no self-hosted label. It starts only on `workflow_dispatch`, never on `pull_request`, and it is not a pull request check. It starts its own PostgreSQL with `scripts/ci-start-postgres.sh` (random port) and needs Docker, `psql` and `ss` from the runner image. |
| `reproducible-arm64.yml` | GitHub-hosted `ubuntu-24.04-arm`, always: the self-hosted runners are all x86_64. It starts on `workflow_dispatch` and on a pull request that changes the workflow itself. It is a report, not a gate. |
| `release.yml`, `scorecard.yml` | GitHub-hosted. The gates that `release.yml` calls keep their own runners (rows above): `ci.yml`, `security-scan.yml`, `qodana.yml` and `mutation.yml` on the self-hosted runners. A release needs them online. |

Load of the mutation run: Stryker starts one test worker per core by default; the workflow passes
`--concurrency 4` so a 8 to 12 CPU host stays usable for other jobs. A cold run needs about 8 minutes on 32 cores, and took 41 minutes on the first self-hosted run (an 8 CPU runner with `--concurrency 4`). The job has a 90 minute limit.
The job removes its `.stryker-tmp` sandbox at the end (the runner is persistent), and a killed job can leave
it behind. It needs no database and no port (PGlite only), and nothing beyond the tools in the table below.

The Qodana job pulls the linter image (1.2 GB, pinned by digest), which stays on the host. Everything else of a
run is removed at its end: the linter container, the results, caches and CLI under the job's temporary folder,
and the workspace ([`security-scanning.md`](./security-scanning.md), "Qodana").

Why these stay hosted:

- **Visual regression.** The screenshot baselines are only valid on the platform that made them (the dashboard uses
  system fonts), so they are made and checked on one fixed runner image. The fonts of a persistent self-hosted
  host change with the host ([`quality-gates.md`](./quality-gates.md), "Visual regression").
- **The end-to-end jobs.** They need Docker, Chromium's system libraries need root, and a fresh VM
  carries nothing over from an earlier job.
- **Scorecard.** The action's README says the job that publishes results "should run on one of the Ubuntu
  hosted runners", and its API may reject results from anything else (the step then only logs a warning).
- **Release.** The SLSA generator is a reusable workflow that picks its own runner, so it cannot move. The
  build, signing and release jobs stay next to it because the signature and the provenance are meant to
  describe a build on a fresh VM. Releases only run on tags, so this costs little.

## The trust model

The self-hosted runners are persistent, and they are shared with the organisation's other repositories (the
`Default` runner group and the `dependabot` group, which holds some of the `codeql` runners, allow public repositories). GitHub advises using self-hosted runners with private
repositories only, because the code of a pull request from a fork can run on them. This repository accepts that
risk on one condition:

- **Fork pull requests need a maintainer's approval.** Settings, Actions, General, "Fork pull request
  workflows from outside collaborators" is set to "Require approval for all external contributors". Nothing
  from a fork runs on any runner until a maintainer approves the run.
- **The `runs-on` expression is not a security boundary.** On a `pull_request` event GitHub uses the workflow
  file of the pull request, so a fork can change `runs-on`. The expression only keeps an *unchanged* workflow
  of a fork on a GitHub-hosted VM, and it fails safe (hosted) when the head repository is unknown.
- **Before you approve a run, read the whole diff**, not only `.github/`. CI executes `package.json`
  scripts and dependency lifecycle scripts (`yarn install`), `yarn.lock` and `.yarnrc.yml`, `scripts/**` and
  `infra/test/**`. If you are not sure, do not approve.
- Workflows ask for `contents: read` only, check out with `persist-credentials: false`, and pull requests
  from forks never receive secrets.
- A compromised runner reaches the other jobs on that host, with their secrets. That is the residual risk.
  The way to remove it is a runner that only this repository can use: a repository-level ephemeral runner on
  its own VM with its own label, and `allows_public_repositories` switched off on the `Default` and `dependabot` groups.

## What a runner host needs

| Tool | Used by |
|---|---|
| Docker (the runner user can reach the daemon) | the test job's PostgreSQL container (`scripts/ci-start-postgres.sh`), the Qodana linter container |
| `git` | every checkout |
| `curl`, `tar`, `sha256sum` | the Trivy install in `security-scan.yml`, the Qodana CLI install in `qodana.yml` |
| `python3` and `python3-venv` | Semgrep (`python3 -m venv`), the Infisical reader of `qodana.yml` |
| `psql` (`postgresql-client`) | `scripts/ci-bootstrap-db.sh` |
| `ss` (`iproute2`) | `scripts/ci-start-postgres.sh` and `infra/test/nginx-snippet.test.sh` pick a port nobody listens on |

A runner that has only the `codeql` label runs only CodeQL, so it needs `git` but not Docker.

Node.js is not installed on the hosts and is not needed: every job that runs `node` gets the version in `.nvmrc`
from `actions/setup-node`, the CodeQL JavaScript analysis included (its extractor starts `node`). On Debian and Ubuntu the two
packages that are usually missing are installed with:

```bash
sudo apt-get install -y python3-venv postgresql-client
```

Checked on 2026-11-01 with a throwaway workflow on a branch: six jobs of 40 seconds each, so that every runner
took at least one, each printing the version of the tools above. The branch, the run and its logs were
deleted afterwards. Repeat that when a runner is added or rebuilt.

## Cache retention

GitHub evicts an Actions cache entry that was not used for 7 days (the default), and `mutation.yml` restores its
incremental file only when it runs: for a release or by hand. A lost file costs a 41 minute cold run, so the
retention is 30 days. It is a setting, not a workflow file, and it is capped by the organisation's value, so both
are set (Settings, Actions, General, "Cache" at the organisation and at the repository):

```bash
gh api -X PUT orgs/Axiumine/actions/cache/retention-limit -F max_cache_retention_days=30
gh api -X PUT repos/Axiumine/c15t/actions/cache/retention-limit -F max_cache_retention_days=30
gh api repos/Axiumine/c15t/actions/cache/retention-limit   # check
```

The size limit (10 GB per repository) still evicts the oldest entries first. The two entries `mutation.yml` keeps
are about 300 KiB each.

## Ports

CI never uses a fixed port, because jobs of several repositories share a host, and a fixed port (5432 for
PostgreSQL) would meet another job or a PostgreSQL that runs on the host.

- The test job's PostgreSQL container gets a random free port from 50001 to 60999, published on `127.0.0.1`
  only (`scripts/ci-start-postgres.sh`). `scripts/ci-bootstrap-db.sh` requires `PGPORT` and has no default.
- The Playwright stack (`e2e/support/ports.ts`) and `infra/test/nginx-snippet.test.sh` pick from the same
  range, and prove each port free first. The range ends at 60999, the end of the kernel's ephemeral range
  (`/proc/sys/net/ipv4/ip_local_port_range`): the firewall of the self-hosted runner (`qpanel-runner-guard`) lets
  a job reach only the loopback ports of that range. A port above it is dropped, and the bootstrap step ends with
  "PostgreSQL did not accept connections within 60 s" (the jobs that listened on 64557 and 64678 failed that way).
- The consent-api integration test binds port 0, so the operating system picks the port.
