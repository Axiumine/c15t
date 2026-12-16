#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 Axiumine

# Tests for the OpenRC side of `infra/deploy.sh install` and `uninstall` (Alpine Linux), and for the scripts
# in infra/openrc. No root, no sudo, no Docker, no network, no real OpenRC, nginx or nft: the host is a
# directory tree under a temporary directory (C15T_ROOT), and rc-service, rc-update, adduser, addgroup, nginx
# and nft are stand-ins that record how they were called. systemctl is a tripwire: with C15T_INIT=openrc
# deploy.sh must never call it. Nothing outside the temporary directory is read or written.
#
#   infra/test/openrc.test.sh
#
# Covers: install writes the init scripts (0755) and the weekly refresh script, creates the user with
# adduser, makes the env files and enables the services and crond, and is idempotent; a differing script is
# replaced and kept as <name>.c15t-saved without the execute bit; uninstall stops and removes them, uses
# http.d when nginx has no conf.d, keeps the env files and the Cloudflare files, and is a no-op the second
# time; --dry-run changes nothing; the systemd path is not touched (C15T_INIT unset picks OpenRC only without
# systemctl); the env loader in the three scripts is one block and reads a KEY=VALUE file without evaluating it.
# SC2016: the conditions given to chk are single-quoted on purpose, chk evaluates them later.
# SC2034: the variables they read (before, after) are used inside them.
# shellcheck disable=SC2016,SC2034
set -euo pipefail
export LC_ALL=C

HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
DEPLOY=$HERE/../deploy.sh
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
DEFAULT=$WORK/default    # the default runlevel, one name per line
mkdir -p "${BIN:?}"
: >"$CALLS"
: >"$FORBIDDEN"
: >"$ACTIVE"
: >"$DEFAULT"
cat >"$BIN/rc-service" <<STANDIN
#!/usr/bin/env bash
echo "rc-service \$*" >>"$CALLS"
if [[ -n \${FAKE_RC_FAIL:-} && " \$* " == *" \$FAKE_RC_FAIL "* ]]; then exit 1; fi
name=\$1 verb=\${2:-}
case \$verb in
  status) if grep -qxF -- "\$name" "$ACTIVE"; then echo " * status: started"; exit 0; fi; echo " * status: stopped"; exit 3 ;;
  start) grep -qxF -- "\$name" "$ACTIVE" || echo "\$name" >>"$ACTIVE" ;;
  stop) if [[ -z \${FAKE_STOP_NOOP:-} ]]; then grep -vxF -- "\$name" "$ACTIVE" >"$ACTIVE.new" || true; mv "$ACTIVE.new" "$ACTIVE"; fi ;;
esac
STANDIN
cat >"$BIN/rc-update" <<STANDIN
#!/usr/bin/env bash
echo "rc-update \$*" >>"$CALLS"
case \$1 in
  show) while IFS= read -r n; do printf '%20s | default\n' "\$n"; done <"$DEFAULT" ;;
  add) echo "\$2" >>"$DEFAULT" ;;
  del) grep -vxF -- "\$2" "$DEFAULT" >"$DEFAULT.new" || true; mv "$DEFAULT.new" "$DEFAULT" ;;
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
done < <(grep -rhoE --exclude='.*' 'snippets/[A-Za-z0-9._-]+\.conf' "\$conf/http.d" 2>/dev/null | sort -u || true)
exit \$status
STANDIN
for tool in adduser addgroup nft; do printf '#!/usr/bin/env bash\necho "%s $*" >>"%s"\n' "$tool" "$CALLS" >"$BIN/$tool"; done
for tool in systemctl useradd userdel deluser psql dropdb pg_dump yarn curl git sudo; do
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
  : >"$DEFAULT"
  unset FAKE_RC_FAIL FAKE_STOP_NOOP C15T_APP_DIR C15T_ENV_DIR C15T_NGINX_DIR C15T_INITD_DIR C15T_PERIODIC_DIR C15T_NFT_DIR \
    C15T_SERVICES C15T_NGINX_CONF_D SUDO_USER DRY_RUN
  export C15T_ROOT=$1 C15T_SUDO='' C15T_SRC_DIR=$SRC C15T_INIT=openrc
  export RC_SERVICE_BIN=$BIN/rc-service RC_UPDATE_BIN=$BIN/rc-update NGINX_BIN=$BIN/nginx NFT_BIN=$BIN/nft
  export ADDUSER_BIN=$BIN/adduser ADDGROUP_BIN=$BIN/addgroup SYSTEMCTL_BIN=$BIN/systemctl
  export FAKE_NGINX_DIR=$1/etc/nginx
  C15T_ENV_OWNER=$(id -un)
  C15T_ENV_GROUP=$(id -gn)
  C15T_USER=$(id -un)
  C15T_GROUP=$(id -gn)
  export C15T_ENV_OWNER C15T_ENV_GROUP C15T_USER C15T_GROUP
}

