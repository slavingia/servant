#!/usr/bin/env bash
# Installs or updates everything on the instance (docs/aws.md). Runs as root on Ubuntu 24.04, from a checkout of this
# repository in /opt/servant/src, with /etc/servant/settings.json in place. template.yaml's first start runs it, and so
# does every update. Safe to run again.
set -euo pipefail
die() { echo "install: $*" >&2; exit 1; }
say() { echo "==> $*"; }
[[ $EUID -eq 0 ]] || die "run as root"
SRC=/opt/servant/src; HERE=$SRC/deploy/aws
[[ "$(cd "$(dirname "$0")" && pwd)" == "$HERE" ]] || die "run it from $HERE"
. /etc/os-release; [[ "$ID $VERSION_ID" == "ubuntu 24.04" ]] || die "this needs Ubuntu 24.04"
NODE_VERSION=22.21.1 MOTE_REF=937c9a8
umask 022
cd / # the users below can't be in whatever folder this was started from
export DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=a

say "System packages"
apt-get update -qq
apt-get install -y -qq --no-install-recommends nftables git python3 python3-venv build-essential ripgrep openssl ca-certificates curl xz-utils sudo unattended-upgrades >/dev/null
# Security fixes install themselves, and a restart they need happens at night.
cat > /etc/apt/apt.conf.d/52servant <<'APT'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
Unattended-Upgrade::Automatic-Reboot "true";
Unattended-Upgrade::Automatic-Reboot-Time "08:00";
APT

if [[ "$(/usr/local/bin/node -v 2>/dev/null)" != "v$NODE_VERSION" ]]; then
  say "Node $NODE_VERSION"
  case "$(uname -m)" in x86_64) arch=x64 ;; aarch64) arch=arm64 ;; *) die "unsupported processor $(uname -m)" ;; esac
  tmp="$(mktemp -d)"; file="node-v$NODE_VERSION-linux-$arch.tar.xz"
  curl -fsSL "https://nodejs.org/dist/v$NODE_VERSION/$file" -o "$tmp/$file"
  curl -fsSL "https://nodejs.org/dist/v$NODE_VERSION/SHASUMS256.txt" -o "$tmp/sums"
  (cd "$tmp" && grep " $file\$" sums | sha256sum -c --quiet -) || die "Node did not match its checksum"
  rm -rf /opt/servant/node; mkdir -p /opt/servant/node; tar -xJf "$tmp/$file" -C /opt/servant/node --strip-components=1 --no-same-owner
  for c in node npm npx; do ln -sfn "/opt/servant/node/bin/$c" "/usr/local/bin/$c"; done
  rm -rf "$tmp"
fi
if [[ "$(cat /opt/servant/mote/ref 2>/dev/null)" != "$MOTE_REF" ]]; then
  say "mote"
  rm -rf /opt/servant/mote; python3 -m venv /opt/servant/mote
  /opt/servant/mote/bin/pip install -q --no-cache-dir "https://github.com/slavingia/mote/archive/$MOTE_REF.tar.gz"
  echo "$MOTE_REF" > /opt/servant/mote/ref
fi

say "Users and folders"
for u in servant servant-broker servant-gate servant-build; do id "$u" >/dev/null 2>&1 || useradd --system --user-group --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin "$u"; done
# Its users don't see what others are running, and a login here can't read anyone's folder.
install -d -m 0755 /srv/servant /srv/servant/people /srv/servant/repos /srv/servant/agent /usr/local/libexec/servant
chown servant:servant /srv/servant/repos
install -d -o servant -g servant -m 0700 /srv/servant/data /srv/servant/marks /srv/servant/server-home
install -d -o servant -g servant -m 0755 /srv/servant/guard
install -d -m 0755 /etc/servant; install -d -o servant-gate -g servant-gate -m 0700 /etc/servant/gate
# The disk may come from another computer, where these users had other numbers.
chown -R servant:servant /srv/servant/data /srv/servant/marks /srv/servant/server-home /srv/servant/repos
find /srv/servant/people -mindepth 1 -maxdepth 1 ! -group servant -exec chgrp -hR servant {} +
find /srv/servant/people -mindepth 1 -maxdepth 1 ! -perm 2750 -exec chmod 2750 {} +

