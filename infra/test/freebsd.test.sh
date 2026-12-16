#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 Axiumine

# Tests for the FreeBSD side of `infra/deploy.sh install` and `uninstall`, for the pf allowlist of
# `infra/nginx/update-cloudflare-ips.sh`, and for the scripts in infra/freebsd. They run on Linux: no root,
# no sudo, no Docker, no network, no real FreeBSD. The host is a directory tree under a temporary directory
# (C15T_ROOT) with the /usr/local/etc layout, and service, sysrc, pw, pfctl, nginx and the BSD forms of rm
# are stand-ins that record how they were called. systemctl, rc-service and nft are tripwires: with
# C15T_INIT=freebsd deploy.sh must never call them. Nothing outside the temporary directory is read or written.
# What these tests cannot show is that the real FreeBSD tools accept the calls; that was checked on a
# FreeBSD 15.2 virtual machine (docs/installation.md, "FreeBSD").
#
#   infra/test/freebsd.test.sh
#
# Covers: install writes the rc.d scripts (0755) and the periodic script (800.c15t-cloudflare-ips), creates the
# user with pw, makes the env files (root:wheel in real life) and the nginx directories FreeBSD's package lacks,
# warns when nginx.conf includes none of them, enables the services with sysrc and starts nothing, and is
# idempotent; a differing script is replaced and kept without the execute bit; uninstall stops (onestop), removes
# the sysrc variables, scripts and /opt (rm -rfx, as FreeBSD's rm wants), keeps the Cloudflare files and the env
# files, prints the pw userdel hint and is a no-op the second time; the pf table and rules are written by
# update-cloudflare-ips.sh and refreshed with pfctl -T replace; the env loader is the one block of the OpenRC scripts.
# SC2016: the conditions given to chk are single-quoted on purpose, chk evaluates them later.
# SC2034: the variables they read (before, after) are used inside them.
# shellcheck disable=SC2016,SC2034
set -euo pipefail
export LC_ALL=C

HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
DEPLOY=$HERE/../deploy.sh
CFIPS=$HERE/../nginx/update-cloudflare-ips.sh
SRC=$(cd "$HERE/../.." && pwd)
WORK=$(mktemp -d)
[[ -n $WORK && -d $WORK ]] || { echo "mktemp -d failed" >&2; exit 2; }
trap 'rm -rf "${WORK:?}"' EXIT
# The stand-in tools below are run from this directory: a noexec TMPDIR would fail every check with "missing tool".
printf '#!/bin/sh\nexit 0\n' >"$WORK/exec-probe" && chmod +x "$WORK/exec-probe"
"$WORK/exec-probe" 2>/dev/null || { echo "the temporary directory ($WORK) does not allow running programs (mounted noexec?): set TMPDIR to a directory that does" >&2; exit 2; }
rm -f "$WORK/exec-probe"
pass=0
fail=0

ok() { pass=$((pass + 1)); printf 'ok   %s\n' "$1"; }
bad() { fail=$((fail + 1)); printf 'FAIL %s\n     %s\n' "$1" "$2"; }

# ---- stand-ins -----------------------------------------------------------------------------------------

CALLS=$WORK/calls
FORBIDDEN=$WORK/forbidden
BIN=$WORK/bin
ACTIVE=$WORK/active      # services that "run", one name per line
RCCONF=$WORK/rcconf      # the variables sysrc has set, one NAME=VALUE per line
mkdir -p "${BIN:?}"
: >"$CALLS"
: >"$FORBIDDEN"
: >"$ACTIVE"
: >"$RCCONF"
cat >"$BIN/service" <<STANDIN
#!/usr/bin/env bash
echo "service \$*" >>"$CALLS"
if [[ -n \${FAKE_RC_FAIL:-} && " \$* " == *" \$FAKE_RC_FAIL "* ]]; then exit 1; fi
name=\$1 verb=\${2:-}
case \$verb in
  onestatus) grep -qxF -- "\$name" "$ACTIVE" && exit 0; exit 1 ;;
  onestart) grep -qxF -- "\$name" "$ACTIVE" || echo "\$name" >>"$ACTIVE" ;;
  onestop)
    # the real one exits 1 for a service that is not running
    if ! grep -qxF -- "\$name" "$ACTIVE"; then echo "\$name not running?" >&2; exit 1; fi
    if [[ -z \${FAKE_STOP_NOOP:-} ]]; then grep -vxF -- "\$name" "$ACTIVE" >"$ACTIVE.new" || true; mv "$ACTIVE.new" "$ACTIVE"; fi ;;
