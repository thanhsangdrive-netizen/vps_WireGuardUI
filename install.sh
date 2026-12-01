#!/usr/bin/env bash
#
# WireGuard UI: one-click installer
#
#   curl -fsSL https://raw.githubusercontent.com/theweakestharrison/WireGuardUI/main/install.sh | sudo bash
#   curl -fsSL .../install.sh | sudo bash -s -- --domain vpn.example.com   # + automatic HTTPS
#   sudo bash install.sh --help
#
# Re-running the script updates the app and keeps all clients, settings and history. It keeps a copy
# of itself at /opt/wireguard-ui/install.sh for that (and for --reset-password and --uninstall).
#
set -Eeuo pipefail
umask 022

# --- Where to download the app from when the script does not sit in the project folder
# (curl | bash, or the copy in /opt/wireguard-ui). Set WGUI_TARBALL to install from a fork.
WGUI_TARBALL="${WGUI_TARBALL:-https://github.com/thanhsangdrive-netizen/vps_WireGuardUI/archive/refs/heads/main.tar.gz}"

INSTALL_DIR="/opt/wireguard-ui"
DATA_DIR="/var/lib/wireguard-ui"
CONF_DIR="/etc/wireguard-ui"
ENV_FILE="$CONF_DIR/wireguard-ui.env"
PW_FILE="$CONF_DIR/admin-password"
UNIT_FILE="/etc/systemd/system/wireguard-ui.service"
GUARD_UNIT="/etc/systemd/system/wgui-honey-routing-guard.service"
HONEY_WATCHDOG_UNIT="/etc/systemd/system/wg-honey-dynamic-watchdog.service"
HONEY_WATCHDOG_TIMER="/etc/systemd/system/wg-honey-dynamic-watchdog.timer"
DOCKER_DROPIN="/etc/systemd/system/docker.service.d/10-wgui-honey-routing-guard.conf"
CADDY_UNIT="/etc/systemd/system/wireguard-ui-caddy.service"
CADDY_FILE="/etc/caddy/wireguard-ui.Caddyfile"
CADDY_MARKER="$CONF_DIR/.caddy-installed"
NODE_MAJORS="24 22"

WG_HOST=""
WG_PORT="51820"
UI_PORT="51821"
WG_ADDRESS="10.8.0.1/24"
WG_ADDRESS6=""
WG_DNS="1.1.1.1, 1.0.0.1"
WG_IFACE="wg0"
DOMAIN=""
ADMIN_PASSWORD=""
ACTION="install"
PURGE=0
FORCE=0
INSECURE=0
IMPORT=0
SET_PORT=0
SET_UI_PORT=0

# ----------------------------------------------------------------- output
if [[ -t 1 ]]; then
  BOLD=$'\e[1m'; DIM=$'\e[2m'; RED=$'\e[31m'; GREEN=$'\e[32m'; YELLOW=$'\e[33m'; BLUE=$'\e[34m'; RESET=$'\e[0m'
else
  BOLD=""; DIM=""; RED=""; GREEN=""; YELLOW=""; BLUE=""; RESET=""
fi
step() { printf '\n%s==>%s%s %s%s\n' "$BLUE$BOLD" "$RESET" "$BOLD" "$*" "$RESET"; }
info() { printf '    %s\n' "$*"; }
ok()   { printf '    %s✓%s %s\n' "$GREEN" "$RESET" "$*"; }
warn() { printf '    %s!%s %s\n' "$YELLOW" "$RESET" "$*"; }
die()  { printf '\n%sError:%s %s\n\n' "$RED$BOLD" "$RESET" "$*" >&2; exit 1; }
trap 'die "Installation failed on line $LINENO. Fix the problem above and run the script again. It is safe to re-run."' ERR

usage() {
  cat <<EOF
${BOLD}WireGuard UI installer${RESET}

Usage: sudo bash install.sh [options]

  --host <ip|domain>     Public address clients connect to (auto-detected)
  --port <port>          WireGuard UDP port (default: $WG_PORT)
  --ui-port <port>       Web UI TCP port (default: $UI_PORT)
  --subnet <cidr>        VPN server address and subnet (default: $WG_ADDRESS)
  --ipv6                 Also give clients IPv6 addresses (fd42:42:42::1/64)
  --dns <list>           DNS servers for clients (default: "$WG_DNS")
  --interface <name>     WireGuard interface name (default: $WG_IFACE)
  --domain <domain>      Serve the UI over HTTPS on this domain (installs Caddy;
                         the domain's DNS must already point to this server).
                         Can be added later by re-running with --domain.
  --password <pass>      Admin password (default: randomly generated). Use "-" to type it
                         instead of putting it on the command line
  --insecure-http        Serve the UI over plain HTTP (default: HTTPS with a
                         self-signed certificate, or Caddy with --domain)
  --import               Take over an existing WireGuard server with the same interface name
                         and import its key, port, subnet and peers (devices keep working)
  --force                Take over an existing WireGuard interface/config without importing it
  --reset-password       Set a new admin password (random, or the one given with --password)
  --uninstall            Remove WireGuard UI (keeps data; add --purge to delete it)
  -h, --help             Show this help

VPN settings (host, port, subnet, DNS) only apply on the first install;
change them later in the web UI.
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --host) WG_HOST="${2:?}"; shift 2 ;;
    --port) WG_PORT="${2:?}"; SET_PORT=1; shift 2 ;;
    --ui-port) UI_PORT="${2:?}"; SET_UI_PORT=1; shift 2 ;;
    --subnet) WG_ADDRESS="${2:?}"; shift 2 ;;
    --ipv6) WG_ADDRESS6="fd42:42:42::1/64"; shift ;;
    --dns) WG_DNS="${2:?}"; shift 2 ;;
    --interface) WG_IFACE="${2:?}"; shift 2 ;;
    --domain) DOMAIN="${2:?}"; shift 2 ;;
    --password) ADMIN_PASSWORD="${2:?}"; shift 2 ;;
    --force) FORCE=1; shift ;;
    --insecure-http) INSECURE=1; shift ;;
    --import) FORCE=1; IMPORT=1; shift ;;
    --uninstall) ACTION="uninstall"; shift ;;
    --reset-password) ACTION="reset-password"; shift ;;
    --purge) PURGE=1; shift ;;
    -y|--yes) shift ;;
    -h|--help) usage; exit 0 ;;
    *) die "Unknown option: $1 (see --help)" ;;
  esac
done