say "The browser app"
commit="$(git -C "$SRC" rev-parse HEAD)"
if [[ "$(cat /opt/servant/web/commit 2>/dev/null)" != "$commit" ]]; then
  # Built by a user that can reach nothing here: the packages it installs are other people's code.
  build=/opt/servant/build; rm -rf "$build"; install -d -o servant-build -g servant-build -m 0700 "$build"
  git -C "$SRC" archive HEAD app | tar -x -C "$build" --no-same-owner; chown -R servant-build:servant-build "$build"
  as_build() { (cd "$build/app" && runuser -u servant-build -- env -i PATH=/usr/local/bin:/usr/bin:/bin HOME="$build" CI=1 EXPO_NO_TELEMETRY=1 "$@"); }
  as_build npm ci --ignore-scripts --no-audit --no-fund --loglevel=error
  as_build npx expo export -p web --output-dir "$build/web" >/dev/null
  rm -rf "$build/web/vercel.json" "$build/web/metadata.json" "$build/web/site"; find "$build/web" -name '*.map' -delete
  rm -rf /opt/servant/web.new; cp -r --no-preserve=ownership,mode "$build/web" /opt/servant/web.new; echo "$commit" > /opt/servant/web.new/commit
  rm -rf /opt/servant/web; mv /opt/servant/web.new /opt/servant/web; rm -rf "$build"
fi

