<!--
SPDX-License-Identifier: AGPL-3.0-or-later
Copyright (C) 2026 Axiumine
-->

# Installation

How to install, upgrade, roll back and uninstall the platform on one Linux server, in the order you run the
commands. The reasoning behind the layout is in [decisions.md D7](./decisions.md#d7-hosting-cloudflare-then-nginx-then-systemd-no-docker);
this page is the install path, plus the part the other documents do not cover: removing everything again. The nginx files and the firewall allowlist are in
[nginx.md](./nginx.md).

The convention is a signed source tarball plus one script, `infra/deploy.sh`, which has the sub-commands
`install`, a plain deploy, `rollback` and `uninstall`. Each one accepts `--dry-run`, which prints every step and
changes nothing. There is no Docker image and no distribution package: the platform runs as two services (systemd, or OpenRC on Alpine)
behind nginx (decisions.md D7).

## What goes where

| On the host | Created by | `uninstall` |
|---|---|---|
| `/opt/c15t-platform/` (`releases/`, `current`, `previous`, `deploy.log`, `.deploy.lock`) | `install` creates the directory, `deploy` fills it | removed |
| `/etc/systemd/system/` units (OpenRC: see the note below the table): `c15t-consent-api.service`, `c15t-dashboard-api.service`, `cloudflare-ips.service`, `cloudflare-ips.timer` | `install` | stopped, disabled, removed |
| `/etc/systemd/system/c15t-cloudflare-nft.service` (loads the allowlist at boot) | `install` copies it, you enable it | **kept** while `c15t-cloudflare.nft` exists, removed with `--remove-cloudflare` |
| nginx `conf.d/c15t-upstreams.conf` and `snippets/c15t.conf`, `c15t-dashboard-headers.conf`, `c15t-dashboard-locations.conf` | `deploy` | removed |
| nginx `conf.d/cloudflare-realip.conf` | `cloudflare-ips.service` | **kept** (host-wide), removed with `--remove-cloudflare` |
| `/etc/nftables.d/c15t-cloudflare.nft`, the loaded table `inet c15t_cloudflare` and `/etc/c15t-platform/cloudflare-ufw.sh` | `cloudflare-ips.service` (with `CF_NFT_APPLY=1` or `CF_UFW=1`) | **kept** (host-wide), removed with `--remove-cloudflare` |
| nginx `sites-enabled/c15t-dashboard.conf` (link) | you | link removed |
| nginx `sites-available/c15t-dashboard.conf` | you (it holds your host names and certificates) | **kept**, you remove it |
| `/etc/c15t-platform/consent-api.env`, `dashboard-api.env`, `cloudflare-ips.env` (secrets) | `install` creates the first two empty, you fill them | **kept**, removed only with `--purge-config` |
| The system user `c15t` | `install` | **kept**, `sudo userdel c15t` |
| PostgreSQL: schemas `c15t` and `app`, roles `c15t_api` and `dashboard` | you ([database-setup.md](./database-setup.md)) | **never touched** |
| `include snippets/c15t.conf;` lines in your website vhosts | you | **you remove them first** (see "Uninstall") |

With OpenRC (Alpine) the same things have other names: the units are the scripts `c15t-consent-api`, `c15t-dashboard-api` and
`c15t-cloudflare-nft` in `/etc/init.d`, the weekly timer is the script `/etc/periodic/weekly/c15t-cloudflare-ips` (crond runs it),
the nginx files are in `/etc/nginx/http.d` instead of `conf.d`, and `/etc/c15t-platform` and the env files belong to root. See
"Alpine Linux" below. On FreeBSD they are rc.d scripts in `/usr/local/etc/rc.d`, the weekly timer is a periodic script, the firewall is pf, and everything below `/etc` is below `/usr/local/etc`: see "FreeBSD" below.

## Supported distributions

| Distribution | Init system | Status |
|---|---|---|
| Debian, Ubuntu | systemd | The reference layout: the examples in these documents use its `/etc/nginx` (`sites-available`, `snippets`). Tested in containers with systemd: Debian 12 and 13, Ubuntu 22.04, 24.04 and 26.04, the whole life cycle, the nftables and ufw allowlists. Not tested: a reboot of a virtual machine. See "Debian and Ubuntu" |
| Fedora | systemd | Tested in a container and in virtual machines: Fedora 44 (systemd 259, nginx 1.30, Node 26.15 from the tarball, PostgreSQL 18) and Fedora 45 (systemd 262, nginx 1.30, Node 26.15, PostgreSQL 18), the whole life cycle, SELinux enforcing, firewalld, a reboot |
| RHEL, Rocky Linux, AlmaLinux, Oracle Linux | systemd | Tested in containers and in virtual machines with SELinux enforcing: Rocky Linux 9.9 (systemd 252, nginx 1.26 from the module, Node 26, PostgreSQL 18) AlmaLinux 10.3 (systemd 257, nginx 1.26, Node 26, PostgreSQL 16 and 18) and Oracle Linux 9.8 (systemd 252, nginx 1.26 and Node 26 from the modules, PostgreSQL 18, rebooted on the UEK and on the RHCK kernel), the whole life cycle, firewalld with the Cloudflare allowlist, a reboot. Not tested: Red Hat Enterprise Linux itself (these two are its binary-compatible rebuilds), `doas` (not in the repositories) |
| Alpine Linux | OpenRC | Tested in a container and in a virtual machine: Alpine 3.25 (OpenRC 0.64, nginx 1.30, Node 26.15, PostgreSQL 17), the whole life cycle, a clean reboot and a hard power-off, the supervisor giving up, `doas`, IPv6 loopback. Also tested: Alpine 3.23.8 (install, deploy, reboot, uninstall), a deploy from a git checkout, and the `nftables` service with Alpine's stock ruleset. A weaker sandbox than systemd, see "Alpine Linux" |
| FreeBSD | rc.d | Tested in virtual machines: FreeBSD 15.2 and FreeBSD 14.5 (on UFS and on ZFS; nginx 1.30, Node 26.15, PostgreSQL 17), the whole life cycle, a reboot, a failed deploy that reverts, the Cloudflare allowlist in pf (a refresh replaced the table with no failed request). A weaker sandbox than systemd, see "FreeBSD" |
| Other Linux with systemd and nginx | systemd | Should work if the requirements below are met. Not tested |
| Other init systems (runit, s6, SysV) | none | Not supported |

"Tested" means: `install`, a first deploy with a real build and migrations, a second deploy, `rollback`, `uninstall`, the
health checks, a login through the nginx dashboard vhost and the Cloudflare refresh. A report for another distribution or release is welcome: open an issue (the first round is issue #12, closed).

## Requirements

- A Linux server with systemd (OpenRC on Alpine, or a FreeBSD server: see "Supported distributions"), nginx 1.25.1 or newer (RHEL 9 installs 1.20: `sudo dnf module enable nginx:1.26` first. Ubuntu 24.04 installs 1.24: use the nginx.org packages, or in your copy of the dashboard vhost add `http2` to both `listen` lines (`listen 443 ssl http2;`) and delete the line `http2 on;` (a vhost with both is rejected). Debian 12 has 1.22 and Ubuntu 22.04 has 1.18: the same workaround. Debian 13 has 1.26. `deploy.sh` warns when nginx is older, and repeats the warning at every deploy and rollback until nginx is upgraded, also after you applied the workaround. The examples use the Debian and Ubuntu `/etc/nginx` layout; see "Then, once" below for others), `bash` 4.4 or newer, `flock`, `tar`, `curl`, `sudo` (or root). nginx must be running when you deploy (`systemctl enable --now nginx`; Fedora and Alpine install it stopped), because the switch reloads it.
  `install` also needs `install`, `cp` and `cmp` (coreutils and diffutils) and `useradd`, and stops with `missing tool: <name>` when one is absent.
  A minimal Fedora or RHEL image has no `cmp` (`dnf install diffutils`). On Alpine see "Alpine Linux" below.
- Node.js 26 at `/usr/bin/node`, and Yarn 4 through Corepack: `npm install -g corepack && corepack enable`.
  The build downloads the dependencies from the npm registry, pinned by `yarn.lock`.
- Memory for the first `yarn install`: about 3 GB, or 2 GB with swap. A cold install peaks at 2.2 GB (the later builds need 0.7 GB, a warm install 0.2 GB); on a 2 GB host without swap it is killed in the Fetch step (`Killed`, exit 137). A `TMPDIR` on tmpfs makes it worse, because Yarn's temporary files then count as memory.
- A PostgreSQL database prepared as described in [database-setup.md](./database-setup.md), reachable from the server.
- To verify a release: `cosign` 3.x, `sha256sum` (GNU coreutils), optionally `slsa-verifier` 2.7.0 or later
  (older versions cannot read the provenance and fail with `unexpected tlog entry type: expected intoto:0.0.2, got dsse:0.0.1`).

## Distribution notes

### Debian and Ubuntu

| Release | nginx | PostgreSQL in the distribution |
|---|---|---|
| Debian 12 | 1.22 | 15 |
| Debian 13 | 1.26 | 17 |
| Ubuntu 22.04 | 1.18 | 14 |
| Ubuntu 24.04 | 1.24 | 16 |
| Ubuntu 26.04 | 1.28 | 18 |

- nginx older than 1.25.1 (Debian 12, Ubuntu 22.04 and 24.04): see "Requirements". The nginx.org packages also work: nginx 1.30 passed the whole life cycle on Debian 12 and Ubuntu 22.04 with the unmodified vhost.
- Ubuntu 22.04 has nginx 1.18, which does not know `ssl_reject_handshake` (added in 1.19.4): the catch-all server that [nginx.md](./nginx.md) recommends fails `nginx -t` with `unknown directive "ssl_reject_handshake"`. Use the nginx.org packages, or give that server a certificate and `return 444;` instead.
- PostgreSQL 19, the only supported version ([database-setup.md](./database-setup.md)): Debian 12 and Ubuntu 22.04 need the PGDG repository (apt.postgresql.org). Tested with PostgreSQL 17 from PGDG on both, and with the stock 18 on Ubuntu 26.04.
- Node 26 comes from the nodejs.org tarball on all of these. A minimal image lacks `libatomic1`: `node` then stops with `error while loading shared libraries: libatomic.so.1`. Run `sudo apt install libatomic1`.
- Ubuntu 26.04 ships rust-coreutils and sudo-rs; install, deploy, rollback, the failed-deploy revert and uninstall work with both.

### Fedora and RHEL

- nginx is installed stopped. Run `sudo systemctl enable --now nginx` before the first deploy: the switch reloads nginx, and `deploy.sh` stops before the build when it is not running.
- Node 26 at `/usr/bin/node`:
  - Fedora has no Node 26 (Fedora 44: `nodejs20`, `nodejs22`, `nodejs24`; Fedora 45: 22). Rocky Linux 9 and Oracle Linux 9 have a `nodejs:26` module (`sudo dnf module enable nodejs:26`); AlmaLinux 10 has Node 22 and 24 only.
  - Where it is missing, take the tarball from nodejs.org, install `libatomic` (`dnf install libatomic`, else `error while loading shared libraries: libatomic.so.1`), and link `node` and `npm` into `/usr/bin` first (`sudo npm install -g corepack` fails with `env: 'node': No such file` until `node` is on `sudo`'s `PATH`), run `sudo npm install -g corepack`, then link `corepack` and `yarn` too: `sudo` resets `PATH` to `secure_path`, which does not include `/opt` or `/usr/local/bin`.
  - `npm install -g corepack` on RHEL puts `corepack` and `yarn` in `/usr/local/bin`, which is not in `secure_path` either. Run `infra/deploy.sh` as your own user (it calls `sudo` itself), not as `sudo infra/deploy.sh`, or it stops with `missing tool: yarn`. For the same reason, with Node from the module, `sudo npm install -g corepack` works but the next `sudo corepack enable` fails with `sudo: corepack: command not found`: run `sudo ln -s /usr/local/bin/corepack /usr/bin/corepack` first, and `corepack enable` then writes `/usr/bin/yarn`.
- nginx 1.25.1 or newer: RHEL 9 installs nginx 1.20, where `http2 on;` is an unknown directive. `sudo dnf module enable nginx:1.26` before `dnf install nginx` (nginx 1.22 and 1.24 are too old; AlmaLinux 10 and Fedora are fine).
- PostgreSQL from the distribution: RHEL 9 has the modules 15, 16 and 18 (no 17): `sudo dnf module enable postgresql:18`, then `sudo dnf install postgresql-server`. RHEL 10 has no modules: `sudo dnf install postgresql-server` gives 16, and `postgresql18-server` is 18. Then `sudo postgresql-setup --initdb` and `sudo systemctl enable --now postgresql`. It needs `scram-sha-256` lines in `pg_hba.conf` for the two roles ([database-setup.md](./database-setup.md)).
- If `/tmp` is mounted `noexec`, the build fails with `permission denied: tsc` (Yarn runs a shim from its temporary directory). `deploy.sh` now checks this before the build and stops with the fix; set `TMPDIR` to a directory on a file system that allows execution.
- The persistent include for the allowlist goes into `/etc/sysconfig/nftables.conf`, not `/etc/nftables.conf` ([nginx.md](./nginx.md)). firewalld can run beside it: the allowlist is its own nftables table, and a `firewall-cmd --reload` or a firewalld restart leaves it in place. Port 80 and 443 stay closed to everyone until firewalld allows them (`sudo firewall-cmd --permanent --add-service=http --add-service=https`, then `--reload`); the allowlist then lets only Cloudflare through.
- **SELinux enforcing**, tested on Fedora 45 (a virtual machine, `getenforce` Enforcing the whole time, firewalld running, rebooted):
  - nginx needs the boolean `httpd_can_network_connect` to reach the two upstream ports, and it is enough: `sudo setsebool -P httpd_can_network_connect 1`. Without it the first deploy still passes its health checks, because they go straight to the services, but every request through nginx answers 503 (`name_connect` denied for `httpd_t` to ports 4100 and 4200). `deploy.sh` warns before the build when SELinux is enforcing and the boolean is off.
  - Labelling the ports `http_port_t` is not enough: `httpd_t` may connect to `http_port_t` only when `httpd_can_network_relay` or `httpd_graceful_shutdown` is on, and both are off by default. (Port 4200 already has another label, `shellinaboxd_port_t`.)
  - Static files, the TLS certificates and a deploy need nothing else. systemd runs the services as `unconfined_service_t` when `node` is a `bin_t` or `usr_t` file, which `/usr/bin/node` and files under `/opt` are by default. A Node under `/var/lib` (`var_lib_t`) is refused by systemd (`status=203/EXEC`, an `execute` denial for `init_t`): relabel it (`semanage fcontext -a -t bin_t '<path>(/.*)?'`, then `restorecon -R <path>`), or move it. A Node under a home directory fails the same way and no label helps, because `ProtectHome=yes` hides `/home` from the services: move it to `/usr/bin` or `/opt`.
  - `restorecon -R /opt/c15t-platform /etc/c15t-platform` is harmless (it relabels the `node_modules` files to `lib_t`, and the services keep working) and is not needed after a deploy.
  - `c15t-cloudflare-nft.service` loads the allowlist at boot on SELinux too (an earlier version set `NoNewPrivileges=yes`, which SELinux refuses for `nft`). `cloudflare-ips.service` logs two harmless `nnp_transition` denials (`nginx -t` and `nft` both still run).
  - To read the denials, use a terminal (`sudo ausearch -m avc -ts recent`), or `sudo ausearch -m avc --input /var/log/audit/audit.log` from a script or a non-interactive ssh session, where `ausearch` otherwise reads an empty standard input and prints "no matches".
  - The same was found on Rocky Linux 9.9 and AlmaLinux 10.3 (virtual machines, SELinux enforcing, firewalld, a reboot). The `nft` unit runs before `auditd`, so its denials appear only in `journalctl -b | grep avc:`. A `/etc/nftables.d` include in `/etc/sysconfig/nftables.conf` also survives a reboot beside firewalld.

### Alpine Linux

`deploy.sh` finds OpenRC by itself (no `systemctl`, but `rc-service`); `C15T_INIT=openrc` forces it.

```bash
apk add openrc busybox-openrc bash curl nginx nodejs npm sudo     # sudo or doas; add postgresql17 for a local database, nftables for the allowlist, git for a checkout
npm install -g corepack && corepack enable
rc-update add nginx default && rc-service nginx start             # the switch reloads nginx
```

Busybox is enough for the rest (`flock`, `install`, `cmp`, `mv -T`, `tar`); GNU coreutils are not needed. `busybox-openrc` provides the `crond` and `syslog` services (it is part of `alpine-base`; a Docker image lacks it). With `doas`, set `C15T_SUDO=doas`.

- **Node 26.** Alpine 3.25 has it. Alpine 3.23 ships Node 24, and `deploy.sh` stops with `/usr/bin/node is Node 24 but this repo pins Node 26`: install Node 26 yourself (tested with the unofficial musl tarball) and link it at `/usr/bin/node`. The init scripts start `/usr/bin/node`, whatever `C15T_NODE_BIN` says.
- **Git checkout** (any distribution). Run `infra/deploy.sh` as the user who owns the clone; it calls `doas` or `sudo` itself. As root through `doas`, git refuses a clone that another user owns (`detected dubious ownership`): `deploy.sh` stops with that message and the two ways out (run it as the owner, or `git config --global --add safe.directory <dir>`). Through `sudo` it works, because git honours `SUDO_UID`. Tested: a full clone, `--depth 1`, a detached HEAD, `C15T_REF=<tag>`, a dirty tree (warns that only the committed files are deployed), `git pull` and a new deploy, `rollback`.
- **Layout.** Alpine's `nginx.conf` includes `/etc/nginx/http.d` inside `http { }` and `/etc/nginx/conf.d` at the top level, where an `upstream` is refused. So `deploy.sh` and the Cloudflare refresh use `http.d` when there is no `conf.d` (`C15T_NGINX_CONF_D` overrides). There is no `sites-available`: copy `infra/nginx/dashboard.conf` to `/etc/nginx/http.d/c15t-dashboard.conf` and remove that copy yourself before `uninstall`.
- **Services.** `/etc/init.d/c15t-consent-api` and `c15t-dashboard-api` run as user `c15t` under `supervise-daemon` (restart on exit, at most 10 times in 2 minutes). Use `rc-service c15t-consent-api status|restart`. After that many crashes `supervise-daemon` gives up (`respawned ... too many times, exiting` in the log): `rc-status` shows the service `[ failed ]`, `rc-service ... status` says `stopped` and exits 3. `rc-service ... restart` starts it again, and so does the next deploy or rollback. At boot the services may start about 2 seconds before a local PostgreSQL: they log one `site listener could not connect` warning and carry on; add `rc_need="postgresql"` in `/etc/conf.d/c15t-consent-api` and `c15t-dashboard-api` to order them. A service left `failed` keeps its flag in `/run/openrc/failed/` after `uninstall` until the next reboot; it is harmless. Output goes to syslog: `grep c15t-consent-api /var/log/messages`.
- **Weekly refresh.** `/etc/periodic/weekly/c15t-cloudflare-ips`, run by crond (Saturday 03:00 in the stock crontab). `install` enables and starts crond. The first deploy runs the script once. Its output is not mailed anywhere: run it by hand to see it.
- **Allowlist after a reboot.** `rc-update add c15t-cloudflare-nft default` loads the table at boot. It runs after the `nftables` service when that is enabled, and never starts it. Alpine's stock `/etc/nftables.nft` ends with `include "/etc/nftables.d/*.nft"`, so `rc-service nftables restart` and `reload` load the table again, and enabling the `nftables` service is the alternative. A rules file of your own must keep that include: without it a restart, a reload or a stop of `nftables` drops the table, OpenRC still shows `c15t-cloudflare-nft` as started, and ports 80 and 443 stay open to everyone until the next weekly refresh. The table only lets Cloudflare through; it does not open the ports, so a ruleset that drops input by default needs its own accept rules for 80 and 443. **Do not enable `nftables` before you have added accept rules for SSH, 80 and 443 to that file**: its stock ruleset drops new inbound connections, and you lock yourself out.
- **A weaker sandbox.** OpenRC cannot do what the systemd units do: no `ProtectSystem`, `PrivateTmp`, system call filter or hidden `/etc/c15t-platform`. What stays: a non-root user without capabilities and with `no_new_privs`, `umask` 0077, and env files that only root can read (`/etc/c15t-platform` and the files in it belong to root, and the init scripts read them as root; the service cannot). On Alpine a compromised service is held back only by the file permissions of its user ([security-model.md](./security-model.md)).
- **Uninstall** also leaves crond enabled (it is host-wide). It prints `deluser c15t` and `delgroup c15t` instead of `userdel`.

### FreeBSD

`deploy.sh` finds FreeBSD by `uname -s`; `C15T_INIT=freebsd` forces it. Packages live below `/usr/local`, so every default path moves there: the env files are in `/usr/local/etc/c15t-platform`, nginx in `/usr/local/etc/nginx`, the rc.d scripts in `/usr/local/etc/rc.d`, the weekly refresh in `/usr/local/etc/periodic/weekly/800.c15t-cloudflare-ips`, the pf files in `/usr/local/etc/pf.d`, and node is `/usr/local/bin/node`. The app stays in `/opt/c15t-platform`. Run `deploy.sh` as your own user with `sudo` (or `doas`: `C15T_SUDO=doas`), not as `sudo infra/deploy.sh`.

```sh
pkg install bash flock node26 nginx curl git sudo postgresql17-server     # postgresql17-server only for a local database
sudo corepack enable                                                       # corepack comes with node26
sudo sysrc nginx_enable=YES && sudo service nginx start                    # the switch reloads nginx
```

- **Packages.** `flock` is not in the base system. `corepack` arrives as a dependency of `node26`; `gmake` and `npm` are not needed. The Yarn build took under a minute on 3 GB of RAM.
- **nginx layout.** FreeBSD's nginx package has no `conf.d`, `snippets`, `sites-available` or `sites-enabled`, and its `nginx.conf` includes none of them. `install` creates the directories and prints a warning until `nginx.conf` has these two lines inside `http { }`: `include conf.d/*.conf;` and `include sites-enabled/*;`. Without them nginx never reads the upstreams.
- **Services.** `/usr/local/etc/rc.d/c15t-consent-api` and `c15t-dashboard-api` run node as user `c15t` under `daemon(8)` (restarted 2 seconds after it exits), with `proccontrol -m nonewprivs`, umask 0077 and 65535 open files. `install` enables them with `sysrc c15t_consent_api_enable=YES` and `c15t_dashboard_api_enable=YES`. Use `sudo service c15t-consent-api status|restart`: the pidfile belongs to `c15t` and is mode 0600, so `status` without `sudo` says "is not running" (and `Permission denied`) while the service runs. The scripts do not wait for a local PostgreSQL (`REQUIRE: NETWORKING DAEMON`): on FreeBSD 14.5 `rcorder` put them before it, in two reboots both still started and answered their health checks, and a database that is not up yet is logged and retried. The init script reads the env file as root; the service user cannot read it. Output goes to syslog: `grep c15t- /var/log/messages`.
- **Weekly refresh.** `periodic weekly` runs `800.c15t-cloudflare-ips` (cron starts it on Saturday morning in the stock `/etc/crontab`). The first deploy runs it once. Settings go in `/usr/local/etc/c15t-platform/cloudflare-ips.env`, for example `CF_NFT_APPLY=1`.
- **The allowlist is pf, not nftables.** The refresh writes `/usr/local/etc/pf.d/c15t-cloudflare.table` (one range per line) and `c15t-cloudflare.pf.conf` (the rules: loopback and the table may reach ports 80 and 443, everyone else is blocked), and with `CF_NFT_APPLY=1` loads the table with `pfctl -t c15t_cloudflare -T replace -f`, which replaces it without a gap. Once, add `include "/usr/local/etc/pf.d/c15t-cloudflare.pf.conf"` to `/etc/pf.conf` before your own pass rules (a fresh FreeBSD has no `/etc/pf.conf`: create it, or `service pf start` warns that it is not readable), `sudo sysrc pf_enable=YES`, and `sudo service pf start` (or `reload`). Check first that your own access (SSH is not touched; monitoring and LAN hosts to ports 80 and 443 are) is covered by `EXTRA_ALLOW`. The refresh warns on every `CF_NFT_APPLY=1` run while the include or `pf_enable` is missing.
- **A weaker sandbox.** FreeBSD has nothing like the systemd sandbox: no `ProtectSystem`, `PrivateTmp` or system call filter. What stays: a non-root user, `no_new_privs`, umask 0077, and an env file only root can read.
- **Uninstall.** `pw userdel c15t` removes the user (the command is printed). `uninstall` leaves the user and group, `/var/run/c15t`, the PostgreSQL data, your `sites-available` vhost and `pf_enable`. `uninstall --remove-cloudflare` stops while `/etc/pf.conf` still includes the rules file (deleting it would make `service pf reload` and every boot fail): remove the include line, run `sudo service pf reload`, then run it again. The loaded pf rules stay until that reload. The table `c15t_cloudflare` stays in the kernel until a reboot or `sudo pfctl -t c15t_cloudflare -T kill` (harmless: nothing refers to it once the rules are gone).
- **The tests** in `infra/test/` run on FreeBSD too (they need `bash`, `flock` and `curl`; no GNU tools), as a normal user.

## Get and verify a release

Every release on [GitHub](https://github.com/Axiumine/c15t/releases) has these assets (for version `X.Y.Z`):

| Asset | What it is |
|---|---|
| `c15t-platform-X.Y.Z-source.tar.gz` | the tagged source tree. **This is what you install.** |
| `c15t-platform-X.Y.Z-consent-api.tar.gz`, `-dashboard-api.tar.gz`, `-dashboard-web.tar.gz` | compiled output of each app (for inspection; `deploy.sh` builds from the source) |
| `c15t-platform-X.Y.Z-<app>.cdx.json` | CycloneDX 1.6 SBOM of each app |
| `SHA256SUMS` | checksums of all the files above |
| `<asset>.sigstore.json` | the keyless cosign signature, certificate and transparency log entry of each asset |
| `multiple.intoto.jsonl` | SLSA provenance of all of them |

They are built by [`.github/workflows/release.yml`](../.github/workflows/release.yml) from a tag on `main` and signed
with the workflow's identity, so the signature proves which workflow and tag produced the file.

```bash
VERSION=0.4.0
BASE=https://github.com/Axiumine/c15t/releases/download/v$VERSION
mkdir c15t-release && cd c15t-release
for f in c15t-platform-$VERSION-source.tar.gz c15t-platform-$VERSION-source.tar.gz.sigstore.json SHA256SUMS multiple.intoto.jsonl; do
  curl -fsSLO "$BASE/$f"
done

# 1. The signature: made by release.yml, for exactly this tag, through GitHub's OIDC issuer.
cosign verify-blob \
  --bundle c15t-platform-$VERSION-source.tar.gz.sigstore.json \
  --certificate-identity "https://github.com/Axiumine/c15t/.github/workflows/release.yml@refs/tags/v$VERSION" \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com \
  c15t-platform-$VERSION-source.tar.gz
# Any release tag of this repository, instead of one exact version:
#   --certificate-identity-regexp '^https://github\.com/Axiumine/c15t/\.github/workflows/release\.yml@refs/tags/v[0-9]+\.[0-9]+\.[0-9]+$'

# 2. The checksum (only the files you downloaded are checked).
sha256sum --check --ignore-missing SHA256SUMS

# 3. Optional: the SLSA provenance.
slsa-verifier verify-artifact c15t-platform-$VERSION-source.tar.gz \
  --provenance-path multiple.intoto.jsonl \
  --source-uri github.com/Axiumine/c15t --source-tag v$VERSION
```

`cosign verify-blob` prints `Verified OK`. Stop if any of the three commands fails. Then unpack:

```bash
tar -xzf c15t-platform-$VERSION-source.tar.gz
cd c15t-platform-$VERSION-source
```

You can also `git clone --branch vX.Y.Z https://github.com/Axiumine/c15t.git`; `deploy.sh` then deploys the
committed files of the checked-out ref. Only the tarball gives you a signature to check.

## Install

Run the following as a user with `sudo` rights (or as root), from the unpacked source tree. Use the same
`C15T_*` overrides (see the header of `infra/deploy.sh`) in every command if your layout differs from the default.

```bash
# 1. Host preparation: the c15t user, /etc/c15t-platform (0750) with two empty 0600 env files,
#    /opt/c15t-platform, the unit files, daemon-reload, enable. Safe to repeat. Starts no service (only the
#    weekly Cloudflare refresh timer is enabled and started; it has nothing to run before the first deploy).
#    It never overwrites an env file and never changes a directory that already exists.
infra/deploy.sh install --dry-run
infra/deploy.sh install

# 2. Fill in the two env files (docs/configuration.md). Both must set the bind address and port.
sudoedit /etc/c15t-platform/consent-api.env      # CONSENT_API_HOST, CONSENT_API_PORT, DATABASE_URL_C15T, C15T_ADMIN_API_KEY, ...
sudoedit /etc/c15t-platform/dashboard-api.env    # DASHBOARD_API_HOST, DASHBOARD_API_PORT, DATABASE_URL_DASHBOARD, BETTER_AUTH_SECRET, BETTER_AUTH_URL, ...

# 3. The database: roles, schemas, grants (docs/database-setup.md). It must exist before the first deploy,
#    because the deploy runs the migrations.

# 4. First deploy: builds the release, runs the migrations, installs the nginx upstreams and snippets,
#    switches `current`, reloads nginx, starts both services and checks their health.
C15T_RELEASE_ID=$VERSION infra/deploy.sh --dry-run
C15T_RELEASE_ID=$VERSION infra/deploy.sh
```

`C15T_RELEASE_ID` names the release directory. Without it, a tree that is not a git checkout gets a UTC timestamp.

`install` refuses a `C15T_APP_DIR`, `C15T_ENV_DIR` or `C15T_SYSTEMD_DIR` that is relative, contains `..` or is only
one level deep, a `C15T_SERVICES` entry that does not start with `c15t-`, and a `DRY_RUN` other than `0` or `1`
(`DRY_RUN=true` would otherwise mean "not a dry run").

Then, once:

1. Create the first admin ([getting-started.md](./getting-started.md), "2. Database": `yarn admin:create --email you@example.com`). Run it from `/opt/c15t-platform/current`, which has the installed dependencies after the first deploy (an unpacked tarball does not), with `DATABASE_URL_DASHBOARD`, `BETTER_AUTH_SECRET` and `BETTER_AUTH_URL` exported.
2. Add the dashboard vhost and test nginx ([nginx.md](./nginx.md)):
   ```bash
   sudo cp infra/nginx/dashboard.conf /etc/nginx/sites-available/c15t-dashboard.conf   # edit the per-host lines
   sudo ln -s ../sites-available/c15t-dashboard.conf /etc/nginx/sites-enabled/
   sudo nginx -t && sudo systemctl reload nginx
   ```
   If your `/etc/nginx` has no `sites-available` and `sites-enabled` (they are a Debian and Ubuntu convention), copy
   the file to `/etc/nginx/conf.d/c15t-dashboard.conf` and skip the `ln`. First check that `nginx.conf` contains
   `include /etc/nginx/conf.d/*.conf;` **inside the `http { }` block**: `deploy.sh` needs that directory loaded for
   `c15t-upstreams.conf` too, and an `upstream` is not allowed anywhere else (`nginx -t` fails with `"upstream"
   directive is not allowed here`). The RHEL family and Fedora ship it that way; if your nginx uses another
   directory, add the include in `http { }`. (Alpine's `nginx.conf` includes `conf.d` at the top level and `http.d` inside `http`.) `uninstall` does not
   remove that copy; delete it before you run `uninstall` (step 2 of "Uninstall"), or `nginx -t` fails and it puts
   everything back.
3. Add each website ([adding-a-website.md](./adding-a-website.md)): its vhost gets `set $c15t_site <siteKey>;` and `include snippets/c15t.conf;`.
4. Optional but recommended: the Cloudflare firewall allowlist and its boot unit ([nginx.md](./nginx.md)).

## Setting up by hand

`infra/deploy.sh install` (step 1 of "Install") runs steps 1 to 3 of the list below for you. The same commands by hand (for systemd; on Alpine let `install` do it, because the init scripts, the `adduser` call and the root-owned env files differ):

One-time setup on the server (files are in `infra/`):

```bash
# 1. User and directories
sudo useradd --system --home-dir /nonexistent --shell /usr/sbin/nologin c15t
sudo install -d -o c15t -g c15t -m 0750 /etc/c15t-platform
sudo install -d -o "$USER" -m 0755 /opt/c15t-platform          # deploy.sh writes releases/ and current here

# 2. Service env files (docs/configuration.md). Both MUST set the bind address and port explicitly:
#    consent-api.env:   CONSENT_API_HOST, CONSENT_API_PORT, DATABASE_URL_C15T, C15T_ADMIN_API_KEY, ...
#    dashboard-api.env: DASHBOARD_API_HOST, DASHBOARD_API_PORT, DATABASE_URL_DASHBOARD, BETTER_AUTH_SECRET, BETTER_AUTH_URL, ...
#    (C15T_ADMIN_API_KEY and CONSENT_API_URL: leave them out of dashboard-api.env, they are reserved and unused today)
sudo install -m 0600 -o c15t -g c15t /dev/null /etc/c15t-platform/consent-api.env     # then edit
sudo install -m 0600 -o c15t -g c15t /dev/null /etc/c15t-platform/dashboard-api.env   # then edit

# 3. systemd units (re-copy them when infra/systemd changes; deploy.sh warns about drift)
sudo cp infra/systemd/*.service infra/systemd/*.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable c15t-consent-api c15t-dashboard-api
sudo systemctl enable --now cloudflare-ips.timer

# 4. First deploy. It installs the nginx upstreams and snippets, migrates, switches `current`,
#    reloads nginx and starts both services.
infra/deploy.sh
```

The first `infra/deploy.sh` also starts `cloudflare-ips.service` once, because the real_ip file `cloudflare-realip.conf` is still missing and the unit runs its script from `current/`, which only exists after the first switch. So do not start that unit by hand before the first deploy. The unit creates `/etc/nftables.d` itself. After the first deploy, install the dashboard vhost and test nginx (see [nginx.md](./nginx.md)), and read there how to keep the firewall allowlist across reboots.

The database must already exist ([getting-started.md](./getting-started.md), "2. Database") when you run the first deploy, because it runs the migrations. The first admin is created like in [getting-started.md](./getting-started.md), "2. Database", from `/opt/c15t-platform/current` (a checkout works too, once `yarn install` has run in it), with `DATABASE_URL_DASHBOARD`, `BETTER_AUTH_SECRET` and `BETTER_AUTH_URL` exported (the CLI needs only these three).

## Upgrade

```bash
# Verify and unpack the new release as above, then, from the new source tree:
NEW_VERSION=X.Y.Z
infra/deploy.sh install                         # only matters when infra/systemd changed; it copies the changed units
C15T_RELEASE_ID=$NEW_VERSION infra/deploy.sh --dry-run
C15T_RELEASE_ID=$NEW_VERSION infra/deploy.sh    # build, migrate, switch, reload, restart, health check
```

`deploy.sh` also warns about a unit file that differs from `infra/systemd`. `install` replaces such a unit, with a
warning, and keeps the previous copy as `<unit>.c15t-saved` so an edit of yours is not lost; put local changes in a
drop-in (`systemctl edit <unit>`), which `install` and `uninstall` never touch. Migrations run before the switch and
are **not** reverted by a rollback, so the release notes of a version say whether it needs anything special. A
failed build, migration or `nginx -t` changes nothing that is running; a failed health check puts the previous
release and nginx files back. The newest 5 releases are kept (`C15T_KEEP_RELEASES`).

## Roll back

```bash
ls /opt/c15t-platform/releases        # the releases that are kept
infra/deploy.sh rollback              # switch back to the previous release
infra/deploy.sh rollback 0.1.0        # or to a named one
```

## What a deploy does

Every later deploy is `infra/deploy.sh`, run by a user with sudo rights (or root):

```bash
infra/deploy.sh                 # build + migrate + switch + reload + restart + health check
infra/deploy.sh --dry-run       # print every step and the rendered nginx upstreams, change nothing
infra/deploy.sh --plan-only     # build, show `yarn c15t:plan`, stop. Review it, then run a normal deploy
infra/deploy.sh rollback        # switch back to the previous release (or: rollback <release id>)
```

- **Source:** `git archive` of `C15T_REF` (default `HEAD`), so only committed files are deployed. The release is named after the short sha (a UTC timestamp when the tree is not a git repository).
- **Order:** `yarn install --immutable`, `yarn build`, a check that the three build outputs exist, then `yarn c15t:plan` (shown), `yarn c15t:migrate` and `yarn db:migrate` against the primary. Only after that does it install the nginx files, run `nginx -t`, switch `current` atomically, reload nginx, restart both services and health-check them (`/status` on consent-api, `/api/health` on dashboard-api, each for up to 45 s).
- **Failure handling:** a failed build, migration or `nginx -t` changes nothing that is running. A failed health check puts the previous `current` and the previous nginx files back and restarts the services. Database migrations are **not** reverted, so write them to work with the release that is still running (add first, remove in a later release).
- **Secrets:** the `0600` env files are read through `sudo` and parsed, never executed. Their variables are exported only into the migration commands, and nothing secret is printed. Host and port for nginx and the health checks come from these files too, and `deploy.sh` refuses to guess them.
- **Keeps** the 5 newest releases (`C15T_KEEP_RELEASES`), and always `current` and `previous`.
- Other layouts, and testing: `C15T_ROOT`, `C15T_APP_DIR`, `C15T_ENV_DIR`, `C15T_NGINX_DIR`, `C15T_SRC_DIR`, `C15T_SUDO`, `C15T_SERVICES`, `CONSENT_API_HEALTH_PATH`, `DASHBOARD_API_HEALTH_PATH`. See the header of `infra/deploy.sh`.
- The units are hardened (no capabilities, `ProtectSystem=strict`, a system call filter) and run with `TZ=UTC`, because c15t stores timestamps without a time zone. Each service hides `/etc/c15t-platform` from itself, so keep a database CA bundle elsewhere (for example `/etc/ssl/c15t/`). Check a unit with `systemd-analyze security c15t-consent-api`. The `cloudflare-ips` unit runs as root with the same kind of sandbox, but `/run` is writable for it, because `nginx -t` opens `/run/nginx.pid` read-write even in test mode.

## Uninstall

Uninstalling removes the application, its services and the nginx files the platform added. It **never touches
PostgreSQL**: consent records are legal proof, so removing them is a separate decision (below). It also **keeps the
Cloudflare real_ip file and the nftables allowlist** unless you ask for `--remove-cloudflare`, because they are
host-wide: other websites on the same server may rely on them.

1. **Back up first.** The cluster's backups should already cover the database (decisions.md D9). For a dump you control:
   ```bash
   pg_dump --format=custom --schema=c15t --schema=app --file=c15t-platform-$(date +%F).dump "$PRIMARY_ADMIN_URL"
   ```
2. **Take the platform out of your own nginx files.** Delete the `include snippets/c15t.conf;` and
   `set $c15t_site ...;` lines from every website vhost, and disable the dashboard vhost if you did not use
   `sites-enabled/c15t-dashboard.conf`. Find them with `grep -rn 'snippets/c15t' /etc/nginx`. `uninstall` deletes
   the snippets, tests nginx and, if a vhost still includes one, puts everything back and lists the files to fix.
3. **See what will happen**, then run it:
   ```bash
   infra/deploy.sh uninstall --dry-run
   infra/deploy.sh uninstall
   ```
   The order is: nginx files (moved away, `nginx -t`, deleted and reloaded only if the test passes), then the
   services and timer (stopped, disabled, unit files deleted, `daemon-reload`), with `--remove-cloudflare` the
   nftables table and its file, `/opt/c15t-platform`, and with `--purge-config` the env files. It checks first and
   changes nothing when a check fails: it refuses to run while a deploy holds the lock, when a c15t service runs
   without a unit file in the systemd directory (it would delete `/opt` under it), when a path setting
   (`C15T_APP_DIR`, `C15T_ENV_DIR`, `C15T_NGINX_DIR`, `C15T_SYSTEMD_DIR`, `C15T_NFT_DIR`) is relative, contains `..`
   or is only one level deep, when `C15T_SERVICES` names anything but `c15t-*` units, and when `DRY_RUN` is
   neither `0` nor `1`. It deletes inside `/opt/c15t-platform` only what `deploy.sh` makes (and only if
   `.deploy.lock`, `deploy.log` or a `releases/*/.release-ok` proves that it made the directory), never follows a
   symlink out of it, and never deletes a dashboard vhost that is a regular file in `sites-enabled` (it stops at
   `nginx -t` and tells you). If it is interrupted, or killed and run again, the nginx files are put back. It can
   be run again after any failure: a second run finds nothing and changes nothing.

   | Option | Effect |
   |---|---|
   | `--dry-run` | print every step, change nothing |
   | `--purge-config` | also delete `consent-api.env`, `dashboard-api.env` and `cloudflare-ips.env` in `/etc/c15t-platform`. They hold secrets. Keep them if you will reinstall against the same database |
   | `--remove-cloudflare` | also remove the `cloudflare-realip.conf` file, unload the nftables table `inet c15t_cloudflare` and delete its file, `c15t-cloudflare-nft.service` and `cloudflare-ufw.sh`. **Effect on the whole host:** ports 80 and 443 are no longer limited to Cloudflare (anyone can reach the origin directly), and nginx no longer restores the visitor IP from `CF-Connecting-IP`, so every site's logs and rate limits see a Cloudflare address. Use it only when no other site relies on them. Without this flag the files stay, and `uninstall` lists them at the end |

   Without `--remove-cloudflare` the refresh timer is still removed (it runs a script from `/opt/c15t-platform/current`),
   so the kept Cloudflare lists are no longer updated. Cloudflare adds ranges now and then, and a range missing from
   the allowlist blocks real visitors: keep the lists current yourself, or run `infra/deploy.sh uninstall
   --remove-cloudflare` later, from the same source tree, when no site needs them.

4. **Clean up what `uninstall` leaves on purpose.** It prints this list at the end:
   ```bash
   sudo userdel c15t                                          # the service user (and its group)
   sudo rm /etc/nginx/sites-available/c15t-dashboard.conf     # your per-host copy of the dashboard vhost
   sudo rm -r /etc/c15t-platform                              # if you did not use --purge-config and no longer need the secrets
   ```
   systemd keeps `/var/lib/systemd/timers/stamp-cloudflare-ips.timer`, the time the weekly refresh last ran; it is harmless; `sudo rm` it if you want it gone.
   A unit you edited and `install` replaced is left as `/etc/systemd/system/<unit>.c15t-saved`; delete it when you
   no longer need it.
   Also remove the `include "/etc/nftables.d/*.nft"` line from `/etc/nftables.conf` (`/etc/sysconfig/nftables.conf` on Fedora and RHEL, `/etc/nftables.nft` on Alpine) if you added it, and the empty directories `/etc/nginx/snippets` and `/etc/nftables.d` if nothing else uses them, and any `ufw`
   rules you created from `cloudflare-ufw.sh` (`ufw status numbered`, then `ufw delete <n>`).

### Removing the data (optional, irreversible)

Only when you are sure the consent records are no longer needed, for example because they are exported and
archived for their retention period. As a PostgreSQL administrator, on the primary:

```sql
-- A database that held only this platform:
DROP DATABASE consent_dev;                 -- use the name you gave init.sql
DROP ROLE c15t_api, dashboard;

-- Or, in a shared database, connected to it:
DROP SCHEMA c15t CASCADE;
DROP SCHEMA app CASCADE;
DROP OWNED BY c15t_api, dashboard;         -- their remaining grants and default privileges
DROP ROLE c15t_api, dashboard;
```

Also delete the `pg_hba` entries for the two roles from the Patroni configuration.

## If something goes wrong

| Symptom | Fix |
|---|---|
| `install` or `uninstall`: `cannot run privileged commands` | Run as root, or make `sudo` work for your user. |
| `uninstall`: `nginx -t rejects the configuration without the c15t files` | A vhost still includes a c15t snippet. The message lists the files. Remove those lines and run `uninstall` again. Nothing was changed. |
| `uninstall`: `nginx -t already fails before uninstall changed anything` | Your nginx configuration is broken independently of this platform. Fix it, then run `uninstall` again. |
| `uninstall`: `a deploy ... is running and holds .../.deploy.lock` | Wait for the deploy to finish, then run it again. |
| `uninstall`: `<unit> is running, but its unit file is not in ...` | The service was started from a unit file somewhere else. Stop it (`systemctl stop <unit>`) or point `C15T_SYSTEMD_DIR` at the directory that holds its unit file, then run `uninstall` again. Nothing was changed. |
| `uninstall`: `<path> is a regular file, not a link to sites-available` | You copied the dashboard vhost into `sites-enabled` instead of linking it. `uninstall` never deletes it, because it may be your only copy: move or remove it yourself, then run `uninstall` again. |
| `uninstall`: `kept the contents of ...` | `C15T_APP_DIR` holds files, but none of those `deploy.sh` creates, so it was left alone. Use the same value you used for the deploy. (A directory that `install` made and no deploy filled is empty: `uninstall` says so and removes it.) |
| `install`: `missing tool: <name>` | Install the package that provides it: `diffutils` for `cmp`, `shadow-utils` or `passwd` for `useradd`, `systemd` for `systemctl`. |
| A deploy: `missing tool: yarn` (or `tar`, `flock`, `curl`) with `deploy.sh runs under sudo` | You ran `sudo infra/deploy.sh`. `sudo` resets `PATH` to `secure_path`, which has no `/usr/local/bin` on Fedora and the RHEL family. Run `infra/deploy.sh` as your own user (it calls `sudo` itself), or link the tool into `/usr/bin`. |
| A deploy: `<dir> does not allow running programs` | The temporary directory (`TMPDIR`, else `/tmp`) is on a `noexec` file system. Set `TMPDIR` to a directory on one that allows execution, then run the deploy again. |
| nginx: `unknown directive "http2"` | nginx older than 1.25.1 (RHEL 9 installs 1.20, Ubuntu 24.04 1.24). Install a newer one (the nginx.org packages; on RHEL 9 `sudo dnf module enable nginx:1.26`, then `sudo dnf install nginx`), or in your copy of the dashboard vhost add `http2` to both `listen` lines (`listen 443 ssl http2;`) and delete the line `http2 on;`: with both, nginx -t still says `unknown directive "http2"`. (A later nginx only warns that the `listen` form is deprecated.) |
| `DRY_RUN must be 0 or 1` | Use `--dry-run`, or `DRY_RUN=1`. Words such as `true` are refused on purpose: they would run the command for real. |
| `uninstall`: `could not stop and disable <unit>` | `/opt` and the unit files are still in place. Look at `systemctl status <unit>`, fix it, run `uninstall` again (the nginx files are already gone; that step is skipped). |
| `refusing to uninstall: C15T_APP_DIR ... ` | The variable points at a path that is too short or relative. Use the same value you used for the deploy. |
| First deploy: `CONSENT_API_HOST is not set in ...` | The env file is still empty. Fill it in (step 2 of "Install"). |