[[ "$WG_PORT" =~ ^[0-9]+$ && "$WG_PORT" -ge 1 && "$WG_PORT" -le 65535 ]] || die "Invalid --port"
[[ "$UI_PORT" =~ ^[0-9]+$ && "$UI_PORT" -ge 1 && "$UI_PORT" -le 65535 ]] || die "Invalid --ui-port"
[[ "$WG_IFACE" =~ ^[a-zA-Z0-9_.-]{1,15}$ ]] || die "Invalid --interface (letters, digits, _ . - ; max 15)"
[[ "$WG_ADDRESS" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+/[0-9]+$ ]] || die "Invalid --subnet (expected e.g. 10.8.0.1/24)"
[[ -z "$DOMAIN" || "$DOMAIN" =~ ^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$ ]] || die "Invalid --domain"
[[ -z "$ADMIN_PASSWORD" || ${#ADMIN_PASSWORD} -ge 8 ]] || die "--password must be at least 8 characters"

[[ $EUID -eq 0 ]] || die "Please run as root: sudo bash install.sh"
[[ "$(uname -s)" == "Linux" ]] || die "WireGuard UI runs on Linux servers only."

# Read one value from the service env file (empty if missing). Values are stored
# double-quoted, which both systemd and this script understand.
env_get() { grep -s "^$1=" "$ENV_FILE" 2>/dev/null | tail -n1 | cut -d= -f2- | sed -E 's/^"(.*)"$/\1/' || true; }
# Set (or add) one value in the service env file
env_set() {
  if grep -q "^$1=" "$ENV_FILE"; then sed -i "s|^$1=.*|$1=\"$2\"|" "$ENV_FILE"; else printf '%s="%s"\n' "$1" "$2" >> "$ENV_FILE"; fi
}

# "--password -" reads the password from the terminal instead of the command line,
# where any local user could see it in the process list.
if [[ "$ADMIN_PASSWORD" == "-" ]]; then
  read -rsp "Admin password: " ADMIN_PASSWORD </dev/tty || die "Could not read the password."
  echo
  [[ ${#ADMIN_PASSWORD} -ge 8 ]] || die "The password must be at least 8 characters."
fi

# ------------------------------------------------------------- uninstall
if [[ "$ACTION" == "uninstall" ]]; then
  trap - ERR
  set +e
  step "Removing WireGuard UI"
  systemctl disable --now wireguard-ui.service 2>/dev/null || true
  systemctl disable --now wgui-honey-routing-guard.service 2>/dev/null || true
  systemctl disable --now wg-honey-dynamic-watchdog.timer 2>/dev/null || true
  systemctl disable --now wg-honey-dynamic-watchdog.service 2>/dev/null || true
  rm -f "$HONEY_WATCHDOG_UNIT" "$HONEY_WATCHDOG_TIMER"
  rm -f "$GUARD_UNIT" "$DOCKER_DROPIN"
  rmdir /etc/systemd/system/docker.service.d 2>/dev/null || true
  # Every interface whose config this tool generated
  MANAGED=()
  for conf in /etc/wireguard/*.conf; do
    [[ -f "$conf" ]] || continue
    head -n1 "$conf" | grep -q "Managed by WireGuard UI" && MANAGED+=("$(basename "$conf" .conf)")
  done
  for itf in "${MANAGED[@]}"; do
    systemctl disable --now "wg-quick@${itf}.service" 2>/dev/null || true
    if ip link show "$itf" &>/dev/null; then wg-quick down "$itf" 2>/dev/null || ip link delete dev "$itf" 2>/dev/null || true; fi
    ok "Stopped $itf"
  done
  # Monitoring and blocking rules (DNS redirect, encrypted DNS block, blocked addresses)
  for bin in iptables ip6tables; do
    command -v "$bin" &>/dev/null || continue
    "$bin" -w -t nat -D PREROUTING -j WGUI-DNS 2>/dev/null
    "$bin" -w -D INPUT -j WGUI-DNS-IN 2>/dev/null
    "$bin" -w -S FORWARD 2>/dev/null | grep -E -- '-j WGUI-(DOH|BLOCK)$' | sed 's/^-A /-D /' | while read -r rule; do
      # shellcheck disable=SC2086
      "$bin" -w $rule 2>/dev/null
    done
    "$bin" -w -t nat -F WGUI-DNS 2>/dev/null; "$bin" -w -t nat -X WGUI-DNS 2>/dev/null
    for chain in WGUI-DNS-IN WGUI-DOH WGUI-BLOCK; do "$bin" -w -F "$chain" 2>/dev/null; "$bin" -w -X "$chain" 2>/dev/null; done
  done
  # Internet exit routing: rules at priorities 21000-21999 and their tables (51900 + interface id)
  for fam in -4 -6; do
    ip "$fam" rule show 2>/dev/null | awk -F: '$1 >= 21000 && $1 < 22000 { print $1 }' | while read -r prio; do
      ip "$fam" rule del priority "$prio" 2>/dev/null
    done
    for t in $(seq 51900 51999); do ip "$fam" route flush table "$t" 2>/dev/null; done
  done
  if [[ -f "$CADDY_UNIT" ]]; then
    systemctl disable --now wireguard-ui-caddy.service 2>/dev/null || true
    rm -f "$CADDY_UNIT" "$CADDY_FILE"
    if [[ -f "$CADDY_MARKER" ]]; then
      rm -f /usr/local/bin/caddy
      if [[ $PURGE -eq 1 ]]; then userdel caddy 2>/dev/null; rm -rf /var/lib/caddy; fi
    fi
  fi
  rm -f "$UNIT_FILE" "$GUARD_UNIT" "$HONEY_WATCHDOG_UNIT" "$HONEY_WATCHDOG_TIMER" "$DOCKER_DROPIN" /etc/sysctl.d/99-wireguard-ui.conf
  rm -rf "$INSTALL_DIR"
  systemctl daemon-reload
  if [[ $PURGE -eq 1 ]]; then
    rm -rf "$DATA_DIR" "$CONF_DIR"
    for itf in "${MANAGED[@]}"; do rm -f "/etc/wireguard/${itf}.conf" /etc/wireguard/"${itf}".conf.bak-*; done
    ok "Removed program, data, keys and configuration"
  else
    ok "Removed the program. Data kept in $DATA_DIR and /etc/wireguard (add --purge to delete it)."
  fi
  info "Firewall openings (ufw/firewalld/cloud) were left as they are."
  exit 0
fi

# --------------------------------------------------------- reset password
if [[ "$ACTION" == "reset-password" ]]; then
  [[ -x "$INSTALL_DIR/node/bin/node" && -f "$ENV_FILE" ]] || die "WireGuard UI is not installed."
  # Only the values needed, read safely (the env file is never executed as shell code).
  # The new password travels in the environment, not on a command line.
  WGUI_DATA_DIR="$(env_get WGUI_DATA_DIR)"; export WGUI_DATA_DIR="${WGUI_DATA_DIR:-$DATA_DIR}"
  WGUI_ADMIN_USER="$(env_get WGUI_ADMIN_USER)"; export WGUI_ADMIN_USER="${WGUI_ADMIN_USER:-admin}"
  export WGUI_NEW_PASSWORD="$ADMIN_PASSWORD"
  "$INSTALL_DIR/node/bin/node" --disable-warning=ExperimentalWarning "$INSTALL_DIR/app/server/reset-password.js"
  unset WGUI_NEW_PASSWORD
  echo "All sessions were signed out."
  exit 0
fi

printf '%sWireGuard UI installer%s %s(WireGuard VPN + web management)%s\n' "$BOLD" "$RESET" "$DIM" "$RESET"

# ------------------------------------------------------------ system check
step "Checking system"
[[ -r /etc/os-release ]] || die "Cannot detect the Linux distribution (/etc/os-release missing)."
# shellcheck disable=SC1091
. /etc/os-release
info "OS: ${PRETTY_NAME:-${ID:-unknown}}"

PM=""
if command -v apt-get &>/dev/null; then PM="apt"
elif command -v dnf &>/dev/null; then PM="dnf"
elif command -v yum &>/dev/null; then PM="yum"
elif command -v pacman &>/dev/null; then PM="pacman"
elif command -v zypper &>/dev/null; then PM="zypper"
else die "Unsupported distribution (${ID:-unknown}). Use Debian, Ubuntu, Fedora, RHEL/Rocky/Alma, Arch or openSUSE, or use the Docker image."
fi
[[ -d /run/systemd/system ]] || die "systemd is required. On systems without systemd use the Docker setup instead."

case "$(uname -m)" in
  x86_64|amd64) NODE_ARCH="x64"; CADDY_ARCH="amd64" ;;
  aarch64|arm64) NODE_ARCH="arm64"; CADDY_ARCH="arm64" ;;
  armv7l|armv7*) NODE_ARCH="armv7l"; CADDY_ARCH="armv7" ;;
  *) die "Unsupported CPU architecture: $(uname -m)" ;;
esac
info "Architecture: $(uname -m)"

VIRT="$(systemd-detect-virt 2>/dev/null || true)"
if [[ "$VIRT" == "openvz" || "$VIRT" == "lxc" ]]; then
  warn "Running inside $VIRT: the host kernel must provide WireGuard, otherwise the interface cannot start."
fi

FIRST_INSTALL=0
[[ -f "$DATA_DIR/wireguard-ui.db" ]] || FIRST_INSTALL=1

# On updates, keep the interface/ports that are already in use
if [[ -f "$ENV_FILE" ]]; then
  WG_IFACE="$(env_get WG_INTERFACE)"; WG_IFACE="${WG_IFACE:-wg0}"
  [[ $SET_UI_PORT -eq 1 ]] || { p="$(env_get WGUI_PORT)"; UI_PORT="${p:-$UI_PORT}"; }
  [[ -n "$DOMAIN" ]] || DOMAIN="$(env_get WGUI_DOMAIN)"
fi
if [[ $FIRST_INSTALL -eq 0 && $SET_PORT -eq 0 ]]; then
  p="$(env_get WG_PORT)"; WG_PORT="${p:-$WG_PORT}"
fi

if [[ -n "$WG_ADDRESS6" && "$(cat /proc/sys/net/ipv6/conf/all/disable_ipv6 2>/dev/null || echo 1)" == "1" ]]; then
  die "--ipv6 was requested but IPv6 is disabled on this server (net.ipv6.conf.all.disable_ipv6=1)."
fi

# Refuse to silently take over a WireGuard setup that isn't ours
if [[ $FIRST_INSTALL -eq 1 ]]; then
  CONF_PATH="/etc/wireguard/${WG_IFACE}.conf"
  FOREIGN=""
  if [[ -f "$CONF_PATH" ]] && ! head -n1 "$CONF_PATH" | grep -q "Managed by WireGuard UI"; then FOREIGN="$CONF_PATH exists"; fi
  if [[ -z "$FOREIGN" ]] && ip link show "$WG_IFACE" &>/dev/null; then FOREIGN="network interface $WG_IFACE is already in use"; fi
  if [[ -n "$FOREIGN" ]]; then
    if [[ $FORCE -eq 1 ]]; then
      if [[ $IMPORT -eq 1 && -f "$CONF_PATH" ]]; then
        warn "$FOREIGN. Importing its server key, port, subnet and peers (--import). A backup is kept."
        p="$(grep -iE '^\s*ListenPort\s*=' "$CONF_PATH" | head -n1 | sed -E 's/[^0-9]//g' || true)"
        if [[ "$p" =~ ^[0-9]+$ ]]; then WG_PORT="$p"; fi
      else
        warn "$FOREIGN. Taking it over (--force). Existing config is backed up."
        IMPORT=0
      fi
      systemctl stop "wg-quick@${WG_IFACE}" 2>/dev/null || true
      if ip link show "$WG_IFACE" &>/dev/null; then wg-quick down "$WG_IFACE" 2>/dev/null || ip link delete dev "$WG_IFACE" 2>/dev/null || true; fi
    else
      die "$FOREIGN and is not managed by WireGuard UI.
       Keep it and import its peers: --import   ·   replace it: --force   ·   run next to it: --interface wg1 --port 51830"
    fi
  else
    IMPORT=0
  fi
fi

# ---------------------------------------------------------- dependencies
step "Installing WireGuard and dependencies"
export DEBIAN_FRONTEND=noninteractive
case "$PM" in
  apt)
    APT=(apt-get -o DPkg::Lock::Timeout=600 -y -qq)
    "${APT[@]}" update || warn "apt-get update reported errors (a third-party repository?). Continuing."
    "${APT[@]}" install wireguard-tools iptables iproute2 curl ca-certificates tar openssl >/dev/null
    ;;
  dnf|yum)
    # curl is already present (it fetched this script); asking for it again
    # conflicts with curl-minimal on Fedora / Amazon Linux / minimal RHEL images.
    PKGS=(wireguard-tools iptables iproute ca-certificates tar openssl)
    if ! "$PM" install -y -q "${PKGS[@]}" >/dev/null 2>&1; then
      "$PM" install -y -q epel-release >/dev/null 2>&1 || true
      "$PM" install -y -q "${PKGS[@]}" >/dev/null
    fi
    ;;
  pacman)
    pacman -Syu --noconfirm --needed wireguard-tools iproute2 curl ca-certificates tar openssl >/dev/null
    command -v iptables &>/dev/null || pacman -S --noconfirm --needed iptables-nft >/dev/null
    ;;
  zypper)
    zypper -n -q install wireguard-tools iptables iproute2 curl ca-certificates tar openssl >/dev/null
    ;;
esac
# Re-running the installer also brings wireguard-tools up to date (apt-get install
# and pacman -Syu already do; dnf/yum/zypper "install" leave an installed package as is).
# The tunnels keep running: they live in the kernel, not in these tools.
case "$PM" in
  dnf|yum) "$PM" upgrade -y -q wireguard-tools >/dev/null 2>&1 || warn "Could not update wireguard-tools. Continuing." ;;
  zypper) zypper -n -q update wireguard-tools >/dev/null 2>&1 || warn "Could not update wireguard-tools. Continuing." ;;
esac
# conntrack: the connection log of the monitoring feature (optional, so a failure is not fatal)
case "$PM" in
  apt) "${APT[@]}" install conntrack >/dev/null 2>&1 ;;
  dnf|yum) "$PM" install -y -q conntrack-tools >/dev/null 2>&1 ;;
  pacman) pacman -S --noconfirm --needed conntrack-tools >/dev/null 2>&1 ;;
  zypper) zypper -n -q install conntrack-tools >/dev/null 2>&1 ;;
esac
command -v conntrack &>/dev/null || warn "conntrack could not be installed: monitoring will log domains but not connections."
command -v wg &>/dev/null || die "wireguard-tools could not be installed."
command -v curl &>/dev/null || die "curl is required."
ok "wireguard-tools $(wg --version | awk '{print $2}')"

modprobe wireguard 2>/dev/null || true
if ip link add dev wgui-probe type wireguard 2>/dev/null; then
  ip link delete dev wgui-probe
  ok "Kernel supports WireGuard"
else
  die "This kernel cannot create WireGuard interfaces (needs Linux 5.6+ or the wireguard module). Update the kernel, then re-run."
fi

# ------------------------------------------------------------- forwarding
step "Enabling IP forwarding"
WAN_IF="$(ip -4 route show default 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="dev"){print $(i+1); exit}}' || true)"
{
  echo "# Managed by WireGuard UI"
  echo "net.ipv4.ip_forward = 1"
  if [[ -d /proc/sys/net/ipv6 ]]; then
    echo "net.ipv6.conf.all.forwarding = 1"
    # With forwarding on, the kernel ignores router advertisements unless accept_ra=2.
    # Keep the server's own IPv6 default route working.
    if [[ -n "$WAN_IF" ]]; then echo "net.ipv6.conf.${WAN_IF//./\/}.accept_ra = 2"; fi
  fi
} > /etc/sysctl.d/99-wireguard-ui.conf
sysctl -q -p /etc/sysctl.d/99-wireguard-ui.conf >/dev/null 2>&1 || warn "Some sysctl settings could not be applied now (they apply after reboot)."
if [[ "$(cat /proc/sys/net/ipv4/ip_forward 2>/dev/null || echo 0)" == "1" ]]; then
  ok "IP forwarding on"
else
  warn "IPv4 forwarding is still off, so clients will not reach the internet."
fi

# ---------------------------------------------------------------- Node.js
step "Installing the Node.js runtime (private copy in $INSTALL_DIR/node)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
mkdir -p "$INSTALL_DIR"
NODE_OK=0
for major in $NODE_MAJORS; do
  base="https://nodejs.org/dist/latest-v${major}.x"
  curl -fsSL --retry 3 -o "$TMP/SHASUMS256.txt" "$base/SHASUMS256.txt" 2>/dev/null || continue
  line="$(grep -E " node-v[0-9.]+-linux-${NODE_ARCH}\.tar\.gz$" "$TMP/SHASUMS256.txt" || true)"
  [[ -n "$line" ]] || continue
  sum="${line%% *}"
  file="${line##* }"
  if [[ -x "$INSTALL_DIR/node/bin/node" && "$(cat "$INSTALL_DIR/node/.tarball" 2>/dev/null || true)" == "$file" ]]; then
    ok "Node.js ${file%-linux*} already installed"
    NODE_OK=1
    break
  fi
  info "Downloading $file"
  curl -fsSL --retry 3 -o "$TMP/$file" "$base/$file"
  echo "$sum  $TMP/$file" | sha256sum -c --quiet - || die "Node.js download checksum mismatch."
  rm -rf "$INSTALL_DIR/node.new"
  mkdir -p "$INSTALL_DIR/node.new"
  tar -xzf "$TMP/$file" -C "$INSTALL_DIR/node.new" --strip-components=1
  echo "$file" > "$INSTALL_DIR/node.new/.tarball"
  rm -rf "$INSTALL_DIR/node"
  mv "$INSTALL_DIR/node.new" "$INSTALL_DIR/node"
  ok "Node.js $("$INSTALL_DIR/node/bin/node" --version)"
  NODE_OK=1
  break
done
if [[ $NODE_OK -eq 0 ]]; then
  if [[ -x "$INSTALL_DIR/node/bin/node" ]]; then
    warn "nodejs.org is unreachable. Keeping the installed Node.js $("$INSTALL_DIR/node/bin/node" --version)."
  else
    die "Could not download Node.js for linux-${NODE_ARCH} from nodejs.org."
  fi
fi

# npm lifecycle scripts use `#!/usr/bin/env node`; expose the private Node runtime.
export PATH="$INSTALL_DIR/node/bin:$PATH"

# -------------------------------------------------------------------- app
step "Installing WireGuard UI"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" 2>/dev/null && pwd || echo "")"
if [[ -n "$SCRIPT_DIR" && -f "$SCRIPT_DIR/server/index.js" && -d "$SCRIPT_DIR/public" ]]; then
  SRC="$SCRIPT_DIR"
  info "Using files from $SRC"
else
  [[ -n "$WGUI_TARBALL" ]] || die "Run this script from the project folder, or set WGUI_TARBALL to the release tarball URL."
  info "Downloading $WGUI_TARBALL"
  curl -fsSL --retry 3 -o "$TMP/app.tar.gz" "$WGUI_TARBALL"
  # Optional pin: WGUI_TARBALL_SHA256 checks the archive; otherwise HTTPS to GitHub is the trust
  if [[ -n "${WGUI_TARBALL_SHA256:-}" ]]; then
    echo "$WGUI_TARBALL_SHA256  $TMP/app.tar.gz" | sha256sum -c --quiet - || die "The downloaded archive does not match WGUI_TARBALL_SHA256."
  fi
  mkdir -p "$TMP/src"
  tar -xzf "$TMP/app.tar.gz" -C "$TMP/src" --strip-components=1
  SRC="$TMP/src"
  [[ -f "$SRC/server/index.js" ]] || die "The downloaded archive does not contain WireGuard UI."
fi
# Build current React sources before installing, so new pages and routes are served.
if [[ -d "$SRC/web" && -f "$SRC/web/package-lock.json" ]]; then
  step "Building the web UI"
  "$INSTALL_DIR/node/bin/npm" --prefix "$SRC/web" ci --no-audit --no-fund || die "Could not install web build dependencies."
  "$INSTALL_DIR/node/bin/npm" --prefix "$SRC/web" run build || die "Could not build the web UI."
fi
app_version() { grep -s -m1 '"version"' "$1/package.json" | sed -E 's/.*"([0-9][^"]*)".*/\1/' || true; }
app_commit() { grep -s -m1 '"commit"' "$1/server/build.json" | sed -nE 's/.*"commit": *"([0-9a-f]{7,40})".*/\1/p' || true; }
PREV_VERSION="$(app_version "$INSTALL_DIR/app")"
PREV_COMMIT="$(app_commit "$INSTALL_DIR/app")"
rm -rf "$INSTALL_DIR/app.new"
mkdir -p "$INSTALL_DIR/app.new"
cp -r "$SRC/server" "$SRC/public" "$SRC/package.json" "$INSTALL_DIR/app.new/"
# Keep the optional Telegram watchdog installer beside the deployed app for one-click setup from the UI.
if [[ -d "$SRC/watchdog" ]]; then cp -r "$SRC/watchdog" "$INSTALL_DIR/app.new/"; fi
if [[ -f "$SRC/LICENSE" ]]; then cp "$SRC/LICENSE" "$INSTALL_DIR/app.new/"; fi
# From a git checkout, record the commit (a git archive or GitHub tarball has it filled in already)
if [[ -z "$(app_commit "$INSTALL_DIR/app.new")" && -e "$SRC/.git" ]] && command -v git >/dev/null 2>&1; then
  BUILD_JSON="$(git -c safe.directory='*' -C "$SRC" log -1 --format='{ "commit": "%h", "date": "%cI" }' 2>/dev/null || true)"
  if [[ "$BUILD_JSON" == *'"commit"'* ]]; then printf '%s\n' "$BUILD_JSON" > "$INSTALL_DIR/app.new/server/build.json"; fi
fi
rm -rf "$INSTALL_DIR/app"
mv "$INSTALL_DIR/app.new" "$INSTALL_DIR/app"
# A copy of this installer for updates, password resets and uninstalling. Replaced with mv, so a
# copy that is running right now keeps reading its old file.
if [[ -f "$SRC/install.sh" ]]; then
  cp "$SRC/install.sh" "$INSTALL_DIR/install.sh.new" && mv -f "$INSTALL_DIR/install.sh.new" "$INSTALL_DIR/install.sh"
fi
chown -R root:root "$INSTALL_DIR"
chmod -R u=rwX,go=rX "$INSTALL_DIR"
APP_VERSION="$(app_version "$INSTALL_DIR/app")"
APP_COMMIT="$(app_commit "$INSTALL_DIR/app")"
ok "WireGuard UI v${APP_VERSION:-?}${APP_COMMIT:+ (build $APP_COMMIT)}"

# Keep the Honey dynamic watchdog source in sync with the installed app.
# Preserve the previous host copy before replacing it; existing wrappers and
# systemd/cron callers continue to use the same stable path.
DYNAMIC_SRC="$INSTALL_DIR/app/server/scripts/wg-honey-dynamic.py"
DYNAMIC_DST="/usr/local/sbin/wg-honey-dynamic.py"
if [[ -f "$DYNAMIC_SRC" ]]; then
  if [[ -f "$DYNAMIC_DST" ]] && ! cmp -s "$DYNAMIC_SRC" "$DYNAMIC_DST"; then
    cp -a "$DYNAMIC_DST" "$DYNAMIC_DST.bak-$(date +%Y%m%d-%H%M%S)"
    chmod 700 "$DYNAMIC_DST.bak-"* 2>/dev/null || true
  fi
  install -o root -g root -m 750 "$DYNAMIC_SRC" "$DYNAMIC_DST"
  if command -v python3 >/dev/null 2>&1; then
    python3 -m py_compile "$DYNAMIC_DST" || die "Managed Honey watchdog Python source failed syntax validation."
    ok "Managed Honey dynamic watchdog installed (existing wrapper path preserved)"

    # Install the same Preflight implementation used by the UI and Fix action.
    # This replaces the old independently-maintained checker that drifted and
    # rejected configs after the UI repaired them.
    PREFLIGHT_SRC="$INSTALL_DIR/app/server/scripts/wg-honey-preflight.sh"
    PREFLIGHT_DST="/usr/local/sbin/wg-honey-preflight"
    if [[ -f "$PREFLIGHT_SRC" ]]; then
      if [[ -f "$PREFLIGHT_DST" ]] && ! grep -q "wgui-managed-honey-preflight-v1" "$PREFLIGHT_DST"; then
        cp -a "$PREFLIGHT_DST" "$PREFLIGHT_DST.bak-$(date +%Y%m%d-%H%M%S)"
      fi
      install -o root -g root -m 750 "$PREFLIGHT_SRC" "$PREFLIGHT_DST"
      systemctl daemon-reload
      ok "wg-quick Honey preflight synced with managed Preflight source"
    else
      warn "Managed Honey preflight source is missing from this app build."
    fi
  else
    warn "python3 is missing; Honey dynamic watchdog and preflight cannot run."
  fi
fi

# Install a persistent watchdog timer for the managed Honey dynamic script.
# It is a no-op when no wg-honey-rN configs exist; it never touches wg0.
if [[ -x "$DYNAMIC_DST" && -x /usr/bin/python3 ]]; then
  cat > "$HONEY_WATCHDOG_UNIT" <<EOF
[Unit]
Description=Managed Honey WireGuard dynamic watchdog
After=network-online.target docker.service
Wants=network-online.target

[Service]
Type=oneshot
ExecStart=/usr/bin/python3 $DYNAMIC_DST watchdog
User=root
Group=root
EOF
  cat > "$HONEY_WATCHDOG_TIMER" <<EOF
[Unit]
Description=Run managed Honey WireGuard watchdog periodically

[Timer]
OnBootSec=90s
OnUnitActiveSec=60s
RandomizedDelaySec=10s
Persistent=true
Unit=wg-honey-dynamic-watchdog.service

[Install]
WantedBy=timers.target
EOF
  systemctl daemon-reload
  systemctl enable --now wg-honey-dynamic-watchdog.timer >/dev/null 2>&1
  ok "Managed Honey watchdog timer enabled (boot + every 60 seconds)"
fi

# --------------------------------------------------------------- settings
step "Configuring"
mkdir -p "$DATA_DIR" "$CONF_DIR" /etc/wireguard
chmod 700 "$DATA_DIR" "$CONF_DIR" /etc/wireguard

if [[ -z "$WG_HOST" && -n "$DOMAIN" ]]; then WG_HOST="$DOMAIN"; fi
if [[ $FIRST_INSTALL -eq 1 && -z "$WG_HOST" ]]; then
  for url in https://api.ipify.org https://ifconfig.me/ip https://icanhazip.com; do
    WG_HOST="$(curl -4 -fsS --max-time 6 "$url" 2>/dev/null | tr -d '[:space:]' || true)"
    [[ "$WG_HOST" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]] && break
    WG_HOST=""
  done
  if [[ -z "$WG_HOST" ]]; then
    WG_HOST="$( (ip -4 route get 1.1.1.1 2>/dev/null || true) | awk '{for(i=1;i<=NF;i++) if($i=="src"){print $(i+1); exit}}' || true)"
  fi
  if [[ -n "$WG_HOST" ]]; then ok "Public address: $WG_HOST"; else warn "Could not detect the public address. Set it in Networks after signing in."; fi
fi

if [[ ! -f "$ENV_FILE" ]]; then
  ( umask 077
    cat > "$ENV_FILE" <<EOF
# WireGuard UI service configuration (read by systemd).
# WG_* values are only used on the first start. Change them in the web UI afterwards.
# Values are double-quoted (understood by systemd) and never executed as shell code.
WGUI_PORT="${UI_PORT}"
WGUI_BIND="0.0.0.0"
WGUI_TRUST_PROXY="0"
WGUI_DOMAIN=""
WGUI_TLS_CERT=""
WGUI_TLS_KEY=""
WGUI_DATA_DIR="${DATA_DIR}"
WGUI_WG_DIR="/etc/wireguard"
WGUI_ADMIN_PASSWORD_FILE="${PW_FILE}"
WG_INTERFACE="${WG_IFACE}"
WG_HOST="${WG_HOST}"
WG_PORT="${WG_PORT}"
WG_ADDRESS="${WG_ADDRESS}"
WG_ADDRESS6="${WG_ADDRESS6}"
WG_DNS="${WG_DNS}"
WGUI_IMPORT_EXISTING="${IMPORT}"
EOF
  )
  ok "Wrote $ENV_FILE"
else
  ok "Keeping existing configuration in $ENV_FILE"
  env_set WGUI_ADMIN_PASSWORD_FILE "$PW_FILE"
  if [[ $SET_UI_PORT -eq 1 ]]; then env_set WGUI_PORT "$UI_PORT"; fi
  # An earlier run may have stopped before the first start
  if [[ $FIRST_INSTALL -eq 1 ]]; then env_set WGUI_IMPORT_EXISTING "$IMPORT"; fi
fi

# The live listen port wins over the env file (it can be changed in the UI)
LIVE_PORT="$(wg show "$WG_IFACE" listen-port 2>/dev/null || true)"
if [[ "$LIVE_PORT" =~ ^[0-9]+$ ]]; then WG_PORT="$LIVE_PORT"; fi

# How the UI is served:
#  --domain        -> Caddy terminates HTTPS with a real certificate; the UI listens on localhost
#  default         -> the UI serves HTTPS itself with a self-signed certificate
#  --insecure-http -> plain HTTP (only sensible behind your own proxy or firewall)
TLS_DIR="$CONF_DIR/tls"
SCHEME="https"
if [[ -n "$DOMAIN" ]]; then
  env_set WGUI_BIND 127.0.0.1
  env_set WGUI_TRUST_PROXY 1
  env_set WGUI_DOMAIN "$DOMAIN"
  env_set WGUI_TLS_CERT ""
  env_set WGUI_TLS_KEY ""
  SCHEME="http" # only between Caddy and the app, on localhost
elif [[ $INSECURE -eq 1 ]]; then
  env_set WGUI_TLS_CERT ""
  env_set WGUI_TLS_KEY ""
  SCHEME="http"
  warn "Serving the UI over plain HTTP (--insecure-http). Passwords cross the network unencrypted."
else
  if [[ ! -s "$TLS_DIR/cert.pem" || ! -s "$TLS_DIR/key.pem" ]]; then
    install -d -m 700 "$TLS_DIR"
    CN="$(env_get WG_HOST)"; CN="${CN:-${WG_HOST:-wireguard-ui}}"
    if [[ "$CN" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]]; then SAN="IP:$CN,IP:127.0.0.1"; else SAN="DNS:$CN,IP:127.0.0.1"; fi
    ( umask 077
      openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 3650 \
        -subj "/CN=$CN" -addext "subjectAltName=$SAN" \
        -keyout "$TLS_DIR/key.pem" -out "$TLS_DIR/cert.pem" >/dev/null 2>&1 ) \
      || die "Could not create a TLS certificate with openssl (or re-run with --domain / --insecure-http)."
    ok "Created a self-signed TLS certificate for $CN"
  fi
  env_set WGUI_TLS_CERT "$TLS_DIR/cert.pem"
  env_set WGUI_TLS_KEY "$TLS_DIR/key.pem"
fi
# A plain-HTTP UI on a public address is the risky combination: say so loudly
if [[ "$SCHEME" == "http" && -z "$DOMAIN" && "$(env_get WGUI_BIND)" == "0.0.0.0" ]]; then
  warn "The UI listens on all addresses without encryption."
fi

# A chosen admin password is passed once through a file, then removed
if [[ $FIRST_INSTALL -eq 1 && -n "$ADMIN_PASSWORD" ]]; then
  ( umask 077; printf '%s' "$ADMIN_PASSWORD" > "$PW_FILE" )
fi

# ---------------------------------------------------------------- systemd
step "Creating the systemd service"

# Restore fail-closed source-policy guards before Docker starts. This prevents
# restart-policy Honey containers from escaping through the VPS WAN on reboot.
cat > "$GUARD_UNIT" <<EOF
[Unit]
Description=Fail-closed guard for WireGuard UI Honey Docker routing
DefaultDependencies=no
After=local-fs.target
Before=docker.service

[Service]
Type=oneshot
EnvironmentFile=-$ENV_FILE
ExecStart=$INSTALL_DIR/node/bin/node --disable-warning=ExperimentalWarning $INSTALL_DIR/app/server/honey-routing-boot.js
RemainAfterExit=yes

[Install]
WantedBy=multi-user.target
EOF
install -d -m 755 "$(dirname "$DOCKER_DROPIN")"
cat > "$DOCKER_DROPIN" <<EOF
[Unit]
Requires=wgui-honey-routing-guard.service
After=wgui-honey-routing-guard.service
EOF
systemctl daemon-reload
systemctl enable wgui-honey-routing-guard.service >/dev/null 2>&1
systemctl start wgui-honey-routing-guard.service
ok "Fail-closed Honey routing guard installed (ordered before Docker)"
cat > "$UNIT_FILE" <<EOF
[Unit]
Description=WireGuard UI (VPN management)
After=network-online.target wg-quick@${WG_IFACE}.service
Wants=network-online.target

[Service]
Type=simple
EnvironmentFile=$ENV_FILE
WorkingDirectory=$INSTALL_DIR/app
ExecStart=$INSTALL_DIR/node/bin/node --disable-warning=ExperimentalWarning $INSTALL_DIR/app/server/index.js
Restart=on-failure
RestartSec=3
NoNewPrivileges=true
PrivateTmp=true
ProtectHome=true

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable wireguard-ui.service >/dev/null 2>&1
systemctl restart wireguard-ui.service
ok "wireguard-ui.service enabled and started"

# --------------------------------------------------------------- firewall
step "Opening firewall ports"
if [[ -n "$DOMAIN" ]]; then TCP_PORTS=(80 443); else TCP_PORTS=("$UI_PORT"); fi
UFW_STATUS="$(ufw status 2>/dev/null || true)"
if [[ "$UFW_STATUS" == *"Status: active"* ]]; then
  ufw allow "${WG_PORT}/udp" >/dev/null
  for p in "${TCP_PORTS[@]}"; do ufw allow "${p}/tcp" >/dev/null; done
  ok "ufw: allowed ${WG_PORT}/udp and ${TCP_PORTS[*]}/tcp"
elif command -v firewall-cmd &>/dev/null && firewall-cmd --state &>/dev/null; then
  firewall-cmd -q --permanent --add-port="${WG_PORT}/udp"
  for p in "${TCP_PORTS[@]}"; do firewall-cmd -q --permanent --add-port="${p}/tcp"; done
  firewall-cmd -q --permanent --add-masquerade
  if ! firewall-cmd -q --permanent --zone=trusted --add-interface="$WG_IFACE" 2>/dev/null; then
    warn "Could not put $WG_IFACE in firewalld's trusted zone. Check: firewall-cmd --get-zone-of-interface=$WG_IFACE"
  fi
  firewall-cmd -q --reload
  ok "firewalld: allowed ${WG_PORT}/udp, ${TCP_PORTS[*]}/tcp and masquerading"
else
  # Plain iptables with a restrictive INPUT chain (e.g. Oracle Cloud images)
  INPUT_RULES="$(iptables -S INPUT 2>/dev/null || true)"
  if grep -qE '^-P INPUT DROP|-j (REJECT|DROP)' <<<"$INPUT_RULES"; then
    for p in "${TCP_PORTS[@]}"; do
      iptables -C INPUT -p tcp --dport "$p" -j ACCEPT 2>/dev/null || iptables -I INPUT -p tcp --dport "$p" -j ACCEPT
    done
    iptables -C INPUT -p udp --dport "$WG_PORT" -j ACCEPT 2>/dev/null || iptables -I INPUT -p udp --dport "$WG_PORT" -j ACCEPT
    SAVED=0
    if command -v netfilter-persistent &>/dev/null; then
      if netfilter-persistent save >/dev/null 2>&1; then SAVED=1; fi
    elif [[ -f /etc/sysconfig/iptables ]] && command -v iptables-save &>/dev/null; then
      if iptables-save > /etc/sysconfig/iptables; then SAVED=1; fi
    fi
    if [[ $SAVED -eq 1 ]]; then
      ok "iptables: allowed ${TCP_PORTS[*]}/tcp and ${WG_PORT}/udp (saved)"
    else
      warn "Opened ${TCP_PORTS[*]}/tcp in iptables, but could not save the rule. It is lost after a reboot."
    fi
  else
    info "No active host firewall found. Nothing to change."
  fi
fi

# ------------------------------------------------------------------ HTTPS
if [[ -n "$DOMAIN" ]]; then
  step "Setting up HTTPS for $DOMAIN (Caddy)"
  if ! systemctl is-active --quiet wireguard-ui-caddy.service; then
    BUSY="$(ss -ltnH '( sport = :80 or sport = :443 )' 2>/dev/null || true)"
    [[ -z "$BUSY" ]] || die "Ports 80/443 are already in use (another web server?). Stop it, or proxy the UI yourself:
$BUSY"
  fi
  if [[ ! -x /usr/local/bin/caddy ]]; then
    latest="$(curl -fsSLI -o /dev/null -w '%{url_effective}' https://github.com/caddyserver/caddy/releases/latest || true)"
    tag="${latest##*/v}"
    [[ "$tag" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "Could not look up the latest Caddy release (got: ${latest:-nothing})."
    tarball="caddy_${tag}_linux_${CADDY_ARCH}.tar.gz"
    curl -fsSL --retry 3 -o "$TMP/$tarball" "https://github.com/caddyserver/caddy/releases/download/v${tag}/${tarball}"
    curl -fsSL --retry 3 -o "$TMP/checksums.txt" "https://github.com/caddyserver/caddy/releases/download/v${tag}/caddy_${tag}_checksums.txt"
    grep " ${tarball}\$" "$TMP/checksums.txt" > "$TMP/caddy.sum" || die "Caddy checksum entry not found."
    (cd "$TMP" && sha512sum -c --quiet caddy.sum) || die "Caddy download checksum mismatch."
    tar -xzf "$TMP/$tarball" -C "$TMP" caddy
    install -m 755 "$TMP/caddy" /usr/local/bin/caddy
    touch "$CADDY_MARKER"
    ok "Caddy $tag installed"
  fi
  id caddy &>/dev/null || useradd --system --user-group --home-dir /var/lib/caddy --create-home --shell /usr/sbin/nologin caddy
  install -d -m 755 /etc/caddy
  cat > "$TMP/Caddyfile" <<EOF
{
	admin off
}

${DOMAIN} {
	encode gzip
	header Strict-Transport-Security "max-age=31536000"
	reverse_proxy 127.0.0.1:${UI_PORT}
}
EOF
  install -m 644 "$TMP/Caddyfile" "$CADDY_FILE"
  cat > "$CADDY_UNIT" <<EOF
[Unit]
Description=HTTPS proxy for WireGuard UI (Caddy)
After=network-online.target wireguard-ui.service
Wants=network-online.target

[Service]
User=caddy
Group=caddy
ExecStart=/usr/local/bin/caddy run --config $CADDY_FILE --adapter caddyfile
Environment=XDG_DATA_HOME=/var/lib/caddy XDG_CONFIG_HOME=/var/lib/caddy
AmbientCapabilities=CAP_NET_BIND_SERVICE
Restart=on-failure
LimitNOFILE=1048576

[Install]
WantedBy=multi-user.target
EOF
  systemctl daemon-reload
  systemctl enable wireguard-ui-caddy.service >/dev/null 2>&1
  systemctl restart wireguard-ui-caddy.service
  sleep 3
  systemctl is-active --quiet wireguard-ui-caddy.service \
    || die "Caddy did not start. See: journalctl -u wireguard-ui-caddy -n 50"
  ok "HTTPS proxy running (the certificate is issued on the first visit)"
  # Plain-HTTP access to the UI port is no longer needed
  if [[ "$UFW_STATUS" == *"Status: active"* ]]; then ufw delete allow "${UI_PORT}/tcp" >/dev/null 2>&1 || true; fi
fi

# ----------------------------------------------------------------- verify
step "Starting up"
for _ in $(seq 1 30); do
  if curl -fsSk -o /dev/null "${SCHEME}://127.0.0.1:${UI_PORT}/api/auth/me" 2>/dev/null; then break; fi
  sleep 1
done
curl -fsSk -o /dev/null "${SCHEME}://127.0.0.1:${UI_PORT}/api/auth/me" 2>/dev/null \
  || die "The web UI did not start. See: journalctl -u wireguard-ui -n 50"
ok "Web UI is responding"
rm -f "$PW_FILE"

for _ in $(seq 1 10); do ip link show "$WG_IFACE" &>/dev/null && break; sleep 1; done
if ip link show "$WG_IFACE" &>/dev/null; then
  ok "WireGuard interface $WG_IFACE is up"
else
  warn "WireGuard interface $WG_IFACE is not up yet. Check: journalctl -u wireguard-ui -n 50"
fi

# The generated password stays in this file until it is changed in the UI,
# so it is shown again if an earlier run stopped half-way.
GEN_PW="$(grep -s '^password:' "$DATA_DIR/initial-admin-password.txt" | cut -d' ' -f2- || true)"
SHOW_PW=""
if [[ -n "$GEN_PW" ]]; then SHOW_PW="$GEN_PW"
elif [[ $FIRST_INSTALL -eq 1 && -n "$ADMIN_PASSWORD" ]]; then SHOW_PW="$ADMIN_PASSWORD"
fi

if [[ -n "$DOMAIN" ]]; then URL="https://${DOMAIN}"
else
  HOST_SHOWN="${WG_HOST:-$(env_get WG_HOST)}"
  URL="${SCHEME}://${HOST_SHOWN:-<server-ip>}:${UI_PORT}"
fi

printf '\n  %s✓ WireGuard UI is ready%s\n\n' "$GREEN$BOLD" "$RESET"
printf '    %sOpen:%s      %s\n' "$BOLD" "$RESET" "$URL"
if [[ -n "$SHOW_PW" ]]; then
  printf '    %sUsername:%s  admin\n' "$BOLD" "$RESET"
  printf '    %sPassword:%s  %s   %s(change it in Settings)%s\n' "$BOLD" "$RESET" "$SHOW_PW" "$DIM" "$RESET"
elif [[ $FIRST_INSTALL -eq 0 ]]; then
  NOW_SHOWN="v${APP_VERSION:-?}${APP_COMMIT:+ ($APP_COMMIT)}"
  PREV_SHOWN="${PREV_VERSION:+v$PREV_VERSION}${PREV_COMMIT:+ ($PREV_COMMIT)}"
  if [[ -n "$PREV_SHOWN" && "$PREV_SHOWN" != "$NOW_SHOWN" ]]; then
    printf '    %sUpdated from %s to %s. Your clients, settings and history were kept.%s\n' "$DIM" "$PREV_SHOWN" "$NOW_SHOWN" "$RESET"
  else
    printf '    %sReinstalled %s. Your clients, settings and history were kept.%s\n' "$DIM" "$NOW_SHOWN" "$RESET"
  fi
fi
if [[ -n "$DOMAIN" ]]; then OPEN_TCP="80,443/tcp"; else OPEN_TCP="${UI_PORT}/tcp"; fi
printf '\n    %sCloud firewall:%s allow %s%s/udp%s and %s%s%s in your provider'"'"'s security group.\n' \
  "$YELLOW" "$RESET" "$BOLD" "$WG_PORT" "$RESET" "$BOLD" "$OPEN_TCP" "$RESET"
if [[ -z "$DOMAIN" && "$SCHEME" == "https" ]]; then
  printf '    %sThe browser warns about the self-signed certificate once; that is expected.%s\n' "$DIM" "$RESET"
  printf '    %sFor a trusted certificate, re-run with --domain vpn.example.com.%s\n' "$DIM" "$RESET"
elif [[ -z "$DOMAIN" ]]; then
  printf '    %sTip: re-run without --insecure-http (or with --domain) for HTTPS.%s\n' "$DIM" "$RESET"
fi
if [[ -f /var/run/reboot-required ]]; then
  printf '    %sRestart pending:%s earlier updates (often a new kernel, which carries WireGuard) finish after a reboot.\n' "$YELLOW" "$RESET"
  printf '    %sRun "sudo reboot" at a quiet time. Devices reconnect on their own.%s\n' "$DIM" "$RESET"
fi
printf '    %sLogs: journalctl -u wireguard-ui -f   ·   Update: sudo bash %s/install.sh%s\n\n' "$DIM" "$INSTALL_DIR" "$RESET"
; then
  echo "Honey preflight: expected a valid wg-honey-rN interface" >&2
  exit 2
fi
exec /usr/bin/python3 /usr/local/sbin/wg-honey-dynamic.py preflight "$iface"
PREFLIGHT_EOF
    chown root:root "$PREFLIGHT_DST"
    chmod 750 "$PREFLIGHT_DST"
    systemctl daemon-reload
    ok "wg-quick Honey preflight synced to managed Preflight source"
  else
    warn "python3 is missing; Honey dynamic watchdog and preflight cannot run."
  fi
fi

# Install a persistent watchdog timer for the managed Honey dynamic script.
# It is a no-op when no wg-honey-rN configs exist; it never touches wg0.
if [[ -x "$DYNAMIC_DST" && -x /usr/bin/python3 ]]; then
  cat > "$HONEY_WATCHDOG_UNIT" <<EOF
[Unit]
Description=Managed Honey WireGuard dynamic watchdog
After=network-online.target docker.service
Wants=network-online.target

[Service]
Type=oneshot
ExecStart=/usr/bin/python3 $DYNAMIC_DST watchdog
User=root
Group=root
EOF
  cat > "$HONEY_WATCHDOG_TIMER" <<EOF
[Unit]
Description=Run managed Honey WireGuard watchdog periodically

[Timer]
OnBootSec=90s
OnUnitActiveSec=60s
RandomizedDelaySec=10s
Persistent=true
Unit=wg-honey-dynamic-watchdog.service

[Install]
WantedBy=timers.target
EOF
  systemctl daemon-reload
  systemctl enable --now wg-honey-dynamic-watchdog.timer >/dev/null 2>&1
  ok "Managed Honey watchdog timer enabled (boot + every 60 seconds)"
fi

# --------------------------------------------------------------- settings
step "Configuring"
mkdir -p "$DATA_DIR" "$CONF_DIR" /etc/wireguard
chmod 700 "$DATA_DIR" "$CONF_DIR" /etc/wireguard

if [[ -z "$WG_HOST" && -n "$DOMAIN" ]]; then WG_HOST="$DOMAIN"; fi
if [[ $FIRST_INSTALL -eq 1 && -z "$WG_HOST" ]]; then
  for url in https://api.ipify.org https://ifconfig.me/ip https://icanhazip.com; do
    WG_HOST="$(curl -4 -fsS --max-time 6 "$url" 2>/dev/null | tr -d '[:space:]' || true)"
    [[ "$WG_HOST" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]] && break
    WG_HOST=""
  done
  if [[ -z "$WG_HOST" ]]; then
    WG_HOST="$( (ip -4 route get 1.1.1.1 2>/dev/null || true) | awk '{for(i=1;i<=NF;i++) if($i=="src"){print $(i+1); exit}}' || true)"
  fi
  if [[ -n "$WG_HOST" ]]; then ok "Public address: $WG_HOST"; else warn "Could not detect the public address. Set it in Networks after signing in."; fi
fi

if [[ ! -f "$ENV_FILE" ]]; then
  ( umask 077
    cat > "$ENV_FILE" <<EOF
# WireGuard UI service configuration (read by systemd).
# WG_* values are only used on the first start. Change them in the web UI afterwards.
# Values are double-quoted (understood by systemd) and never executed as shell code.
WGUI_PORT="${UI_PORT}"
WGUI_BIND="0.0.0.0"
WGUI_TRUST_PROXY="0"
WGUI_DOMAIN=""
WGUI_TLS_CERT=""
WGUI_TLS_KEY=""
WGUI_DATA_DIR="${DATA_DIR}"
WGUI_WG_DIR="/etc/wireguard"
WGUI_ADMIN_PASSWORD_FILE="${PW_FILE}"
WG_INTERFACE="${WG_IFACE}"
WG_HOST="${WG_HOST}"
WG_PORT="${WG_PORT}"
WG_ADDRESS="${WG_ADDRESS}"
WG_ADDRESS6="${WG_ADDRESS6}"
WG_DNS="${WG_DNS}"
WGUI_IMPORT_EXISTING="${IMPORT}"
EOF
  )
  ok "Wrote $ENV_FILE"
else
  ok "Keeping existing configuration in $ENV_FILE"
  env_set WGUI_ADMIN_PASSWORD_FILE "$PW_FILE"
  if [[ $SET_UI_PORT -eq 1 ]]; then env_set WGUI_PORT "$UI_PORT"; fi
  # An earlier run may have stopped before the first start
  if [[ $FIRST_INSTALL -eq 1 ]]; then env_set WGUI_IMPORT_EXISTING "$IMPORT"; fi
fi

# The live listen port wins over the env file (it can be changed in the UI)
LIVE_PORT="$(wg show "$WG_IFACE" listen-port 2>/dev/null || true)"
if [[ "$LIVE_PORT" =~ ^[0-9]+$ ]]; then WG_PORT="$LIVE_PORT"; fi

# How the UI is served:
#  --domain        -> Caddy terminates HTTPS with a real certificate; the UI listens on localhost
#  default         -> the UI serves HTTPS itself with a self-signed certificate
#  --insecure-http -> plain HTTP (only sensible behind your own proxy or firewall)
TLS_DIR="$CONF_DIR/tls"
SCHEME="https"
if [[ -n "$DOMAIN" ]]; then
  env_set WGUI_BIND 127.0.0.1
  env_set WGUI_TRUST_PROXY 1
  env_set WGUI_DOMAIN "$DOMAIN"
  env_set WGUI_TLS_CERT ""
  env_set WGUI_TLS_KEY ""
  SCHEME="http" # only between Caddy and the app, on localhost
elif [[ $INSECURE -eq 1 ]]; then
  env_set WGUI_TLS_CERT ""
  env_set WGUI_TLS_KEY ""
  SCHEME="http"
  warn "Serving the UI over plain HTTP (--insecure-http). Passwords cross the network unencrypted."
else
  if [[ ! -s "$TLS_DIR/cert.pem" || ! -s "$TLS_DIR/key.pem" ]]; then
    install -d -m 700 "$TLS_DIR"
    CN="$(env_get WG_HOST)"; CN="${CN:-${WG_HOST:-wireguard-ui}}"
    if [[ "$CN" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]]; then SAN="IP:$CN,IP:127.0.0.1"; else SAN="DNS:$CN,IP:127.0.0.1"; fi
    ( umask 077
      openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 3650 \
        -subj "/CN=$CN" -addext "subjectAltName=$SAN" \
        -keyout "$TLS_DIR/key.pem" -out "$TLS_DIR/cert.pem" >/dev/null 2>&1 ) \
      || die "Could not create a TLS certificate with openssl (or re-run with --domain / --insecure-http)."
    ok "Created a self-signed TLS certificate for $CN"
  fi
  env_set WGUI_TLS_CERT "$TLS_DIR/cert.pem"
  env_set WGUI_TLS_KEY "$TLS_DIR/key.pem"
fi
# A plain-HTTP UI on a public address is the risky combination: say so loudly
if [[ "$SCHEME" == "http" && -z "$DOMAIN" && "$(env_get WGUI_BIND)" == "0.0.0.0" ]]; then
  warn "The UI listens on all addresses without encryption."
fi

# A chosen admin password is passed once through a file, then removed
if [[ $FIRST_INSTALL -eq 1 && -n "$ADMIN_PASSWORD" ]]; then
  ( umask 077; printf '%s' "$ADMIN_PASSWORD" > "$PW_FILE" )
fi

# ---------------------------------------------------------------- systemd
step "Creating the systemd service"

# Restore fail-closed source-policy guards before Docker starts. This prevents
# restart-policy Honey containers from escaping through the VPS WAN on reboot.
cat > "$GUARD_UNIT" <<EOF
[Unit]
Description=Fail-closed guard for WireGuard UI Honey Docker routing
DefaultDependencies=no
After=local-fs.target
Before=docker.service

[Service]
Type=oneshot
EnvironmentFile=-$ENV_FILE
ExecStart=$INSTALL_DIR/node/bin/node --disable-warning=ExperimentalWarning $INSTALL_DIR/app/server/honey-routing-boot.js
RemainAfterExit=yes

[Install]
WantedBy=multi-user.target
EOF
install -d -m 755 "$(dirname "$DOCKER_DROPIN")"
cat > "$DOCKER_DROPIN" <<EOF
[Unit]
Requires=wgui-honey-routing-guard.service
After=wgui-honey-routing-guard.service
EOF
systemctl daemon-reload
systemctl enable wgui-honey-routing-guard.service >/dev/null 2>&1
systemctl start wgui-honey-routing-guard.service
ok "Fail-closed Honey routing guard installed (ordered before Docker)"
cat > "$UNIT_FILE" <<EOF
[Unit]
Description=WireGuard UI (VPN management)
After=network-online.target wg-quick@${WG_IFACE}.service
Wants=network-online.target

[Service]
Type=simple
EnvironmentFile=$ENV_FILE
WorkingDirectory=$INSTALL_DIR/app
ExecStart=$INSTALL_DIR/node/bin/node --disable-warning=ExperimentalWarning $INSTALL_DIR/app/server/index.js
Restart=on-failure
RestartSec=3
NoNewPrivileges=true
PrivateTmp=true
ProtectHome=true

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable wireguard-ui.service >/dev/null 2>&1
systemctl restart wireguard-ui.service
ok "wireguard-ui.service enabled and started"

# --------------------------------------------------------------- firewall
step "Opening firewall ports"
if [[ -n "$DOMAIN" ]]; then TCP_PORTS=(80 443); else TCP_PORTS=("$UI_PORT"); fi
UFW_STATUS="$(ufw status 2>/dev/null || true)"
if [[ "$UFW_STATUS" == *"Status: active"* ]]; then
  ufw allow "${WG_PORT}/udp" >/dev/null
  for p in "${TCP_PORTS[@]}"; do ufw allow "${p}/tcp" >/dev/null; done
  ok "ufw: allowed ${WG_PORT}/udp and ${TCP_PORTS[*]}/tcp"
elif command -v firewall-cmd &>/dev/null && firewall-cmd --state &>/dev/null; then
  firewall-cmd -q --permanent --add-port="${WG_PORT}/udp"
  for p in "${TCP_PORTS[@]}"; do firewall-cmd -q --permanent --add-port="${p}/tcp"; done
  firewall-cmd -q --permanent --add-masquerade
  if ! firewall-cmd -q --permanent --zone=trusted --add-interface="$WG_IFACE" 2>/dev/null; then
    warn "Could not put $WG_IFACE in firewalld's trusted zone. Check: firewall-cmd --get-zone-of-interface=$WG_IFACE"
  fi
  firewall-cmd -q --reload
  ok "firewalld: allowed ${WG_PORT}/udp, ${TCP_PORTS[*]}/tcp and masquerading"
else
  # Plain iptables with a restrictive INPUT chain (e.g. Oracle Cloud images)
  INPUT_RULES="$(iptables -S INPUT 2>/dev/null || true)"
  if grep -qE '^-P INPUT DROP|-j (REJECT|DROP)' <<<"$INPUT_RULES"; then
    for p in "${TCP_PORTS[@]}"; do
      iptables -C INPUT -p tcp --dport "$p" -j ACCEPT 2>/dev/null || iptables -I INPUT -p tcp --dport "$p" -j ACCEPT
    done
    iptables -C INPUT -p udp --dport "$WG_PORT" -j ACCEPT 2>/dev/null || iptables -I INPUT -p udp --dport "$WG_PORT" -j ACCEPT
    SAVED=0
    if command -v netfilter-persistent &>/dev/null; then
      if netfilter-persistent save >/dev/null 2>&1; then SAVED=1; fi
    elif [[ -f /etc/sysconfig/iptables ]] && command -v iptables-save &>/dev/null; then
      if iptables-save > /etc/sysconfig/iptables; then SAVED=1; fi
    fi
    if [[ $SAVED -eq 1 ]]; then
      ok "iptables: allowed ${TCP_PORTS[*]}/tcp and ${WG_PORT}/udp (saved)"
    else
      warn "Opened ${TCP_PORTS[*]}/tcp in iptables, but could not save the rule. It is lost after a reboot."
    fi
  else
    info "No active host firewall found. Nothing to change."
  fi
fi

# ------------------------------------------------------------------ HTTPS
if [[ -n "$DOMAIN" ]]; then
  step "Setting up HTTPS for $DOMAIN (Caddy)"
  if ! systemctl is-active --quiet wireguard-ui-caddy.service; then
    BUSY="$(ss -ltnH '( sport = :80 or sport = :443 )' 2>/dev/null || true)"
    [[ -z "$BUSY" ]] || die "Ports 80/443 are already in use (another web server?). Stop it, or proxy the UI yourself:
$BUSY"
  fi
  if [[ ! -x /usr/local/bin/caddy ]]; then
    latest="$(curl -fsSLI -o /dev/null -w '%{url_effective}' https://github.com/caddyserver/caddy/releases/latest || true)"
    tag="${latest##*/v}"
    [[ "$tag" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "Could not look up the latest Caddy release (got: ${latest:-nothing})."
    tarball="caddy_${tag}_linux_${CADDY_ARCH}.tar.gz"
    curl -fsSL --retry 3 -o "$TMP/$tarball" "https://github.com/caddyserver/caddy/releases/download/v${tag}/${tarball}"
    curl -fsSL --retry 3 -o "$TMP/checksums.txt" "https://github.com/caddyserver/caddy/releases/download/v${tag}/caddy_${tag}_checksums.txt"
    grep " ${tarball}\$" "$TMP/checksums.txt" > "$TMP/caddy.sum" || die "Caddy checksum entry not found."
    (cd "$TMP" && sha512sum -c --quiet caddy.sum) || die "Caddy download checksum mismatch."
    tar -xzf "$TMP/$tarball" -C "$TMP" caddy
    install -m 755 "$TMP/caddy" /usr/local/bin/caddy
    touch "$CADDY_MARKER"
    ok "Caddy $tag installed"
  fi
  id caddy &>/dev/null || useradd --system --user-group --home-dir /var/lib/caddy --create-home --shell /usr/sbin/nologin caddy
  install -d -m 755 /etc/caddy
  cat > "$TMP/Caddyfile" <<EOF
{
	admin off
}

${DOMAIN} {
	encode gzip
	header Strict-Transport-Security "max-age=31536000"
	reverse_proxy 127.0.0.1:${UI_PORT}
}
EOF
  install -m 644 "$TMP/Caddyfile" "$CADDY_FILE"
  cat > "$CADDY_UNIT" <<EOF
[Unit]
Description=HTTPS proxy for WireGuard UI (Caddy)
After=network-online.target wireguard-ui.service
Wants=network-online.target

[Service]
User=caddy
Group=caddy
ExecStart=/usr/local/bin/caddy run --config $CADDY_FILE --adapter caddyfile
Environment=XDG_DATA_HOME=/var/lib/caddy XDG_CONFIG_HOME=/var/lib/caddy
AmbientCapabilities=CAP_NET_BIND_SERVICE
Restart=on-failure
LimitNOFILE=1048576

[Install]
WantedBy=multi-user.target
EOF
  systemctl daemon-reload
  systemctl enable wireguard-ui-caddy.service >/dev/null 2>&1
  systemctl restart wireguard-ui-caddy.service
  sleep 3
  systemctl is-active --quiet wireguard-ui-caddy.service \
    || die "Caddy did not start. See: journalctl -u wireguard-ui-caddy -n 50"
  ok "HTTPS proxy running (the certificate is issued on the first visit)"
  # Plain-HTTP access to the UI port is no longer needed
  if [[ "$UFW_STATUS" == *"Status: active"* ]]; then ufw delete allow "${UI_PORT}/tcp" >/dev/null 2>&1 || true; fi
fi

# ----------------------------------------------------------------- verify
step "Starting up"
for _ in $(seq 1 30); do
  if curl -fsSk -o /dev/null "${SCHEME}://127.0.0.1:${UI_PORT}/api/auth/me" 2>/dev/null; then break; fi
  sleep 1
done
curl -fsSk -o /dev/null "${SCHEME}://127.0.0.1:${UI_PORT}/api/auth/me" 2>/dev/null \
  || die "The web UI did not start. See: journalctl -u wireguard-ui -n 50"
ok "Web UI is responding"
rm -f "$PW_FILE"

for _ in $(seq 1 10); do ip link show "$WG_IFACE" &>/dev/null && break; sleep 1; done
if ip link show "$WG_IFACE" &>/dev/null; then
  ok "WireGuard interface $WG_IFACE is up"
else
  warn "WireGuard interface $WG_IFACE is not up yet. Check: journalctl -u wireguard-ui -n 50"
fi

# The generated password stays in this file until it is changed in the UI,
# so it is shown again if an earlier run stopped half-way.
GEN_PW="$(grep -s '^password:' "$DATA_DIR/initial-admin-password.txt" | cut -d' ' -f2- || true)"
SHOW_PW=""
if [[ -n "$GEN_PW" ]]; then SHOW_PW="$GEN_PW"
elif [[ $FIRST_INSTALL -eq 1 && -n "$ADMIN_PASSWORD" ]]; then SHOW_PW="$ADMIN_PASSWORD"
fi

if [[ -n "$DOMAIN" ]]; then URL="https://${DOMAIN}"
else
  HOST_SHOWN="${WG_HOST:-$(env_get WG_HOST)}"
  URL="${SCHEME}://${HOST_SHOWN:-<server-ip>}:${UI_PORT}"
fi

printf '\n  %s✓ WireGuard UI is ready%s\n\n' "$GREEN$BOLD" "$RESET"
printf '    %sOpen:%s      %s\n' "$BOLD" "$RESET" "$URL"
if [[ -n "$SHOW_PW" ]]; then
  printf '    %sUsername:%s  admin\n' "$BOLD" "$RESET"
  printf '    %sPassword:%s  %s   %s(change it in Settings)%s\n' "$BOLD" "$RESET" "$SHOW_PW" "$DIM" "$RESET"
elif [[ $FIRST_INSTALL -eq 0 ]]; then
  NOW_SHOWN="v${APP_VERSION:-?}${APP_COMMIT:+ ($APP_COMMIT)}"
  PREV_SHOWN="${PREV_VERSION:+v$PREV_VERSION}${PREV_COMMIT:+ ($PREV_COMMIT)}"
  if [[ -n "$PREV_SHOWN" && "$PREV_SHOWN" != "$NOW_SHOWN" ]]; then
    printf '    %sUpdated from %s to %s. Your clients, settings and history were kept.%s\n' "$DIM" "$PREV_SHOWN" "$NOW_SHOWN" "$RESET"
  else
    printf '    %sReinstalled %s. Your clients, settings and history were kept.%s\n' "$DIM" "$NOW_SHOWN" "$RESET"
  fi
fi
if [[ -n "$DOMAIN" ]]; then OPEN_TCP="80,443/tcp"; else OPEN_TCP="${UI_PORT}/tcp"; fi
printf '\n    %sCloud firewall:%s allow %s%s/udp%s and %s%s%s in your provider'"'"'s security group.\n' \
  "$YELLOW" "$RESET" "$BOLD" "$WG_PORT" "$RESET" "$BOLD" "$OPEN_TCP" "$RESET"
if [[ -z "$DOMAIN" && "$SCHEME" == "https" ]]; then
  printf '    %sThe browser warns about the self-signed certificate once; that is expected.%s\n' "$DIM" "$RESET"
  printf '    %sFor a trusted certificate, re-run with --domain vpn.example.com.%s\n' "$DIM" "$RESET"
elif [[ -z "$DOMAIN" ]]; then
  printf '    %sTip: re-run without --insecure-http (or with --domain) for HTTPS.%s\n' "$DIM" "$RESET"
fi
if [[ -f /var/run/reboot-required ]]; then
  printf '    %sRestart pending:%s earlier updates (often a new kernel, which carries WireGuard) finish after a reboot.\n' "$YELLOW" "$RESET"
  printf '    %sRun "sudo reboot" at a quiet time. Devices reconnect on their own.%s\n' "$DIM" "$RESET"
fi
printf '    %sLogs: journalctl -u wireguard-ui -f   ·   Update: sudo bash %s/install.sh%s\n\n' "$DIM" "$INSTALL_DIR" "$RESET"