# bare_host: an Alpine layout that never ran install: init.d, periodic, nginx with http.d and no conf.d.
bare_host() {
  T=$WORK/host.$((++n))
  mkdir -p "$T/etc/init.d" "$T/etc/periodic/weekly" "$T/etc/nginx/http.d" "$T/opt"
  : >"$T/etc/init.d/crond"   # busybox-openrc
  use_host "$T"
}

# installed_host: bare_host after a real install, plus what a deploy puts on it.
installed_host() {
  bare_host
  bash "$DEPLOY" install >/dev/null 2>&1
  mkdir -p "$T/opt/c15t-platform/releases/abc123" "$T/etc/nginx/snippets"
  : >"$T/opt/c15t-platform/releases/abc123/.release-ok"
  ln -s releases/abc123 "$T/opt/c15t-platform/current"
  : >"$T/opt/c15t-platform/.deploy.lock"
  cp "$SRC/infra/nginx/c15t.conf" "$T/etc/nginx/snippets/c15t.conf"
  echo "upstream c15t_consent_api { server host:1; }" >"$T/etc/nginx/http.d/c15t-upstreams.conf"
  echo "real_ip_header CF-Connecting-IP;" >"$T/etc/nginx/http.d/cloudflare-realip.conf"
  echo "# not ours" >"$T/etc/nginx/http.d/other.conf"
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
chk "install --dry-run: exit 0, the host is unchanged, nothing is enabled or started" '((RC == 0)) && [[ $(snap "$T") == "$before" ]] && ! called "rc-update add" && ! called "rc-service crond start" && no_forbidden'

bare_host
C15T_USER=c15ttestuser C15T_GROUP=c15ttestgrp run_deploy install
chk "install: user and group are made with addgroup and adduser (-S, /sbin/nologin)" '((RC == 0)) && called "addgroup -S c15ttestgrp" && called "adduser -S -D -H -h /nonexistent -s /sbin/nologin -G c15ttestgrp c15ttestuser"'
chk "install: init scripts are executable and identical to infra/openrc" '(for f in c15t-consent-api c15t-dashboard-api c15t-cloudflare-nft; do [[ -x $T/etc/init.d/$f && $(mode_of "$T/etc/init.d/$f") == 755 ]] && cmp -s "$SRC/infra/openrc/$f" "$T/etc/init.d/$f" || exit 1; done)'
chk "install: the weekly refresh script goes to the periodic directory, without a dot in its name" '[[ -x $T/etc/periodic/weekly/c15t-cloudflare-ips ]] && cmp -s "$SRC/infra/openrc/c15t-cloudflare-ips" "$T/etc/periodic/weekly/c15t-cloudflare-ips"'
chk "install: two empty env files, mode 0600; the directory 0750" '[[ $(mode_of "$T/etc/c15t-platform/consent-api.env") == 600 && ! -s $T/etc/c15t-platform/consent-api.env && $(mode_of "$T/etc/c15t-platform/dashboard-api.env") == 600 && $(mode_of "$T/etc/c15t-platform") == 750 ]]'
chk "install: both services join the default runlevel; the boot nft script is not enabled and no service is started" 'called "rc-update add c15t-consent-api default" && called "rc-update add c15t-dashboard-api default" && ! called "rc-update add c15t-cloudflare-nft" && ! called "rc-service c15t-"'
chk "install: crond is enabled and started for the weekly refresh" 'called "rc-update add crond default" && called "rc-service crond start"'
chk "install: no systemd unit file, and systemctl is never called" '[[ ! -e $T/etc/systemd ]] && no_forbidden'

before=$(snap "$T")
: >"$CALLS"
run_deploy install
chk "second install: exit 0, nothing changes, nothing is enabled again" '((RC == 0)) && [[ $(snap "$T") == "$before" ]] && ! called "rc-update add" && ! called "rc-update del" && has "unchanged: $T/etc/init.d/c15t-consent-api" && has "kept, never overwritten"'

echo "# my edit" >>"$T/etc/init.d/c15t-consent-api"
run_deploy install
chk "an edited init script is replaced and kept as .c15t-saved, which is not executable" '((RC == 0)) && cmp -s "$SRC/infra/openrc/c15t-consent-api" "$T/etc/init.d/c15t-consent-api" && grep -q "my edit" "$T/etc/init.d/c15t-consent-api.c15t-saved" && [[ ! -x $T/etc/init.d/c15t-consent-api.c15t-saved ]] && has "differs from"'

bare_host
rm -rf "${T:?}/etc/init.d"
run_deploy install
chk "install without /etc/init.d stops and says so" '((RC != 0)) && has "does not exist (is this an OpenRC host?)"'

bare_host
rm "$T/etc/init.d/crond"
run_deploy install
chk "install without the crond init script stops, names busybox-openrc and changes nothing" '((RC != 0)) && has "apk add busybox-openrc" && [[ ! -e $T/etc/c15t-platform ]] && ! called "rc-update add"'

bare_host
for bad_dir in relative/dir / /etc "$T/etc/../etc/init.d"; do
  C15T_INITD_DIR=$bad_dir run_deploy install
  chk "install refuses C15T_INITD_DIR=${bad_dir#"$T"}" '((RC != 0)) && has "refusing to install"'
done

bare_host
unset C15T_INIT
SYSTEMCTL_BIN=no-such-systemctl C15T_HOST_OS=Linux run_deploy install --dry-run
chk "C15T_INIT unset and no systemctl: OpenRC is picked (init.d, not systemd)" '((RC == 0)) && has "would install $T/etc/init.d/c15t-consent-api" && ! has "installed $T/etc" && no_forbidden'
C15T_INIT=bogus run_deploy install --dry-run
chk "C15T_INIT=bogus is refused" '((RC != 0)) && has "C15T_INIT must be systemd, openrc or freebsd"'

# ---- uninstall -------------------------------------------------------------------------------------------

installed_host
before=$(snap "$T")
run_deploy uninstall --dry-run
chk "uninstall --dry-run: exit 0, the host is unchanged, no state-changing call" '((RC == 0)) && [[ $(snap "$T") == "$before" ]] && ! called " stop" && ! called "rc-update del" && ! called " reload" && no_forbidden'

run_deploy uninstall
chk "uninstall: services stopped, taken out of the runlevel, scripts and /opt removed" '((RC == 0)) && called "rc-service c15t-consent-api stop" && called "rc-update del c15t-consent-api default" && called "rc-update del c15t-dashboard-api default" && [[ ! -e $T/etc/init.d/c15t-consent-api && ! -e $T/etc/init.d/c15t-dashboard-api && ! -e $T/opt/c15t-platform && ! -e $T/etc/periodic/weekly/c15t-cloudflare-ips ]]'
chk "uninstall: the nginx test comes before the reload, the services stop after" '(($(line_of "nginx -t") > 0)) && (($(line_of "nginx -t") < $(line_of "rc-service nginx reload")))'
chk "uninstall: the nginx files in http.d are removed, a file that is not ours stays" '[[ ! -e $T/etc/nginx/http.d/c15t-upstreams.conf && ! -e $T/etc/nginx/snippets/c15t.conf && -f $T/etc/nginx/http.d/other.conf ]]'
chk "uninstall: the env files and the Cloudflare real_ip file are kept, crond is not touched, the user hint is deluser" '[[ -f $T/etc/c15t-platform/consent-api.env && -f $T/etc/nginx/http.d/cloudflare-realip.conf ]] && ! called "rc-update del crond" && ! called "rc-service crond stop" && has "deluser" && ! has "disabling cloudflare-ips.timer" && has "periodic directory" && no_forbidden'
before=$(snap "$T")
: >"$CALLS"
run_deploy uninstall
chk "second uninstall: exit 0, nothing changes, no stop, no reload" '((RC == 0)) && [[ $(snap "$T") == "$before" ]] && ! called " stop" && ! called " reload" && has "openrc: no c15t unit files"'

installed_host
printf '#!/bin/sh\nexec "$@"\n' >"$BIN/doas"
chmod +x "$BIN/doas"
C15T_SUDO=doas C15T_USER=nobody run_deploy uninstall
chk "uninstall with C15T_SUDO=doas: the user hint says doas deluser, not sudo, and the weekly script, not a timer" '((RC == 0)) && has "doas deluser nobody" && ! has "sudo deluser" && has "the c15t-cloudflare-nft init script" && has "weekly refresh script is gone"'
/bin/rm -f "$BIN/doas"

installed_host
run_deploy uninstall --remove-cloudflare --purge-config
chk "--remove-cloudflare and --purge-config: real_ip file and env files are removed too" '((RC == 0)) && [[ ! -e $T/etc/nginx/http.d/cloudflare-realip.conf && ! -e $T/etc/c15t-platform/consent-api.env ]]'

installed_host
rm "$T/etc/init.d/c15t-dashboard-api"
run_deploy uninstall
chk "a service that runs without its init script keeps everything, and says why" '((RC != 0)) && has "c15t-dashboard-api.service is running, but its unit file is not in $T/etc/init.d" && [[ -d $T/opt/c15t-platform && -f $T/etc/init.d/c15t-consent-api ]]'

installed_host
FAKE_STOP_NOOP=1 run_deploy uninstall
chk "a service that does not stop keeps /opt" '((RC != 0)) && has "is still running after it was stopped" && [[ -d $T/opt/c15t-platform ]]'

installed_host
echo "include snippets/c15t.conf;" >"$T/etc/nginx/http.d/website.conf"
run_deploy uninstall
chk "a website vhost in http.d that still includes the snippet: nginx -t fails, the files are put back" '((RC != 0)) && has "nginx -t rejects the configuration" && [[ -f $T/etc/nginx/snippets/c15t.conf && -f $T/etc/nginx/http.d/c15t-upstreams.conf && -f $T/etc/init.d/c15t-consent-api ]]'

# ---- the scripts in infra/openrc ---------------------------------------------------------------------------

for f in c15t-consent-api c15t-dashboard-api c15t-cloudflare-nft c15t-cloudflare-ips; do
  RC=0
  OUT=$(sh -n "$SRC/infra/openrc/$f" 2>&1) || RC=$?
  chk "$f: sh -n accepts it, SPDX header present" '((RC == 0)) && grep -q "SPDX-License-Identifier: AGPL-3.0-or-later" "$SRC/infra/openrc/$f"'
done
block() { sed -n '/^# c15t_load_env FILE/,/^}$/p' "$1"; }
RC=0
OUT=$(diff <(block "$SRC/infra/openrc/c15t-consent-api") <(block "$SRC/infra/openrc/c15t-dashboard-api") && diff <(block "$SRC/infra/openrc/c15t-consent-api") <(block "$SRC/infra/openrc/c15t-cloudflare-ips")) || RC=$?
chk "the env loader is the same block in the three scripts, and not empty" '((RC == 0)) && [[ -n $(block "$SRC/infra/openrc/c15t-consent-api") ]]'
chk "no script uses eval, source or a dot-include" '! grep -nE "(^|[;[:space:]])(eval|source)[[:space:]]|^[[:space:]]*\. " "$SRC"/infra/openrc/c15t-*'
chk "the services run as c15t, supervised, with no new privileges, umask 0077 and UTC" '(for f in c15t-consent-api c15t-dashboard-api; do grep -q "^command_user=\"c15t:c15t\"" "$SRC/infra/openrc/$f" && grep -q "^supervisor=supervise-daemon" "$SRC/infra/openrc/$f" && grep -q "^no_new_privs=yes" "$SRC/infra/openrc/$f" && grep -q "^umask=0077" "$SRC/infra/openrc/$f" && grep -q "TZ=UTC" "$SRC/infra/openrc/$f" || exit 1; done)'

# The loader, run by sh: a value stays text, comments and bad lines are skipped, quotes are stripped.
block "$SRC/infra/openrc/c15t-consent-api" >"$WORK/loader.sh"
cat >"$WORK/env.test" <<'ENVFILE'
# comment
; also a comment
PLAIN=value
QUOTED="two words"
SINGLE='it is'
SECRET=a$b `touch PWNED` ; $(touch PWNED2) "q"
  SPACED  =  padded value
EMPTY=
1BAD=x
BAD KEY=y
no equals sign
ENVFILE
printf 'TAIL=tail' >>"$WORK/env.test"
mkdir "$WORK/loader-cwd"
RC=0
OUT=$(cd "$WORK/loader-cwd" && sh -c '. ../loader.sh; c15t_load_env ../env.test
for v in PLAIN QUOTED SINGLE SECRET SPACED EMPTY TAIL; do eval "printf \"%s=[%s]\\n\" $v \"\${$v-UNSET}\""; done
env | grep -c "^1BAD=\|^BAD KEY=" || true
ls' 2>&1) || RC=$?
chk "loader: a value is text (no expansion, no command substitution), quotes are stripped, bad lines are skipped" '((RC == 0)) && [[ $OUT == *"PLAIN=[value]"* && $OUT == *"QUOTED=[two words]"* && $OUT == *"SINGLE=[it is]"* && $OUT == *"SECRET=[a\$b \`touch PWNED\` ; \$(touch PWNED2) \"q\"]"* && $OUT == *"SPACED=[padded value]"* && $OUT == *"EMPTY=[]"* && $OUT == *"TAIL=[tail]"* && $OUT != *PWNED[[:space:]]* ]] && [[ ! -e $WORK/loader-cwd/PWNED && ! -e $WORK/loader-cwd/PWNED2 ]]'
chk "loader: a missing file is an error, not a silent success" '! (cd "$WORK/loader-cwd" && sh -c ". ../loader.sh; c15t_load_env ./does-not-exist" >/dev/null 2>&1)'

# The weekly script: no deploy yet means exit 0 with a message.
RC=0
OUT=$(sed "s|^script=.*|script=$WORK/none.sh|" "$SRC/infra/openrc/c15t-cloudflare-ips" | sh 2>&1) || RC=$?
chk "cloudflare-ips script before the first deploy: exit 0 and says there is nothing to refresh" '((RC == 0)) && has "nothing to refresh"'

echo
echo "$pass passed, $fail failed"
((fail == 0))
