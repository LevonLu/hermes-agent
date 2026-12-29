#!/bin/bash
# This helper is sent over wsl.exe. There is no TCP listener, system daemon,
# password login, port reservation, or edit to the user's SSH configuration.
set -euo pipefail
umask 077
action=$1
instance=$2
[[ "$instance" =~ ^[a-f0-9]{32}$ && "$HOME" =~ ^/home/[a-zA-Z0-9._-]+$ && $EUID -ne 0 ]] ||
  { echo 'Use a regular Debian user with a home under /home.' >&2; exit 1; }
root="$HOME/.cache/hermes-light-client"
run="$root/run-$instance"
if [[ "$action" == close ]]; then
  if [[ -d "$run" && ! -L "$run" ]]; then
    rm -f -- "$run/host" "$run/host.pub" "$run/client.pub" "$run/sshd_config" "$run/stdio" "$run/sshd.pid"
    rmdir -- "$run"
  fi
  exit 0
fi
[[ "$action" == open && "$3" =~ ^ssh-ed25519\ [A-Za-z0-9+/=]+$ ]] || exit 2
user=$(id -un)
hermes=$(command -v hermes || true)
[[ -x "$hermes" ]] || hermes="$HOME/.local/bin/hermes"
[[ -x "$hermes" ]] || { echo 'Hermes is missing in Debian.' >&2; exit 1; }
mkdir -p "$root"
mkdir "$run"
printf '%s\n' "$3" > "$run/client.pub"
ssh-keygen -q -t ed25519 -N '' -f "$run/host"

sshd=/usr/sbin/sshd
lib=
helpers=/usr/lib/openssh
if [[ ! -x "$sshd" ]]; then
  # Debian 13 amd64 without a system sshd. Extract signed-repository packages
  # unprivileged. Cache only the programs, never any authentication keys.
  version=$(LC_ALL=C apt-cache policy openssh-server | awk '/Candidate:/ {print $2}')
  [[ "$version" =~ ^[0-9a-zA-Z:~.+_-]+$ ]] || { echo 'No Debian openssh-server candidate available.' >&2; exit 1; }
  tools="$root/openssh-$(printf '%s' "$version" | tr : _)"
  if [[ ! -x "$tools/usr/sbin/sshd" ]]; then
    stage=$(mktemp -d "$root/setup.XXXXXXXX")
    (
      cd "$stage"
      apt-get download openssh-server libwrap0 libwtmpdb0 >&2
      for deb in ./*.deb; do dpkg-deb -x "$deb" tree; done
      mv -T tree "$tools"
      rm -f -- ./*.deb
    )
    rmdir "$stage"
  fi
  sshd="$tools/usr/sbin/sshd"
  helpers="$tools/usr/lib/openssh"
  lib="$tools/usr/lib/x86_64-linux-gnu"
fi
cat > "$run/sshd_config" <<EOF
HostKey $run/host
AuthorizedKeysFile $run/client.pub
PidFile $run/sshd.pid
AllowUsers $user
UsePAM no
PermitRootLogin no
StrictModes yes
PubkeyAuthentication yes
AuthenticationMethods publickey
PasswordAuthentication no
KbdInteractiveAuthentication no
AllowTcpForwarding local
PermitOpen 127.0.0.1:* localhost:*
AllowAgentForwarding no
X11Forwarding no
PermitTTY no
PrintMotd no
LogLevel ERROR
EOF
if [[ -n "$lib" ]]; then
  printf 'SshdSessionPath %s/sshd-session\nSshdAuthPath %s/sshd-auth\n' "$helpers" "$helpers" >> "$run/sshd_config"
fi
cat > "$run/stdio" <<EOF
#!/bin/sh
cd "$run" || exit 1
export LD_LIBRARY_PATH="$lib"
exec "$sshd" -i -e -f "$run/sshd_config"
EOF
chmod 700 "$run/stdio"
LD_LIBRARY_PATH="$lib" "$sshd" -t -f "$run/sshd_config"
"$hermes" gateway ensure --no-replace --timeout 75 --json |
  python3 -c 'import json, sys; sys.exit(0 if json.load(sys.stdin)["state"] == "ready" else "Gateway not ready")'
python3 - "$user" "$hermes" "$run/stdio" "$run/host.pub" <<'PY'
import json, pathlib, sys
user, hermes, proxy, public_key = sys.argv[1:]
print(json.dumps(dict(user=user, hermes=hermes, proxy=proxy,
                      publicKey=' '.join(pathlib.Path(public_key).read_text().split()[:2]))))
PY
