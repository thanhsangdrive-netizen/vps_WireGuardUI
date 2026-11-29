'use strict';

// One-line setup for computers: the admin copies a command, the user pastes it into
// a terminal, and the official WireGuard client is installed, configured and connected.
//
// The command carries a one-time link. It POSTs (chat apps that preview links only GET,
// so they cannot use it up) and, on a self-signed panel, pins the panel's certificate.

const crypto = require('node:crypto');
const fs = require('node:fs');

/** Fingerprints of the panel's own certificate, for pinning in the commands. */
function certPins(certFile) {
  if (!certFile) return null;
  try {
    const cert = new crypto.X509Certificate(fs.readFileSync(certFile));
    const spki = cert.publicKey.export({ type: 'spki', format: 'der' });
    return {
      spkiSha256: crypto.createHash('sha256').update(spki).digest('base64'), // curl --pinnedpubkey
      certSha256: crypto.createHash('sha256').update(cert.raw).digest('hex').toUpperCase(), // PowerShell
    };
  } catch {
    return null;
  }
}

/** Tunnel/interface name: letters, digits and _=+.- only, at most 15 characters. */
function tunnelName(clientName, id) {
  const slug = String(clientName).toLowerCase().replace(/[^a-z0-9_=+.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 15).replace(/-+$/, '');
  return slug || `wg-client-${id}`.slice(0, 15);
}

const psQuote = (s) => `'${String(s).replace(/'/g, "''")}'`;

/**
 * Commands that turn the VPN off (and keep it off after a restart) and back on, for a tunnel
 * set up by the scripts below. Shown next to the setup command and printed by the scripts.
 * macOS: only for a setup done with Homebrew (wg-quick); the WireGuard app has its own switch.
 */
function toggleCommands(name) {
  const win = '& "$env:ProgramFiles\\WireGuard\\wireguard.exe"';
  const mac = 'sudo env PATH="$(brew --prefix)/bin:$PATH" wg-quick';
  const job = `system/com.wireguard-ui.${name}`;
  return {
    windows: {
      off: `${win} /uninstalltunnelservice ${name}`,
      on: `${win} /installtunnelservice "$env:ProgramData\\WireGuard UI\\${name}.conf"`,
    },
    linux: { off: `sudo systemctl disable --now wg-quick@${name}`, on: `sudo systemctl enable --now wg-quick@${name}` },
    macos: { off: `sudo launchctl disable ${job}; ${mac} down ${name}`, on: `sudo launchctl enable ${job}; ${mac} up ${name}` },
  };
}

// ------------------------------------------------------------------ commands
function linuxCommand(url, pins) {
  const tls = pins ? ` -k --pinnedpubkey 'sha256//${pins.spkiSha256}'` : '';
  return `curl -fsSL -X POST${tls} '${url}' | sudo bash`;
}

/** The PowerShell that the encoded Windows command runs (shown on request, so it can be read). */
function windowsBootstrap(url, pins) {
  const lines = [
    "$ErrorActionPreference = 'Stop'",
    '$me = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()',
    'if (-not $me.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {',
    "  Write-Host 'Open PowerShell as Administrator (right-click > Run as administrator) and paste the command again.' -ForegroundColor Yellow; return",
    '}',
    // curl.exe ships with Windows 10 1803+ and can pin the certificate; a PowerShell
    // certificate callback cannot (it runs on a thread without a runspace in 5.1)
    "$curl = Join-Path $env:SystemRoot 'System32\\curl.exe'",
    "if (-not (Test-Path $curl)) { Write-Host 'This needs Windows 10 (version 1803) or newer.' -ForegroundColor Red; return }",
    '[Console]::OutputEncoding = [Text.Encoding]::UTF8',
    `$setup = & $curl -fsSL -X POST${pins ? ` -k --pinnedpubkey 'sha256//${pins.spkiSha256}'` : ''} ${psQuote(url)} | Out-String`,
    "if ($LASTEXITCODE -ne 0) { Write-Host 'Could not reach the VPN panel (see the error above).' -ForegroundColor Red; return }",
    'Invoke-Expression $setup',
  ];
  return lines.join('\n');
}

function windowsCommand(bootstrap) {
  const encoded = Buffer.from(bootstrap, 'utf16le').toString('base64');
  return `powershell -NoProfile -ExecutionPolicy Bypass -EncodedCommand ${encoded}`;
}

// ------------------------------------------------------------------ scripts
function linuxScript({ name, config, panel }) {
  const eof = `WGUI_${crypto.randomBytes(6).toString('hex')}`;
  const sw = toggleCommands(name).linux;
  return `#!/usr/bin/env bash
# WireGuard setup from ${panel}
# Everything runs inside main(), so bash has read the whole script before any command
# (apt, sudo…) can read from the pipe it came in on.
main() {
set -euo pipefail
NAME=${name}
say() { printf '\\033[1m==>\\033[0m %s\\n' "$*"; }
fail() { printf '\\033[31mError:\\033[0m %s\\n' "$*" >&2; exit 1; }
[ "$(id -u)" -eq 0 ] || fail "Run this with sudo."

if ! command -v wg-quick >/dev/null 2>&1; then
  say "Installing WireGuard"
  if command -v apt-get >/dev/null 2>&1; then DEBIAN_FRONTEND=noninteractive apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq wireguard-tools >/dev/null
  elif command -v dnf >/dev/null 2>&1; then dnf install -y -q wireguard-tools >/dev/null
  elif command -v yum >/dev/null 2>&1; then yum install -y -q wireguard-tools >/dev/null
  elif command -v pacman >/dev/null 2>&1; then pacman -Sy --needed --noconfirm wireguard-tools >/dev/null
  elif command -v zypper >/dev/null 2>&1; then zypper -n -q install wireguard-tools >/dev/null
  elif command -v apk >/dev/null 2>&1; then apk add -q wireguard-tools
  else fail "Install wireguard-tools with your package manager, then run the command again."
  fi
fi

# wg-quick needs a resolvconf command to set the VPN's DNS servers
if ! command -v resolvconf >/dev/null 2>&1; then
  if command -v resolvectl >/dev/null 2>&1; then
    ln -sf "$(command -v resolvectl)" /usr/local/sbin/resolvconf
  elif command -v apt-get >/dev/null 2>&1; then DEBIAN_FRONTEND=noninteractive apt-get install -y -qq openresolv >/dev/null || true
  elif command -v dnf >/dev/null 2>&1; then dnf install -y -q openresolv >/dev/null 2>&1 || true
  elif command -v pacman >/dev/null 2>&1; then pacman -S --needed --noconfirm openresolv >/dev/null || true
  fi
fi

say "Saving the VPN profile as /etc/wireguard/$NAME.conf"
install -d -m 700 /etc/wireguard
if ip link show "$NAME" >/dev/null 2>&1; then wg-quick down "$NAME" >/dev/null 2>&1 || true; fi
umask 077
cat > "/etc/wireguard/$NAME.conf" <<'${eof}'
${config.trimEnd()}
${eof}

say "Connecting"
if command -v systemctl >/dev/null 2>&1 && [ -d /run/systemd/system ]; then
  systemctl enable "wg-quick@$NAME" >/dev/null 2>&1 || true
  systemctl restart "wg-quick@$NAME"
  BOOT=' The VPN starts again by itself after a reboot.'
  OFF='${sw.off}'
  ON='${sw.on}'
else
  wg-quick up "$NAME"
  BOOT=''
  OFF="sudo wg-quick down $NAME"
  ON="sudo wg-quick up $NAME"
fi
toggles() { printf '  Turn off:       %s\\n  Turn on again:  %s\\n\\n' "$OFF" "$ON"; }

for _ in $(seq 1 15); do
  hs=$(wg show "$NAME" latest-handshakes 2>/dev/null | awk '{print $2}' | head -n1)
  if [ -n "\${hs:-}" ] && [ "$hs" != "0" ]; then
    printf '\\n\\033[32m\\033[1m✓ Connected.\\033[0m%s\\n' "$BOOT"
    toggles
    exit 0
  fi
  sleep 1
done
printf '\\n\\033[33mThe tunnel is up but the server has not answered yet.\\033[0m Check that UDP traffic to the server is allowed, then: sudo wg show %s\\n' "$NAME"
toggles
}
main "$@"
`;
}

function windowsScript({ name, config, panel }) {
  const sw = toggleCommands(name).windows;
  return `# WireGuard setup from ${panel}
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$name = ${psQuote(name)}
$wgDir = Join-Path $env:ProgramFiles 'WireGuard'
$wgExe = Join-Path $wgDir 'wireguard.exe'

if (-not (Test-Path $wgExe)) {
  Write-Host '==> Installing WireGuard (official signed installer)'
  $arch = $env:PROCESSOR_ARCHITEW6432; if (-not $arch) { $arch = $env:PROCESSOR_ARCHITECTURE }
  $arch = @{ AMD64 = 'amd64'; ARM64 = 'arm64'; x86 = 'x86' }[$arch]
  if (-not $arch) { throw "Unsupported processor: $env:PROCESSOR_ARCHITECTURE" }
  $base = 'https://download.wireguard.com/windows-client/'
  # curl.exe, not Invoke-WebRequest: PowerShell 5.1 returns this list as bytes (it is served
  # as application/pgp-signature), and its downloads are slow.
  $curl = Join-Path $env:SystemRoot 'System32\\curl.exe'
  $list = (& $curl -fsSL --retry 3 ($base + 'latest.sig')) -join "\`n"
  if ($LASTEXITCODE -ne 0) { throw 'Could not download the WireGuard release list.' }
  $m = [regex]::Match($list, "(?m)^([0-9a-f]{64})\\s+(wireguard-$arch-[0-9.]+\\.msi)\\s*$")
  if (-not $m.Success) { throw 'Could not find the latest WireGuard installer.' }
  $msi = Join-Path $env:TEMP $m.Groups[2].Value
  & $curl -fsSL --retry 3 -o $msi ($base + $m.Groups[2].Value)
  if ($LASTEXITCODE -ne 0) { throw 'Could not download the WireGuard installer.' }
  # The hashes in latest.sig are BLAKE2b, which Windows cannot compute, so trust the code
  # signature instead: Windows checks the whole file against it and the chain to a trusted root.
  $sig = Get-AuthenticodeSignature $msi
  if ($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Subject -notmatch '^CN=WireGuard LLC,') {
    Remove-Item $msi -Force -ErrorAction SilentlyContinue
    throw 'The WireGuard installer is not signed by WireGuard LLC.'
  }
  $p = Start-Process msiexec.exe -ArgumentList '/i', ('"' + $msi + '"'), '/qn', 'DO_NOT_LAUNCH=1' -Wait -PassThru
  if ($p.ExitCode -ne 0) { throw "The WireGuard installer failed (exit code $($p.ExitCode))." }
  Remove-Item $msi -Force -ErrorAction SilentlyContinue
}

Write-Host "==> Saving the VPN profile '$name'"
$dir = Join-Path $env:ProgramData 'WireGuard UI'
New-Item -ItemType Directory -Force -Path $dir | Out-Null
# Only SYSTEM and Administrators may read the private key
icacls $dir /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' | Out-Null
$conf = Join-Path $dir "$name.conf"
$text = @'
${config.trimEnd()}
'@
[IO.File]::WriteAllText($conf, ($text -replace "\`r?\`n", "\`r\`n"), (New-Object Text.UTF8Encoding $false))

$svc = "WireGuardTunnel\`$$name"
if (Get-Service -Name $svc -ErrorAction SilentlyContinue) {
  & $wgExe /uninstalltunnelservice $name | Out-Null
  for ($i = 0; $i -lt 20 -and (Get-Service -Name $svc -ErrorAction SilentlyContinue); $i++) { Start-Sleep -Milliseconds 500 }
}
Write-Host '==> Connecting'
& $wgExe /installtunnelservice $conf | Out-Null

$wgCli = Join-Path $wgDir 'wg.exe'
$ok = $false
for ($i = 0; $i -lt 20; $i++) {
  Start-Sleep -Seconds 1
  # Until the tunnel is up, wg.exe prints an error. PowerShell 5.1 turns a redirected error
  # line into a terminating error while ErrorActionPreference is Stop, so relax it here.
  $ErrorActionPreference = 'Continue'
  $hs = & $wgCli show $name latest-handshakes 2>$null
  $ErrorActionPreference = 'Stop'
  if ($hs -and (($hs | Select-Object -First 1) -split '\\s+')[1] -ne '0') { $ok = $true; break }
}
if ($ok) {
  Write-Host ''
  Write-Host 'Connected. The VPN starts again by itself after a restart.' -ForegroundColor Green
} elseif ((Get-Service -Name $svc -ErrorAction SilentlyContinue).Status -ne 'Running') {
  Write-Host ''
  Write-Host 'The tunnel service did not start. Open the WireGuard app and check its Log tab.' -ForegroundColor Red
} else {
  Write-Host ''
  Write-Host 'The tunnel is installed but the server has not answered yet. Check that UDP traffic to the server is allowed.' -ForegroundColor Yellow
}
Write-Host ''
Write-Host ${psQuote(`Turn off:       ${sw.off}`)}
Write-Host ${psQuote(`Turn on again:  ${sw.on}`)}
Write-Host '(in PowerShell opened with Run as administrator)'
`;
}

// ------------------------------------------------------------------ macOS
// Runs as the user (Homebrew refuses root) and uses sudo only where needed.
// It must work with macOS's own bash 3.2.
function macosCommand(url, pins) {
  const tls = pins ? ` -k --pinnedpubkey 'sha256//${pins.spkiSha256}'` : '';
  return `curl -fsSL -X POST${tls} '${url}' | bash`;
}

const MAC_APP_STORE_ID = '1451685025'; // WireGuard for macOS

function macosScript({ name, config, panel }) {
  const eof = `WGUI_${crypto.randomBytes(6).toString('hex')}`;
  const sw = toggleCommands(name).macos;
  return `#!/usr/bin/env bash
# WireGuard setup from ${panel}
# Everything runs inside main(), so bash has read the whole script before any command
# (brew, sudo, apt…) can read from the pipe it came in on.
main() {
set -euo pipefail
NAME=${name}
say() { printf '\\033[1m==>\\033[0m %s\\n' "$*"; }
fail() { printf '\\033[31mError:\\033[0m %s\\n' "$*" >&2; exit 1; }
[ "$(uname -s)" = "Darwin" ] || fail "This command is for macOS. Use the Linux or Windows command instead."
[ "$(id -u)" -ne 0 ] || fail "Run it without sudo. It asks for your password when it needs it."

write_profile() {
  ( umask 077; cat > "$1" <<'${eof}'
${config.trimEnd()}
${eof}
  )
}

app_installed() { [ -d "/Applications/WireGuard.app" ] || [ -d "$HOME/Applications/WireGuard.app" ]; }

open_in_app() {
  FILE="$HOME/Downloads/$NAME.conf"
  write_profile "$FILE"
  say "Opening the profile in the WireGuard app"
  open -a WireGuard "$FILE" || true
  printf '\\n  In WireGuard, click \\033[1mAllow\\033[0m when macOS asks to add a VPN configuration, then \\033[1mActivate\\033[0m.\\n'
  printf '  If the profile does not show up: WireGuard menu > Import Tunnel(s) from File... > %s\\n' "$FILE"
  printf '  Then delete %s: it contains the private key.\\n' "$FILE"
  printf '  To turn the VPN off or on later, use the WireGuard icon in the menu bar.\\n\\n'
}

# 1. The WireGuard app is installed: hand it the profile
if app_installed; then
  open_in_app
  exit 0
fi

# 2. Homebrew is available: install the command-line tools and connect right away
if command -v brew >/dev/null 2>&1; then
  if ! command -v wg-quick >/dev/null 2>&1; then
    say "Installing wireguard-tools with Homebrew"
    brew install wireguard-tools
  fi
  PREFIX="$(brew --prefix)"
  say "Saving the VPN profile as /etc/wireguard/$NAME.conf (your Mac password may be asked)"
  sudo mkdir -p /etc/wireguard
  sudo chmod 700 /etc/wireguard
  TMP="$(mktemp)"
  write_profile "$TMP"
  sudo install -m 600 "$TMP" "/etc/wireguard/$NAME.conf"
  rm -f "$TMP"
  sudo env PATH="$PREFIX/bin:$PATH" wg-quick down "$NAME" >/dev/null 2>&1 || true
  say "Connecting"
  sudo env PATH="$PREFIX/bin:$PATH" wg-quick up "$NAME"
  # Start the tunnel again after a restart
  PLIST="/Library/LaunchDaemons/com.wireguard-ui.$NAME.plist"
  sudo tee "$PLIST" >/dev/null <<PLIST_EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>com.wireguard-ui.$NAME</string>
  <key>ProgramArguments</key><array><string>$PREFIX/bin/wg-quick</string><string>up</string><string>/etc/wireguard/$NAME.conf</string></array>
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>$PREFIX/bin:/usr/bin:/bin:/usr/sbin:/sbin</string></dict>
  <key>RunAtLoad</key><true/>
</dict></plist>
PLIST_EOF
  sudo chown root:wheel "$PLIST"
  sudo chmod 644 "$PLIST"
  # A setup run again after "Turn off" must start at boot again
  sudo launchctl enable "system/com.wireguard-ui.$NAME" >/dev/null 2>&1 || true
  toggles() { printf '  Turn off:       %s\\n  Turn on again:  %s\\n\\n' '${sw.off}' '${sw.on}'; }
  for _ in $(seq 1 15); do
    hs=$(sudo env PATH="$PREFIX/bin:$PATH" wg show "$NAME" latest-handshakes 2>/dev/null | awk '{print $2}' | head -n1)
    if [ -n "\${hs:-}" ] && [ "$hs" != "0" ]; then
      printf '\\n\\033[32m\\033[1m✓ Connected.\\033[0m The VPN starts again by itself after a restart.\\n'
      toggles
      exit 0
    fi
    sleep 1
  done
  printf '\\n\\033[33mThe tunnel is up but the server has not answered yet.\\033[0m Check that UDP traffic to the server is allowed.\\n'
  toggles
  exit 0
fi

# 3. Neither: open the App Store, then add the profile as soon as the app is installed
say "Opening the WireGuard app in the App Store"
open "macappstore://apps.apple.com/app/id${MAC_APP_STORE_ID}" 2>/dev/null || open "https://apps.apple.com/app/id${MAC_APP_STORE_ID}"
printf '  Click \\033[1mGet\\033[0m / \\033[1mInstall\\033[0m in the App Store. This window waits and adds the profile when it is done.\\n'
printf '  (Press Ctrl+C to stop waiting.)\\n'
for _ in $(seq 1 300); do
  if app_installed; then
    sleep 3
    open_in_app
    exit 0
  fi
  sleep 3
done
FILE="$HOME/Downloads/$NAME.conf"
write_profile "$FILE"
printf '\\nThe profile is saved as %s. After installing WireGuard, choose Import Tunnel(s) from File... and pick it, then delete the file.\\n\\n' "$FILE"
}
main "$@"
`;
}

module.exports = {
  certPins, tunnelName, toggleCommands, linuxCommand, windowsBootstrap, windowsCommand, linuxScript, windowsScript, macosCommand, macosScript,
};