say "Settings"
[[ "${1:-}" != --fetch ]] || /usr/local/bin/node "$HERE/settings.mjs" fetch
[[ -f /etc/servant/gate/cert.pem ]] || (umask 077; openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -days 3650 -subj /CN=servant -keyout /etc/servant/gate/key.pem -out /etc/servant/gate/cert.pem 2>/dev/null; chown servant-gate:servant-gate /etc/servant/gate/*.pem)
/usr/local/bin/node "$HERE/settings.mjs" home
# Servant's own key for signing in with Login.gov, if the team file turns that on. Login.gov is given the certificate.
data=/srv/servant/data
[[ -f "$data/sign-in.pem" ]] || (umask 077; openssl req -x509 -newkey rsa:2048 -nodes -days 365 -subj /CN=servant -keyout "$data/sign-in.pem.new" -out "$data/sign-in.crt" 2>/dev/null; chown servant:servant "$data"/sign-in.*; mv "$data/sign-in.pem.new" "$data/sign-in.pem")
ruby="$(/usr/local/bin/node "$HERE/settings.mjs" ruby)"
if [[ -n "$ruby" ]]; then
  # For projects such as Rails apps. Nothing of these runs by itself: with-services starts a database for one preview.
  mkdir -p /etc/postgresql-common; echo "create_main_cluster = false" > /etc/postgresql-common/createcluster.conf
  [[ -e /usr/bin/redis-server ]] || ln -sfn /dev/null /etc/systemd/system/redis-server.service
  apt-get install -y -qq --no-install-recommends postgresql postgresql-contrib redis-server jq unzip pkg-config zlib1g-dev libssl-dev libreadline-dev libyaml-dev libffi-dev libgmp-dev libpq-dev libxml2-dev libxslt1-dev libcurl4-openssl-dev libsqlite3-dev >/dev/null
  if [[ "$(cat /opt/servant/ruby/version 2>/dev/null)" != "$ruby" ]]; then
    say "Ruby $ruby"
    build=/opt/servant/build-ruby; rm -rf "$build"; install -d -o servant-build -g servant-build -m 0700 "$build"
    curl -fsSL https://cache.ruby-lang.org/pub/ruby/index.txt -o "$build/index"; read -r url sum < <(awk -v v="ruby-$ruby" '$1 == v && $2 ~ /\.tar\.xz$/ { print $2, $4 }' "$build/index") || die "there is no Ruby $ruby"
    curl -fsSL "$url" -o "$build/ruby.tar.xz"; echo "$sum  $build/ruby.tar.xz" | sha256sum -c --quiet - || die "Ruby did not match its checksum"
    tar -xJf "$build/ruby.tar.xz" -C "$build" --strip-components=1 --no-same-owner; chown -R servant-build:servant-build "$build"
    (cd "$build" && runuser -u servant-build -- env -i PATH=/usr/bin:/bin HOME="$build" bash -c './configure --prefix=/opt/servant/ruby --disable-install-doc && make -j"$(nproc)"' >"$build/log" 2>&1) || { tail -n 30 "$build/log" >&2; die "Ruby could not be built"; }
    rm -rf /opt/servant/ruby; make -C "$build" install >/dev/null; echo "$ruby" > /opt/servant/ruby/version; rm -rf "$build"
  fi
  install -m 0755 "$HERE/bin/with-services" /usr/local/bin/with-services
fi
runuser -u servant -- /usr/local/bin/node "$HERE/settings.mjs" write
install -m 0755 "$HERE/bin/servant" /usr/local/bin/servant
install -m 0755 "$HERE/bin/as-person" /usr/local/libexec/servant/as-person
cat > /etc/sudoers.d/servant.new <<'SUDO'
# The server may start a command as a person's own user, and nothing else. No terminal, so that it can also end it.
Defaults!/usr/local/libexec/servant/as-person !use_pty, !requiretty, !syslog, !pam_session
servant ALL=(root) NOPASSWD: /usr/local/libexec/servant/as-person
SUDO
visudo -cqf /etc/sudoers.d/servant.new || die "the sudo rule is wrong"
chmod 0440 /etc/sudoers.d/servant.new; mv /etc/sudoers.d/servant.new /etc/sudoers.d/servant
ports="$(for i in $(seq 0 399); do printf '%s . %s-%s, ' $((20000 + i)) $((10000 + i * 50)) $((10049 + i * 50)); done)"
sed "s/OWN_PORTS/${ports%, }/; s/{ 0, BROKER }/{ 0, $(id -u servant-broker) }/" "$HERE/firewall.nft" > /etc/servant/firewall.nft.new
nft -c -f /etc/servant/firewall.nft.new || die "the firewall rules are wrong"
mv /etc/servant/firewall.nft.new /etc/servant/firewall.nft

say "Services"
install -m 0644 "$HERE"/units/*.service /etc/systemd/system/
systemctl daemon-reload
systemctl enable -q servant-firewall servant-broker servant-gate servant
systemctl restart servant-firewall servant-broker servant-gate

as_servant() { runuser -u servant -- env -i PATH=/usr/bin:/bin HOME=/srv/servant/server-home GIT_TERMINAL_PROMPT=0 "$@"; }
projects="$(/usr/local/bin/node "$HERE/settings.mjs" projects)"
# The broker was just restarted, and what follows asks it.
for _ in $(seq 40); do curl -s -o /dev/null http://127.0.0.1:7001/ && break; sleep 0.5; done
# Each person's clone is made from a copy that belongs to the servant user, which git allows only for folders named here.
# Both are named in full: git 2.43 (Ubuntu 24.04) has no "/*", and it checks the .git folder when cloning.
git config --system --unset-all safe.directory || true
while read -r id repo; do
  [[ -n "${repo:-}" ]] || continue
  for dir in "/srv/servant/repos/$id" "/srv/servant/repos/$id/.git"; do git config --system --add safe.directory "$dir"; done
  git config --system --replace-all "url.http://127.0.0.1:7001/github/$repo.insteadOf" "https://github.com/$repo"
  at="/srv/servant/repos/$id"
  if [[ ! -d "$at/.git" ]]; then
    say "A copy of $repo"
    rm -rf "$at.new"
    # Nothing here is ever thrown away by git: each person's clone borrows from it.
    if as_servant git clone --quiet --single-branch --no-tags -c gc.auto=0 "https://github.com/$repo" "$at.new" </dev/null; then as_servant mv "$at.new" "$at"
    else echo "install: $repo could not be copied yet. Give the server its GitHub token (docs/aws.md), then run the update again." >&2; fi
  else as_servant git -C "$at" fetch --quiet origin </dev/null && as_servant git -C "$at" merge --quiet --ff-only '@{upstream}' </dev/null || echo "install: $repo could not be brought up to date" >&2
  fi
done <<<"$projects"
systemctl restart servant
for _ in $(seq 60); do [[ "$(curl -fsSk https://127.0.0.1:8443/healthz 2>/dev/null)" == ready ]] && break; sleep 1; done
[[ "$(curl -fsSk https://127.0.0.1:8443/healthz 2>/dev/null)" == ready ]] || { journalctl -u servant -u servant-gate -n 40 --no-pager >&2; die "it did not start"; }
say "Servant is running ($commit)"