esac
STANDIN
cat >"$BIN/sysrc" <<STANDIN
#!/usr/bin/env bash
echo "sysrc \$*" >>"$CALLS"
case \$1 in
  -x) grep -v "^\$2=" "$RCCONF" >"$RCCONF.new" || true; mv "$RCCONF.new" "$RCCONF" ;;
  -n) grep "^\$2=" "$RCCONF" | head -1 | cut -d= -f2- ;;
  *=*) grep -v "^\${1%%=*}=" "$RCCONF" >"$RCCONF.new" || true; mv "$RCCONF.new" "$RCCONF"; echo "\$1" >>"$RCCONF" ;;
esac
STANDIN
# nginx -t fails like the real one when a vhost includes a snippet that does not exist.
cat >"$BIN/nginx" <<STANDIN
#!/usr/bin/env bash
echo "nginx \$*" >>"$CALLS"
status=0
conf=\$FAKE_NGINX_DIR
while IFS= read -r inc; do
  if [[ ! -e \$conf/\$inc ]]; then echo "nginx: [emerg] open() \"\$conf/\$inc\" failed" >&2; status=1; fi
done < <(grep -rhoE --exclude='.*' 'snippets/[A-Za-z0-9._-]+\.conf' "\$conf/conf.d" 2>/dev/null | sort -u || true)
exit \$status
STANDIN
# FreeBSD's rm has -x and no --one-file-system and no --version; this one refuses what FreeBSD refuses.
cat >"$BIN/rm" <<STANDIN
#!/usr/bin/env bash
echo "rm \$*" >>"$CALLS"
args=()
for a in "\$@"; do
  case \$a in
    --version | --one-file-system) echo "rm: unrecognized option '\$a'" >&2; exit 64 ;;
    -rfx) args+=(-rf) ;;
    *) args+=("\$a") ;;
  esac
done
exec /bin/rm "\${args[@]}"
STANDIN
# FreeBSD's chmod reads a "--" after the mode as a file name; this one fails the same way.
cat >"$BIN/chmod" <<STANDIN
#!/usr/bin/env bash
echo "chmod \$*" >>"$CALLS"
if [[ \${2:-} == -- ]]; then echo "chmod: --: No such file or directory" >&2; exit 1; fi
exec /bin/chmod "\$@"
STANDIN
for tool in pw pfctl; do printf '#!/usr/bin/env bash\necho "%s $*" >>"%s"\n' "$tool" "$CALLS" >"$BIN/$tool"; done
for tool in systemctl rc-service rc-update nft useradd userdel adduser deluser psql dropdb pg_dump yarn curl git sudo; do
  printf '#!/usr/bin/env bash\necho "%s $*" >>"%s"\nexit 1\n' "$tool" "$FORBIDDEN" >"$BIN/$tool"
done
chmod +x "${BIN:?}"/*
export PATH=$BIN:$PATH

# ---- the host under test -------------------------------------------------------------------------------

n=0
use_host() {
  : >"$CALLS"
  : >"$FORBIDDEN"
  : >"$ACTIVE"
  : >"$RCCONF"
  unset FAKE_RC_FAIL FAKE_STOP_NOOP C15T_APP_DIR C15T_ENV_DIR C15T_NGINX_DIR C15T_INITD_DIR C15T_PERIODIC_DIR C15T_NFT_DIR \
    C15T_SERVICES C15T_NGINX_CONF_D SUDO_USER DRY_RUN
  export C15T_ROOT=$1 C15T_SUDO='' C15T_SRC_DIR=$SRC C15T_INIT=freebsd C15T_HOST_OS=FreeBSD
  export SERVICE_BIN=$BIN/service SYSRC_BIN=$BIN/sysrc PW_BIN=$BIN/pw PFCTL_BIN=$BIN/pfctl NGINX_BIN=$BIN/nginx
  export FAKE_NGINX_DIR=$1/usr/local/etc/nginx
  C15T_ENV_OWNER=$(id -un)
  C15T_ENV_GROUP=$(id -gn)
  C15T_USER=$(id -un)
  C15T_GROUP=$(id -gn)
  export C15T_ENV_OWNER C15T_ENV_GROUP C15T_USER C15T_GROUP
}

# bare_host: a FreeBSD layout that never ran install: rc.d, periodic and a bare nginx (no conf.d), and /opt.
bare_host() {
  T=$WORK/host.$((++n))
  mkdir -p "$T/usr/local/etc/rc.d" "$T/usr/local/etc/periodic/weekly" "$T/usr/local/etc/nginx" "$T/opt"
  printf 'events {}\nhttp {\n    include conf.d/*.conf;\n    include sites-enabled/*;\n}\n' >"$T/usr/local/etc/nginx/nginx.conf"
  use_host "$T"
}

# installed_host: bare_host after a real install, plus what a deploy puts on it.
installed_host() {
  bare_host
  bash "$DEPLOY" install >/dev/null 2>&1
  mkdir -p "$T/opt/c15t-platform/releases/abc123"
  : >"$T/opt/c15t-platform/releases/abc123/.release-ok"
  ln -s releases/abc123 "$T/opt/c15t-platform/current"
  : >"$T/opt/c15t-platform/.deploy.lock"
  cp "$SRC/infra/nginx/c15t.conf" "$T/usr/local/etc/nginx/snippets/c15t.conf"
  echo "upstream c15t_consent_api { server host:1; }" >"$T/usr/local/etc/nginx/conf.d/c15t-upstreams.conf"
  echo "real_ip_header CF-Connecting-IP;" >"$T/usr/local/etc/nginx/conf.d/cloudflare-realip.conf"
  echo "# not ours" >"$T/usr/local/etc/nginx/conf.d/other.conf"
  mkdir -p "$T/usr/local/etc/pf.d"
  : >"$T/usr/local/etc/pf.d/c15t-cloudflare.table"
  : >"$T/usr/local/etc/pf.d/c15t-cloudflare.pf.conf"
  printf 'c15t-consent-api\nc15t-dashboard-api\n' >"$ACTIVE"
  : >"$CALLS"
}

run_deploy() {
  [[ -n ${C15T_ROOT:-} && $C15T_ROOT == "$WORK"/* ]] || { echo "test bug: C15T_ROOT is not a test host" >&2; exit 2; }
  RC=0
  OUT=$(bash "$DEPLOY" "$@" 2>&1) || RC=$?
}
# The tests run on Linux and on FreeBSD: no `stat -c` or `find -printf`.
mode_of() { stat -c %a "$1" 2>/dev/null || stat -f %Lp "$1"; }
snap() { # every path with type, link target and mode, plus the checksum of every file
  (cd "$1" && {
    find . | sort | while IFS= read -r p; do
      if [[ -L $p ]]; then printf '%s|l|%s\n' "$p" "$(readlink "$p")"
      elif [[ -d $p ]]; then printf '%s|d|%s\n' "$p" "$(mode_of "$p")"
      else printf '%s|f|%s\n' "$p" "$(mode_of "$p")"; fi
    done
    find . -type f -exec sha256sum {} + | sort
  })
}
chk() { if eval "$2"; then ok "$1"; else bad "$1" "exit=$RC; output: $(tail -n 12 <<<"$OUT"); calls: $(tr '\n' ';' <"$CALLS")"; fi; }
has() { [[ $OUT == *"$1"* ]]; }
called() { grep -qF -- "$1" "$CALLS"; }
line_of() { grep -nF -- "$1" "$CALLS" | head -1 | cut -d: -f1; }
no_forbidden() { [[ ! -s $FORBIDDEN ]]; }

# ---- install ---------------------------------------------------------------------------------------------

bare_host
before=$(snap "$T")
run_deploy install --dry-run
chk "install --dry-run: exit 0, the host is unchanged, nothing is enabled or created" '((RC == 0)) && [[ $(snap "$T") == "$before" ]] && ! called "sysrc c15t" && ! called "pw useradd" && no_forbidden'

bare_host
C15T_USER=c15ttestuser C15T_GROUP=c15ttestgrp run_deploy install
chk "install: the group and the user are made with pw (no home, nologin)" '((RC == 0)) && called "pw groupadd -n c15ttestgrp" && called "pw useradd -n c15ttestuser -g c15ttestgrp -d /nonexistent -s /usr/sbin/nologin"'
chk "install: rc.d scripts are executable and identical to infra/freebsd" '(for f in c15t-consent-api c15t-dashboard-api; do [[ -x $T/usr/local/etc/rc.d/$f && $(mode_of "$T/usr/local/etc/rc.d/$f") == 755 ]] && cmp -s "$SRC/infra/freebsd/$f" "$T/usr/local/etc/rc.d/$f" || exit 1; done)'
chk "install: the weekly refresh is 800.c15t-cloudflare-ips in the periodic directory, and there is no nft boot script" '[[ -x $T/usr/local/etc/periodic/weekly/800.c15t-cloudflare-ips ]] && cmp -s "$SRC/infra/freebsd/c15t-cloudflare-ips" "$T/usr/local/etc/periodic/weekly/800.c15t-cloudflare-ips" && [[ ! -e $T/usr/local/etc/rc.d/c15t-cloudflare-nft ]]'
chk "install: two empty env files, mode 0600, below /usr/local/etc/c15t-platform (0750)" '[[ $(mode_of "$T/usr/local/etc/c15t-platform/consent-api.env") == 600 && ! -s $T/usr/local/etc/c15t-platform/consent-api.env && $(mode_of "$T/usr/local/etc/c15t-platform/dashboard-api.env") == 600 && $(mode_of "$T/usr/local/etc/c15t-platform") == 750 ]]'
chk "install: both services are enabled with sysrc and none is started" 'grep -qx "c15t_consent_api_enable=YES" "$RCCONF" && grep -qx "c15t_dashboard_api_enable=YES" "$RCCONF" && ! called "service c15t-" && ! called "onestart"'
chk "install: nginx gets the directories its package lacks, and nothing is warned when nginx.conf includes conf.d" '[[ -d $T/usr/local/etc/nginx/conf.d && -d $T/usr/local/etc/nginx/snippets && -d $T/usr/local/etc/nginx/sites-available && -d $T/usr/local/etc/nginx/sites-enabled ]] && ! has "does not include conf.d/"'
chk "install: no systemd unit, no OpenRC runlevel, no nft, and the tripwires stay quiet" '[[ ! -e $T/etc/systemd && ! -e $T/etc/init.d ]] && no_forbidden'

bare_host
printf 'events {}\nhttp {\n    server { listen 80; }\n}\n' >"$T/usr/local/etc/nginx/nginx.conf"
run_deploy install
chk "install: an nginx.conf without the conf.d include is warned about, with the two lines to add" '((RC == 0)) && has "does not include conf.d/" && has "include conf.d/*.conf; include sites-enabled/*;"'

before=$(snap "$T")
: >"$CALLS"
run_deploy install
chk "second install: exit 0, nothing changes, nothing is enabled again" '((RC == 0)) && [[ $(snap "$T") == "$before" ]] && has "unchanged: $T/usr/local/etc/rc.d/c15t-consent-api" && has "kept, never overwritten"'

echo "# my edit" >>"$T/usr/local/etc/rc.d/c15t-consent-api"
run_deploy install
chk "an edited rc.d script is replaced and kept as .c15t-saved, which is not executable" '((RC == 0)) && cmp -s "$SRC/infra/freebsd/c15t-consent-api" "$T/usr/local/etc/rc.d/c15t-consent-api" && grep -q "my edit" "$T/usr/local/etc/rc.d/c15t-consent-api.c15t-saved" && [[ ! -x $T/usr/local/etc/rc.d/c15t-consent-api.c15t-saved ]] && has "differs from"'

bare_host
rm -rf "${T:?}/usr/local/etc/rc.d"
run_deploy install
chk "install without /usr/local/etc/rc.d stops and says so" '((RC != 0)) && has "does not exist (is this a FreeBSD host?)"'

bare_host
for bad_dir in relative/dir / /usr "$T/usr/local/../local/etc/rc.d"; do
  C15T_INITD_DIR=$bad_dir run_deploy install
  chk "install refuses C15T_INITD_DIR=${bad_dir#"$T"}" '((RC != 0)) && has "refusing to install"'
done

bare_host
unset C15T_INIT
run_deploy install --dry-run
chk "C15T_INIT unset on FreeBSD: freebsd is picked, with the /usr/local/etc paths" '((RC == 0)) && has "would install $T/usr/local/etc/rc.d/c15t-consent-api" && ! has "installed $T/usr" && no_forbidden'
C15T_HOST_OS=Linux run_deploy install --dry-run
chk "C15T_INIT unset on another system: not freebsd (systemd, which is not installed on this host tree)" '((RC != 0)) && has "is this a systemd host?" && ! has "FreeBSD"'

# ---- uninstall -------------------------------------------------------------------------------------------

installed_host
before=$(snap "$T")
run_deploy uninstall --dry-run
chk "uninstall --dry-run: exit 0, the host is unchanged, no state-changing call" '((RC == 0)) && [[ $(snap "$T") == "$before" ]] && ! called "onestop" && ! called "sysrc -x" && ! called "onereload" && no_forbidden'

run_deploy uninstall
chk "uninstall: services stopped with onestop, their sysrc variables removed, scripts and /opt gone" '((RC == 0)) && called "service c15t-consent-api onestop" && called "sysrc -x c15t_consent_api_enable" && called "sysrc -x c15t_dashboard_api_enable" && ! grep -q c15t "$RCCONF" && [[ ! -e $T/usr/local/etc/rc.d/c15t-consent-api && ! -e $T/usr/local/etc/rc.d/c15t-dashboard-api && ! -e $T/opt/c15t-platform && ! -e $T/usr/local/etc/periodic/weekly/800.c15t-cloudflare-ips ]]'
chk "uninstall: releases/ is removed with rm -rfx, never --one-file-system" 'called "rm -rfx -- $T/opt/c15t-platform/releases" && ! called "--one-file-system"'
chk "uninstall: the nginx test comes before the reload" '(($(line_of "nginx -t") > 0)) && (($(line_of "nginx -t") < $(line_of "service nginx onereload")))'
chk "uninstall: the nginx files in conf.d are removed, a file that is not ours stays" '[[ ! -e $T/usr/local/etc/nginx/conf.d/c15t-upstreams.conf && ! -e $T/usr/local/etc/nginx/snippets/c15t.conf && -f $T/usr/local/etc/nginx/conf.d/other.conf ]]'
chk "uninstall: env files, the real_ip file and the pf files are kept; the user hint is pw userdel" '[[ -f $T/usr/local/etc/c15t-platform/consent-api.env && -f $T/usr/local/etc/nginx/conf.d/cloudflare-realip.conf && -f $T/usr/local/etc/pf.d/c15t-cloudflare.table && -f $T/usr/local/etc/pf.d/c15t-cloudflare.pf.conf ]] && has "pw userdel" && ! has "disabling cloudflare-ips.timer" && has "periodic directory" && no_forbidden'
before=$(snap "$T")
: >"$CALLS"
run_deploy uninstall
chk "second uninstall: exit 0, nothing changes, no stop, no reload" '((RC == 0)) && [[ $(snap "$T") == "$before" ]] && ! called "onestop" && ! called "onereload" && has "freebsd: no c15t unit files"'

installed_host
run_deploy uninstall --remove-cloudflare --purge-config
chk "--remove-cloudflare and --purge-config: real_ip, pf files and env files are removed; pf itself is left loaded" '((RC == 0)) && [[ ! -e $T/usr/local/etc/nginx/conf.d/cloudflare-realip.conf && ! -e $T/usr/local/etc/pf.d/c15t-cloudflare.table && ! -e $T/usr/local/etc/pf.d/c15t-cloudflare.pf.conf && ! -e $T/usr/local/etc/c15t-platform/consent-api.env ]] && has "service pf reload" && ! called "pfctl"'

installed_host
: >"$ACTIVE"
run_deploy uninstall
chk "uninstall when the services are not running (install ran, no deploy did): exit 0, no onestop for a stopped service, everything removed" '((RC == 0)) && ! called "onestop" && [[ ! -e $T/usr/local/etc/rc.d/c15t-consent-api && ! -e $T/opt/c15t-platform ]] && ! grep -q c15t "$RCCONF"'

installed_host
mkdir -p "$T/etc"
echo "include \"$T/usr/local/etc/pf.d/c15t-cloudflare.pf.conf\"" >"$T/etc/pf.conf"
before=$(snap "$T")
run_deploy uninstall --remove-cloudflare
chk "--remove-cloudflare while pf.conf still includes the rules file: stops first, changes nothing, says what to do" '((RC != 0)) && [[ $(snap "$T") == "$before" ]] && has "still includes" && has "service pf reload" && has "Nothing was changed"'
run_deploy uninstall --remove-cloudflare --dry-run
chk "the same with --dry-run: a warning, exit 0" '((RC == 0)) && has "a real run stops here"'
: >"$T/etc/pf.conf"
run_deploy uninstall --remove-cloudflare
chk "after the include line is gone from pf.conf the same command succeeds, removes the pf files and names the command that empties the table" '((RC == 0)) && [[ ! -e $T/usr/local/etc/pf.d/c15t-cloudflare.table && ! -e $T/usr/local/etc/pf.d/c15t-cloudflare.pf.conf ]] && has "-T kill"'

installed_host
rm "$T/usr/local/etc/rc.d/c15t-dashboard-api"
run_deploy uninstall
chk "a service that runs without its rc.d script keeps everything, and says why" '((RC != 0)) && has "c15t-dashboard-api.service is running, but its unit file is not in $T/usr/local/etc/rc.d" && [[ -d $T/opt/c15t-platform && -f $T/usr/local/etc/rc.d/c15t-consent-api ]]'

installed_host
FAKE_STOP_NOOP=1 run_deploy uninstall
chk "a service that does not stop keeps /opt" '((RC != 0)) && has "is still running after it was stopped" && [[ -d $T/opt/c15t-platform ]]'

installed_host
echo "include snippets/c15t.conf;" >"$T/usr/local/etc/nginx/conf.d/website.conf"
run_deploy uninstall
chk "a website vhost that still includes the snippet: nginx -t fails, the files are put back" '((RC != 0)) && has "nginx -t rejects the configuration" && [[ -f $T/usr/local/etc/nginx/snippets/c15t.conf && -f $T/usr/local/etc/nginx/conf.d/c15t-upstreams.conf && -f $T/usr/local/etc/rc.d/c15t-consent-api ]]'

# ---- the BSD userland forms ----------------------------------------------------------------------------------

# file_mtime and the symlink move, taken out of deploy.sh: on FreeBSD stat wants -f %m, and mv wants -h where GNU has -T.
helpers=$WORK/userland.sh
sed -n '/^file_mtime() {/,/^$/p' "$DEPLOY" >"$helpers"
printf '#!/usr/bin/env bash\necho "stat $*" >>"%s"\necho 1700000000\n' "$CALLS" >"$BIN/stat"
chmod +x "$BIN/stat"
: >"$CALLS"
RC=0
OUT=$(HOST_OS=FreeBSD bash -c '. "$1"; file_mtime /some/file' _ "$helpers" 2>&1) || RC=$?
chk "file_mtime on FreeBSD runs stat -f %m" '((RC == 0)) && called "stat -f %m /some/file" && [[ $OUT == 1700000000 ]]'
: >"$CALLS"
OUT=$(HOST_OS=Linux bash -c '. "$1"; file_mtime /some/file' _ "$helpers" 2>&1) || RC=$?
chk "file_mtime elsewhere runs stat -c %Y" 'called "stat -c %Y /some/file"'
/bin/rm -f "${BIN:?}/stat"
grep -q 'MV_LINK=-h' "$DEPLOY" && RC=0 || RC=1
chk "deploy.sh moves the current symlink with mv -h on FreeBSD" '((RC == 0)) && grep -q "mv \"\$MV_LINK\" -- \"\$APP_DIR/.current.new\" \"\$CURRENT\"" "$DEPLOY"'
RC=0
OUT=$(bash "$DEPLOY" --help 2>&1) || RC=$?
chk "--help prints the header, FreeBSD options included" '((RC == 0)) && has "C15T_HOST_OS" && has "800.c15t-cloudflare-ips"'

# ---- the pf allowlist ----------------------------------------------------------------------------------------

fixture=$WORK/cf
mkdir -p "$fixture"
printf '%s\n' 173.245.48.0/20 103.21.244.0/22 103.22.200.0/22 103.31.4.0/22 141.101.64.0/18 108.162.192.0/18 >"$fixture/ips-v4"
printf '%s\n' 2400:cb00::/32 2606:4700::/32 2803:f800::/32 2405:b500::/32 >"$fixture/ips-v6"
# The refresh script reads Cloudflare's lists through curl; this stand-in answers from the fixtures, so the test needs no real curl.
cat >"$BIN/fixture-curl" <<STANDIN
#!/usr/bin/env bash
url=\${!#}
case \$url in *ips-v4) cat "$fixture/ips-v4" ;; *ips-v6) cat "$fixture/ips-v6" ;; *) exit 22 ;; esac
STANDIN
chmod +x "$BIN/fixture-curl"
cf_run() { # cf_run OUT_DIR [args]: the refresh against the fixtures, as FreeBSD
  local out=$1
  shift
  RC=0
  OUT=$(C15T_INIT=freebsd CURL_BIN=$BIN/fixture-curl CF_IPS_V4_URL=file://$fixture/ips-v4 CF_IPS_V6_URL=file://$fixture/ips-v6 EXTRA_ALLOW=192.0.2.0/24 \
    bash "$CFIPS" --out-dir "$out" "$@" 2>&1) || RC=$?
}
cf_run "$WORK/cf-out"
chk "pf: the table file has one range per line, Cloudflare's v4 and v6 and EXTRA_ALLOW" '((RC == 0)) && (($(wc -l <"$WORK/cf-out/pf.d/c15t-cloudflare.table") == 11)) && grep -qx "173.245.48.0/20" "$WORK/cf-out/pf.d/c15t-cloudflare.table" && grep -qx "2606:4700::/32" "$WORK/cf-out/pf.d/c15t-cloudflare.table" && grep -qx "192.0.2.0/24" "$WORK/cf-out/pf.d/c15t-cloudflare.table"'
chk "pf: the rules file reads the table, passes loopback and the table, blocks the rest on 80 and 443, and has no nft" 'grep -q "^table <c15t_cloudflare> persist file \"$WORK/cf-out/pf.d/c15t-cloudflare.table\"" "$WORK/cf-out/pf.d/c15t-cloudflare.pf.conf" && grep -q "^pass in quick on lo0 all" "$WORK/cf-out/pf.d/c15t-cloudflare.pf.conf" && grep -q "^pass in quick proto tcp from <c15t_cloudflare> to any port { 80, 443 }" "$WORK/cf-out/pf.d/c15t-cloudflare.pf.conf" && grep -q "^block in quick proto tcp from any to any port { 80, 443 }" "$WORK/cf-out/pf.d/c15t-cloudflare.pf.conf" && [[ ! -e $WORK/cf-out/nftables.d ]]'
chk "pf: the real_ip file is written like everywhere else, and pfctl was not called without --apply-nft" '[[ -f $WORK/cf-out/nginx/conf.d/cloudflare-realip.conf ]] && ! called "pfctl"'
before=$(cat "$WORK/cf-out/pf.d/c15t-cloudflare.table")
cf_run "$WORK/cf-out"
chk "pf: a second run changes nothing" '((RC == 0)) && [[ $(cat "$WORK/cf-out/pf.d/c15t-cloudflare.table") == "$before" ]] && [[ $OUT == *"unchanged: $WORK/cf-out/pf.d/c15t-cloudflare.table"* ]]'
cf_run "$WORK/cf-dry" --dry-run
chk "pf: --dry-run shows both files and writes none" '((RC == 0)) && [[ $OUT == *"would create: $WORK/cf-dry/pf.d/c15t-cloudflare.table"* && $OUT == *"would create: $WORK/cf-dry/pf.d/c15t-cloudflare.pf.conf"* && ! -e $WORK/cf-dry/pf.d ]]'
cf_run "$WORK/cf-none" --no-nft
chk "pf: --no-nft writes no firewall file" '((RC == 0)) && [[ ! -e $WORK/cf-none/pf.d ]] && [[ -f $WORK/cf-none/nginx/conf.d/cloudflare-realip.conf ]]'

# --apply-nft is ignored under --out-dir (tests never touch the host), so the apply path runs against a temporary tree
# through NGINX_CONF_DIR, NFT_DIR and PF_CONF; the curl stand-in answers from the fixtures, pfctl and sysrc record the calls.
apply_dir=$WORK/apply
mkdir -p "$apply_dir/nginx/conf.d" "$apply_dir/pf.d"
cf_apply() {
  RC=0
  : >"$CALLS"
  OUT=$(C15T_INIT=freebsd CURL_BIN=$BIN/fixture-curl CF_RELOAD=0 CF_NFT_APPLY=1 \
    NGINX_CONF_DIR=$apply_dir/nginx/conf.d NFT_DIR=$apply_dir/pf.d PF_CONF=$apply_dir/pf.conf PFCTL_BIN=$BIN/pfctl SYSRC_BIN=$BIN/sysrc \
    UFW_FILE=$apply_dir/ufw.sh bash "$CFIPS" 2>&1) || RC=$?
}
: >"$apply_dir/pf.conf"
: >"$RCCONF"
cf_apply
chk "pf --apply-nft: pfctl replaces the table from the file, and the missing include and pf_enable are warned about" '((RC == 0)) && called "pfctl -t c15t_cloudflare -T replace -f $apply_dir/pf.d/c15t-cloudflare.table" && [[ $OUT == *"pf table c15t_cloudflare loaded"* && $OUT == *"pf does not block anyone yet"* && $OUT == *"sysrc pf_enable=YES"* ]]'
echo "include \"$apply_dir/pf.d/c15t-cloudflare.pf.conf\"" >"$apply_dir/pf.conf"
echo "pf_enable=YES" >"$RCCONF"
cf_apply
chk "pf --apply-nft: with the include in pf.conf and pf_enable=YES there is no warning" '((RC == 0)) && called "pfctl -t c15t_cloudflare -T replace" && [[ $OUT != *"does not block"* ]]'

# ---- the scripts in infra/freebsd ----------------------------------------------------------------------------

for f in c15t-consent-api c15t-dashboard-api c15t-cloudflare-ips; do
  RC=0
  OUT=$(sh -n "$SRC/infra/freebsd/$f" 2>&1) || RC=$?
  chk "$f: sh -n accepts it, SPDX header present" '((RC == 0)) && grep -q "SPDX-License-Identifier: AGPL-3.0-or-later" "$SRC/infra/freebsd/$f"'
done
for f in c15t-consent-api c15t-dashboard-api; do
  svc=${f//-/_}
  chk "$f: PROVIDE, rcvar and name agree; the env file is read as root in start_precmd; daemon(8) runs node without new privileges" 'grep -qx "# PROVIDE: $svc" "$SRC/infra/freebsd/$f" && grep -q "^name=\"$svc\"" "$SRC/infra/freebsd/$f" && grep -q "^rcvar=\"${svc}_enable\"" "$SRC/infra/freebsd/$f" && grep -q "^start_precmd=\"c15t_prestart\"" "$SRC/infra/freebsd/$f" && grep -q "c15t_load_env \"\${${svc}_envfile}\"" "$SRC/infra/freebsd/$f" && grep -q "proccontrol -m nonewprivs -s enable /usr/local/bin/node" "$SRC/infra/freebsd/$f" && grep -q "^command=\"/usr/sbin/daemon\"" "$SRC/infra/freebsd/$f" && grep -q "^command_args=\"-f -r -R 2 -P " "$SRC/infra/freebsd/$f" && ! grep -qE "(^|[^a-z_])eval[[:space:]]|^[[:space:]]*\\. .*env" "$SRC/infra/freebsd/$f"'
done
block() { sed -n '/^# c15t_load_env FILE/,/^}$/p' "$1"; }
RC=0
OUT=$(for f in "$SRC"/infra/openrc/c15t-consent-api "$SRC"/infra/openrc/c15t-dashboard-api "$SRC"/infra/openrc/c15t-cloudflare-ips "$SRC"/infra/freebsd/c15t-consent-api "$SRC"/infra/freebsd/c15t-dashboard-api "$SRC"/infra/freebsd/c15t-cloudflare-ips; do block "$f" | sha256sum; done | sort -u | wc -l | tr -d " ") || RC=$?
chk "the env loader is the same block in the three OpenRC and the three FreeBSD scripts" '((RC == 0)) && [[ $OUT == 1 ]] && [[ -n $(block "$SRC/infra/freebsd/c15t-consent-api") ]]'

echo
echo "$pass passed, $fail failed"
((fail == 0))
