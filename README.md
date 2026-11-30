<p align="center"><img src="public/logo-wordmark.svg" alt="WireGuard UI" width="320"></p>

<h3 align="center">Your own VPN server in a few minutes,<br>with a panel that shows you everything.</h3>

<p align="center">
  One command turns a fresh Linux server into a WireGuard VPN with a modern web panel.<br>
  Add a phone with a QR code, a laptop with one line, and see who is online, what they use and where their traffic goes.
</p>

<p align="center">
  <a href="#install-one-command"><img src="https://img.shields.io/badge/install-one%20command-88171A?style=flat-square" alt="Install with one command"></a>
  <img src="https://img.shields.io/badge/WireGuard-in%20the%20kernel-88171A?style=flat-square&logo=wireguard&logoColor=white" alt="WireGuard">
  <img src="https://img.shields.io/badge/server-no%20npm%2C%20no%20Docker-3F3F46?style=flat-square" alt="No npm, no Docker needed">
  <img src="https://img.shields.io/badge/RAM-about%2040%20MB-3F3F46?style=flat-square" alt="About 40 MB of RAM">
  <a href="README.vi.md"><img src="https://img.shields.io/badge/lang-English%20%7C%20Ti%E1%BA%BFng%20Vi%E1%BB%87t-3F3F46?style=flat-square" alt="English and Vietnamese"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-3F3F46?style=flat-square" alt="MIT license"></a>
</p>

<p align="center">
  <a href="#install-one-command"><b>Install</b></a> ·
  <a href="#screenshots"><b>Screenshots</b></a> ·
  <a href="#try-it-locally-demo-mode"><b>Try the demo</b></a> ·
  <a href="CHANGELOG.md"><b>Changelog</b></a> ·
  <a href="README.vi.md"><b>Tiếng Việt</b></a>
</p>

```bash
curl -fsSL https://raw.githubusercontent.com/thanhsangdrive-netizen/vps_WireGuardUI/main/install.sh | sudo bash
```

![The dashboard: devices online, live throughput, today's traffic and server health](docs/screenshots/en/dashboard.webp)

## Why WireGuard UI

<table>
<tr>
<td width="50%" valign="top">

### Running in minutes
One command installs WireGuard, the firewall rules, a trusted HTTPS certificate and the panel. No Docker, no npm, no config files to edit. Run it again to update; your devices and history stay.

</td>
<td width="50%" valign="top">

### A new device in 30 seconds
Phones scan a QR code. Windows, macOS and Linux paste one line that installs the official WireGuard app, adds the profile and connects. Or send a private link that expires after one use.

</td>
</tr>
<tr>
<td valign="top">

### See what is going on
Who is online right now, live speed, traffic per device and per group, a live map of the whole network, the websites devices look up and every connection they make.

</td>
<td valign="top">

### Stay in control
Data limits and expiry dates, firewall rules per device, blocking of websites, addresses and ports for everyone or one group, and an on/off switch for every device.

</td>
</tr>
<tr>
<td valign="top">

### More than a phone VPN
Reach the office or home LAN from anywhere, run several separate networks, or send chosen devices out to the internet through a second server in another country.

</td>
<td valign="top">

### Secure, and yours alone
HTTPS, two-factor sign-in, single sign-on with Google, GitHub or OpenID Connect, and an audit log of every change. No telemetry and no cloud account: everything stays on your server.

</td>
</tr>
</table>

It is light enough for the smallest VPS, speaks English and Vietnamese, has a dark mode, and installs on your phone like an app.

## What people use it for

- **Safe Wi-Fi anywhere.** Phones and laptops send everything through your own server on café, hotel and airport networks.
- **The office or home network from outside.** Reach the NAS, cameras, printers or file server through one router or small Linux box at the site, with no port forwarding.
- **A team VPN without per-user fees.** One profile per device, sorted into groups, with usage per person, and access cut in one click the day someone leaves.
- **An address in another country.** Chosen devices go out through a second server (Singapore, the US, anywhere you rent one) while everything else stays as it is.
- **Guests and contractors.** Access that ends on a date or after a data limit, handed over as a link that works once.
- **A cleaner network.** Block ad, gambling or malware domains, a whole top-level domain or a port for everyone, with exceptions for the groups that need them.

## Screenshots

Taken from the demo (`npm run demo`) with sample data.

<table>
<tr>
<td width="50%"><img src="docs/screenshots/en/clients.webp" alt="Client list"><br><b>Client list.</b> Status, group, address and usage. Badges show which devices are sites, expiring, limited or going out through an internet exit.</td>
<td width="50%"><img src="docs/screenshots/en/client.webp" alt="One client's page"><br><b>One client's page.</b> Current speed, total data, a usage chart, recent connections and its settings.</td>
</tr>
<tr>
<td><img src="docs/screenshots/en/map.webp" alt="Network map"><br><b>Network map.</b> Internet → server → networks → devices → LANs behind them, live. A dashed line means traffic is flowing.</td>
<td><img src="docs/screenshots/en/analytics.webp" alt="Analytics"><br><b>Analytics.</b> Traffic over time, usage per group, and a heatmap of the busiest hours of the week.</td>
</tr>
<tr>
<td><img src="docs/screenshots/en/monitor.webp" alt="Monitoring"><br><b>Monitoring.</b> The websites devices look up, the addresses they reach, every connection and the audit log.</td>
<td><img src="docs/screenshots/en/dashboard-dark.webp" alt="Dark mode"><br><b>Dark mode.</b> Follows the system, or pick Light / Dark in the account menu.</td>
</tr>
<tr>
<td><img src="docs/screenshots/en/palette.webp" alt="Command palette"><br><b>Command palette</b> (<code>Ctrl K</code>). Jump to any page, client or action from the keyboard.</td>
<td align="center"><img src="docs/screenshots/en/mobile.webp" alt="Dashboard on a phone" width="45%"> <img src="docs/screenshots/en/mobile-map.webp" alt="Network map on a phone" width="45%"><br><b>On a phone.</b> Navigation moves to the bottom, and the network map becomes a tree.</td>
</tr>
</table>

## Everything it does

**Devices**
- QR code for phones, a `.conf` file or the QR code as a PNG, and private share links that expire (optionally after one use).
- A one-line command for Windows, macOS or Linux that installs the official WireGuard client, adds the profile and connects, with no files to download.
- Groups (People, Machines, Sites, Guests or your own teams) to filter, act on many devices at once and compare usage.
- Devices that keep their own private key, per-device MTU and preshared key, key rotation.

**Visibility**
- Live throughput, traffic over 1h–90d, top devices, usage per group and a weekday×hour heatmap.
- **Networks → Map**: a live diagram of Internet → server → networks → devices → LANs behind them, with traffic animation. Phones get a compact tree.
- Monitoring: the websites each device looks up, every address and port it reaches, every connection with its public IP, a timeline per device and the audit log. Everything exports to CSV.
- Prometheus and JSON metrics with a bearer token. The metric names match wg-easy, so its Grafana dashboards work as they are.

**Control**
- Data limits (one-time or monthly), expiry date and time, and an on/off switch per device.
- Firewall rules per device, client isolation, split or full tunnel, IPv6.
- Blocking of websites, addresses and ports for everyone, a group or one device, with allow exceptions.

**Networking**
- Several interfaces (`wg0`, `wg1`, …), each a network with its own page, settings and clients.
- Site-to-site: LANs behind a device, reachable from the other devices.
- Internet exit through another server, with a choice of what happens when it goes offline.
- Full WireGuard options: server-side endpoint and keepalive, PreUp/PreDown, Table, FwMark, server key rotation.
- Takes over a WireGuard server that is already running (for example from *wireguard-install*), keeping its keys and peers so no device needs changing.

**Security**
- HTTPS with a Let's Encrypt certificate (Caddy) or a self-signed one.
- Two-factor sign-in with an authenticator app and recovery codes.
- Single sign-on with Google, GitHub or any OpenID Connect provider (Authentik, Authelia, Keycloak, Entra ID, Okta…).
- An audit log of sign-ins and changes, and backup and restore.

**Everyday use**
- A setup guide on the first sign-in that waits until the first device really connects.
- Command palette (`Ctrl/⌘ K`), keyboard shortcuts (`?` lists them), bulk actions, an unsaved-changes guard.
- Light and dark mode, English and Vietnamese, installable on a phone or desktop as an app.
- Small: one Node.js process and SQLite. The server uses no npm packages and the web UI (React and shadcn/ui) comes prebuilt in `public/`, so a server never needs npm or a build step.

---

## Install (one command)

Requirements: a Linux server (Ubuntu 22.04+, Debian 11+, Rocky/Alma/RHEL 9, Fedora, Arch or openSUSE) with systemd, a public IP and root access. The smallest VPS plan is usually enough; see [Choosing a server](#choosing-a-server).

Sign in to the server over SSH and run:

```bash
curl -fsSL https://raw.githubusercontent.com/thanhsangdrive-netizen/vps_WireGuardUI/main/install.sh | sudo bash
```

If a domain already points at the server, add it to get HTTPS with a real certificate (recommended, see [HTTPS](#https-recommended)):

```bash
curl -fsSL https://raw.githubusercontent.com/thanhsangdrive-netizen/vps_WireGuardUI/main/install.sh | sudo bash -s -- --domain vpn.example.com
```

The installer downloads the latest version from this repository, installs WireGuard and the web UI, and keeps a copy of itself at `/opt/wireguard-ui/install.sh` for updates, password resets and uninstalling. Options from [Installer options](#installer-options) go after `bash -s --`.

<details>
<summary>Read the script before running it, or install from a git clone</summary>

Download the installer, read it, then run it. On its own it downloads the rest from GitHub:

```bash
curl -fsSLO https://raw.githubusercontent.com/thanhsangdrive-netizen/vps_WireGuardUI/main/install.sh
less install.sh
sudo bash install.sh --domain vpn.example.com
```

Or clone the repository; the installer then uses the files of the clone:

```bash
git clone https://github.com/thanhsangdrive-netizen/vps_WireGuardUI.git
cd vps_WireGuardUI
sudo bash install.sh
```

To install from a fork, set `WGUI_TARBALL` to its archive, for example `curl -fsSL <fork>/install.sh | sudo WGUI_TARBALL=https://github.com/<user>/WireGuardUI/archive/refs/heads/main.tar.gz bash`. Add `WGUI_TARBALL_SHA256=<sha256>` to check the archive against a known checksum.

</details>

When it finishes it prints the address and the admin password:

```
  ✓ WireGuard UI is ready

    Open:      https://203.0.113.10:51821
    Username:  admin
    Password:  k7PqW2mXr9TzHa4N   (change it in Settings)
```

Lost the output? The generated password stays in `/var/lib/wireguard-ui/initial-admin-password.txt` (readable by root only) until you change it in the UI:

```bash
sudo cat /var/lib/wireguard-ui/initial-admin-password.txt
```

**Open the ports in your cloud provider's firewall/security group:** `51820/udp` (VPN) and `51821/tcp` (web UI). If you used `--domain`, open `80,443/tcp` instead.

The UI uses HTTPS with a self-signed certificate, so the browser shows a warning once; continue to the site. For a certificate browsers trust, use `--domain` (below).

### HTTPS (recommended)

Point a domain at the server (an `A` record with its IP) and pass it to the installer with `--domain`, as shown above. Caddy is installed as a reverse proxy and gets a Let's Encrypt certificate automatically. The UI then listens on localhost only.

To add HTTPS to an existing install:

```bash
sudo bash /opt/wireguard-ui/install.sh --domain vpn.example.com
```

Ports 80 and 443 must be free (no other web server) and reachable from the internet.

### Choosing a server

WireGuard UI itself needs about 40 MB of RAM and 200 MB of disk (including its private Node.js runtime). Most of the memory goes to the operating system and to the package manager during installation.

| | Minimum | Recommended |
|---|---|---|
| CPU | 1 vCPU | 1 vCPU |
| RAM | 512 MB | 1 GB |
| Disk | 5 GB | 10 GB SSD |
| Operating system | Any supported distribution (above) | Ubuntu 24.04 LTS or Debian 12 |
| Virtualization | KVM or bare metal | KVM or bare metal |
| Network | 1 public IPv4 address | IPv4 and IPv6 |
| CPU architecture | x86_64, ARM64 or ARMv7 | x86_64 or ARM64 |

By number of devices:

| Devices | Suggested plan |
|---|---|
| Up to 10 (personal, family) | 1 vCPU, 512 MB to 1 GB RAM |
| 10 to 50 (team, small office) | 1 vCPU, 1 GB RAM, 1 TB or more of monthly traffic |
| More than 50 | 2 vCPU, 2 GB RAM, 1 Gbps port |

Things to check before you buy:

- **KVM, not OpenVZ or LXC.** WireGuard runs in the kernel, and OpenVZ/LXC plans share the host's kernel, which usually cannot create WireGuard interfaces. The installer stops with an error if the kernel has no WireGuard support (Linux 5.6+ has it built in).
- **With 512 MB of RAM, pick Debian or Ubuntu.** `dnf` on Rocky, Alma and Fedora needs a lot of memory and can run out during installation. If you want one of those, add 1 GB of swap first.
- **Monthly traffic matters more than CPU.** One vCPU handles several hundred Mbit/s of WireGuard traffic. When devices send all their traffic through the VPN, the server's monthly traffic is roughly the sum of what every device uses. For example, 5 people using 50 GB a month each need at least 250 GB.
- **Close to your users.** Latency adds to every connection, so pick the nearest region. For Vietnam, Singapore, Hong Kong and Tokyo are close; choose a local provider if you need a Vietnamese IP address.
- **Cloud firewall.** The installer opens the ports in ufw or firewalld on the server, but the provider's firewall or security group has to be opened by you (ports listed above).

### Installer options

| Option | Default | |
|---|---|---|
| `--host <ip\|domain>` | auto-detected public IP | Address written into client configs |
| `--port <port>` | `51820` | WireGuard UDP port |
| `--ui-port <port>` | `51821` | Web UI TCP port |
| `--subnet <cidr>` | `10.8.0.1/24` | VPN server address + subnet |
| `--ipv6` | off | Also give clients IPv6 (`fd42:42:42::/64`) |
| `--dns <list>` | `1.1.1.1, 1.0.0.1` | DNS pushed to clients |
| `--interface <name>` | `wg0` | WireGuard interface name |
| `--domain <domain>` | | Enable HTTPS with Caddy |
| `--password <pass>` | random | Initial admin password. Use `--password -` to type it instead of putting it on the command line |
| `--insecure-http` | | Serve the UI over plain HTTP (default is HTTPS with a self-signed certificate) |
| `--import` | | Take over a WireGuard server that is already running on this machine, keeping its key, port, subnet and peers (a backup is kept) |
| `--force` | | Replace an existing WireGuard interface or `wg0.conf` that this tool did not create, without importing it (a backup is kept) |
| `--reset-password` | | Print a new admin password (or set the one given with `--password`) |

These options only apply to the first install. After that, change everything in **Settings**. With the one-line install they go after `bash -s --`, for example:

```bash
curl -fsSL https://raw.githubusercontent.com/thanhsangdrive-netizen/vps_WireGuardUI/main/install.sh | sudo bash -s -- --ipv6 --dns 9.9.9.9
```

### Update

```bash
sudo bash /opt/wireguard-ui/install.sh
```

It downloads the latest version from GitHub, replaces the program and Node.js runtime, brings `wireguard-tools` up to date, and keeps every client, setting and traffic history. Installs made before version 2.0.0 have no copy in `/opt/wireguard-ui` yet: run the one-line install command once instead. From a git clone, run `git pull` and then `sudo bash install.sh` in the clone.

It ends with the version it updated from and to, for example `Updated from v1.0.0 to v2.0.0 (3f2a1bc)`. Versions follow [semantic versioning](https://semver.org) and [CHANGELOG.md](CHANGELOG.md) lists what changed in each. **Settings → About** shows the running version and its build: the git commit it was made from, so two installs of the same version can still be told apart.

### Keeping WireGuard up to date

WireGuard has two parts, and they are updated differently:

| Part | What it is | How it is updated |
|---|---|---|
| `wireguard-tools` | the `wg` and `wg-quick` commands | **Settings → Updates → Update now**, or re-run the installer. Tunnels keep running: no device disconnects |
| Kernel module | the part that carries the traffic, built into Linux 5.6+ | with your system updates (`sudo apt upgrade`, `sudo dnf upgrade`, …). It takes effect after a reboot |

**Settings → Updates** shows the installed versions (tools, package, kernel, module), checks for a newer `wireguard-tools` once a day, and shows a dot on **Settings** when one is available or when the server is waiting for a reboot (`/var/run/reboot-required`). **Check now** refreshes the package lists first. **Update now** runs the package manager on the server and streams its log to the page. Each update is written to the audit log.

Updating from the web works with apt (Debian/Ubuntu), dnf/yum (Fedora/RHEL family) and zypper (openSUSE). On Arch the page shows the command instead, because partial upgrades are unsupported there (`pacman -Syu`). In Docker it tells you to pull a new image, because changes inside a container are lost when it is recreated.

### Uninstall

```bash
sudo bash /opt/wireguard-ui/install.sh --uninstall           # keeps data in /var/lib/wireguard-ui
sudo bash /opt/wireguard-ui/install.sh --uninstall --purge   # deletes everything
```

---

## Docker (alternative)

Clone the repository and set `WG_HOST` in `docker-compose.yml` to the server's public IP or domain, then:

```bash
git clone https://github.com/thanhsangdrive-netizen/vps_WireGuardUI.git && cd vps_WireGuardUI
nano docker-compose.yml            # set WG_HOST
docker compose up -d
docker compose logs wireguard-ui   # shows the generated admin password
```

The container needs `NET_ADMIN` and IP forwarding (already set in the compose file) and a host kernel with WireGuard (Linux 5.6+). If you add more interfaces in the UI, also publish their UDP ports under `ports:`, or use `network_mode: host`.

---

## Try it locally (demo mode)

On any OS with Node.js 22.13 or newer:

```bash
git clone https://github.com/thanhsangdrive-netizen/vps_WireGuardUI.git && cd vps_WireGuardUI
npm run demo
```

Open http://localhost:51821 and sign in with `admin` / `admin`. Demo mode simulates WireGuard and seeds 60 days of sample traffic. It never changes your system. Without `--demo` on a non-Linux machine the app runs in *mock* mode, with an empty database and no system changes.

Run the tests with `npm test`.

### Working on the web UI

The UI source is in `web/` (React, TypeScript, Tailwind CSS, shadcn/ui, built with Vite). The build goes to `public/`, which is committed, so servers never need npm. With `npm run demo` running in the project folder:

```bash
cd web
npm install
npm run dev      # http://localhost:5173 with hot reload, the API goes to the demo
npm run build    # type check, then write ../public
```

Conventions (components, colours, translations) are in [web/CONVENTIONS.md](web/CONVENTIONS.md).

To release a new version, raise `version` in `package.json` and `web/package.json` (patch for fixes, minor for features, major for changes people must notice) and add its entry at the top of [CHANGELOG.md](CHANGELOG.md). `npm test` checks that the two match. The build (commit and date) needs nothing: `git archive` and GitHub's download tarballs fill it into `server/build.json`, and the installer records it when it installs from a git checkout.

---

## Using it

**First sign-in: the setup guide.** On a fresh install the guide opens by itself and walks through: changing the generated admin password, checking the server address (with a reminder to open the UDP port in the cloud firewall), adding the first device (phone, Windows, macOS or Linux) and connecting it with a QR code or the one-line command. It waits until the device really connects, then suggests next steps (more devices, two-factor sign-in, groups, the network map). Open it again any time from the account menu, the command palette or the dashboard checklist (**Setup guide**).

By hand:

1. **Clients → New client.** Give it a name and, if you want, an expiry date or data limit. A QR code appears right away.
2. On the device, install the WireGuard app and tap **+ → Scan from QR code**. On a computer, download the `.conf` file and import it.
3. The client shows **Online** within seconds. The dashboard and client page show live speed, usage and connection history.

![The Connect dialog, Phone tab: a QR code to scan with the WireGuard app](docs/screenshots/en/connect-phone.webp)

Things you can do with a client:

| Action | What happens |
|---|---|
| Toggle on/off | Removes or restores the peer immediately without disconnecting other clients |
| Share link | Creates a private page (valid 1h / 24h / 7d) with the QR code and download, for sending to someone |
| Data limit | The client is disabled when it reaches the limit. Monthly limits reset on the 1st |
| Expiry date | The client is disabled at the end of that day |
| Rotate keys | Issues new keys. The old config stops working |
| Allowed IPs | Full tunnel (`0.0.0.0/0, ::/0`), only the VPN subnet (split tunnel), or VPN plus site networks |
| Device's own key | Paste a public key instead of letting the server generate one. The private key never leaves the device, and you get a config template instead of a QR code |
| Preshared key | Can be turned on or off at any time (the device then needs the new config) |
| MTU | Per client, overriding the interface default |

### Groups

**Clients → Groups** sorts clients by who or what uses them. Each group has a type (People, Machines, Sites, Guests, Other) and a colour that shows up everywhere: in the client list, the network map and analytics.

- On an empty Groups page, one click creates four starter groups.
- Pick a group in the client form, or select several clients in the list and use **Move to group**.
- Filter the client list with the group chips, or open `#/clients?group=<id>`.
- **Analytics → Usage by group** shows how much each group uses. CSV exports include the group.
- Deleting a group never deletes clients; they just become ungrouped.

### Keyboard shortcuts

| Keys | Action |
|---|---|
| `Ctrl K` / `⌘ K` | Command palette: jump to any page, client or action |
| `/` | Search on the current page |
| `n` | New client |
| `g` then `d` / `c` / `n` / `m` / `a` / `l` / `s` | Go to Dashboard / Clients / Networks / Network map / Analytics / Monitoring / Settings |
| `?` | Show all shortcuts |

### Site-to-site (a LAN behind a client)

To make a whole network reachable through a client (an office router, a home NAS box), enter it under **Edit → Site-to-site & server side → Networks behind this client**, e.g. `192.168.1.0/24`.

- The server adds the network to that peer's AllowedIPs and adds a kernel route for it.
- On the device, turn on IP forwarding (`sysctl -w net.ipv4.ip_forward=1`) so it passes traffic into its LAN.
- Other clients reach the site when their Allowed IPs include it. Pick the **VPN + site networks** preset.
- **Server connects to** (endpoint) and **server-side keepalive** are for peers with a fixed public address that the server should reach on its own.

### Internet exit (going out through another server)

A second server you own can be the **internet exit** of a network: the devices you choose reach the internet through it and show its address (another country, another provider), while this server, its panel and every other device keep going out directly.

1. Add a client for the other server (e.g. "US server"). Under **Edit → Internet exit**, turn on **Other devices go out to the internet through this one** and choose who goes through it: **Every device on this network**, or **Chosen groups and devices**.
2. Open **Connect → Linux** for it and run the command on that server. Its config turns on IP forwarding and NAT there (PostUp/PostDown), sends only the VPN networks back through the tunnel, keeps the server's own DNS and stays connected (keepalive 25).

![Edit client → Internet exit: turn it on, send the Staff group through it, and choose what happens when it goes offline](docs/screenshots/en/exit.webp)

The badge **Exit** marks it in the client list, **Via …** marks the devices that use it, and the client page shows whether it works.

- **How it works.** Each chosen device gets two source-based routing rules on this server (priorities 21000 + 2 × network id and the next one). The first looks up the main table without its default route, so the VPN, the sites behind clients and this server's other networks are reached as before. The second sends what is left (the internet) to the exit's table (51900 + network id), which leads into the WireGuard interface, where the exit is the one peer that also owns `0.0.0.0/0`. That `0.0.0.0/0` is added to the running peer, never written into `wg0.conf` (wg-quick would route the whole server through it). The routing is checked every 10 seconds and repaired if the interface was restarted by hand.
- **When the exit goes offline** (it sends a keepalive every 25 seconds, so a minute without anything from it is enough to tell, about 70 seconds at most): its devices go out directly from this server until it is back, or, if you chose **Its devices have no internet until it is back**, they stay without internet so they never use this server's address. Both changes are written to the activity log.
- **Limits.** One exit per network. IPv4 only: IPv6 to the internet is refused for the devices that use the exit, so they fall back to IPv4 through it, and the exit server needs no IPv6. Only devices that send all their traffic through the VPN (Allowed IPs `0.0.0.0/0`) use it. An exit cannot have a data limit (it carries everybody's traffic). With monitoring on, DNS lookups are still answered by this server, from its own location. When a site network is added later, run the command on the exit again, so it also sends that network back. The exit server must not use the same VPN subnet for a WireGuard server of its own.
- **Client isolation** still keeps clients apart from each other and from the sites, but no longer from the internet through the exit. Turning the exit on or off then restarts the interface once.

### Multiple networks

**Networks → Add network** creates another WireGuard interface (`wg1`, `wg2`, …) with its own port, subnet and keys. Typical uses are keeping site-to-site links apart from phones and laptops, or running separate groups of users. Each client belongs to one network. Open the new UDP port in your cloud firewall; the app opens it in ufw or firewalld for you.

Each network has its own page (**Networks → wg0**):

- **Overview**: running state, clients online, live speed, all-time traffic, the network's clients, and connection details (endpoint, public key, subnet, DNS, tunnel mode).
- **Settings**: address and port, client defaults (DNS, allowed IPs, keepalive), access (block traffic between clients, allow reaching other networks), advanced routing and firewall hooks, and the danger zone (rotate the server key, delete the network).
- **⋯ menu**: restart, view the generated server config, import a `wg0.conf`.

Networks are isolated from each other by default.

### Moving from another WireGuard setup

- **On the installer:** `sudo bash install.sh --import` (or `curl -fsSL https://raw.githubusercontent.com/thanhsangdrive-netizen/vps_WireGuardUI/main/install.sh | sudo bash -s -- --import`) takes over a `wg0` that another script (for example *wireguard-install*) set up. It keeps the server key, port, subnet and all peers, so devices keep working without any change.
- **In the UI:** **Networks → Import config** pastes or uploads any server `wg0.conf` into a network.
- **How peers appear:** imported peers show up as *Own key* clients, because their private keys live on the devices. Comments such as `### Client alice` become client names.

### Advanced interface options

Under **Networks → (a network) → Settings → Routing & firewall**: internet interface for NAT, routing `Table` (`off`, `auto`, or a table for policy routing), `FwMark`, and `PreUp`/`PostUp`/`PreDown`/`PostDown` hooks. **Rotate server key** issues a new server key pair. After that, every device on the interface needs its new config.

---

## How it works

```
 browser ──HTTP(S)──▶ Node.js (server/)  ──writes──▶ /etc/wireguard/wg0.conf
                          │   ▲                       │
                          │   └─ wg show wg0 dump ◀───┤  wg-quick@wg0 (systemd)
                          ▼        every 5 s          │  wg syncconf for live peer changes
                SQLite /var/lib/wireguard-ui          ▼
   clients · traffic per minute/hour · sessions · audit log
```

- **The database is the source of truth.** One `wgN.conf` per interface is generated from it. Peer changes are applied with `wg syncconf` (plus kernel routes for site networks), so connected clients stay connected. Changing the port, subnet, hooks or server key restarts that interface only.
- **The VPN keeps running even if the UI stops.** The interface is a standard `wg-quick@wg0` systemd unit.
- **Traffic accounting** turns WireGuard's cumulative counters into per-minute deltas. Interface restarts that reset the counters are handled. Data is kept per minute for 48 hours and per hour for 400 days.
- **A client counts as online** when its last handshake was less than 3 minutes ago. Each online period is recorded as a *connection* with its endpoint and transfer.
- **NAT/forwarding rules** are generated as `PostUp`/`PostDown` with iptables (`MASQUERADE` out of the detected internet interface). Every rule is removed before it is added, so restarts never leave duplicates or leftovers. If firewalld or ufw is active, the WireGuard port is also opened there whenever the interface starts. You can override the rules in Networks → (a network) → Settings → Routing & firewall.

### Files

| Path | Contents |
|---|---|
| `/opt/wireguard-ui/` | Program and private Node.js runtime |
| `/var/lib/wireguard-ui/wireguard-ui.db` | All data (clients, keys, history) |
| `/etc/wireguard-ui/wireguard-ui.env` | Service settings (port, bind address) |
| `/etc/wireguard/wg0.conf`, `wg1.conf`, … | Generated WireGuard configs, one per interface |

Logs: `journalctl -u wireguard-ui -f`

### Configuration (environment)

| Variable | Default | |
|---|---|---|
| `WGUI_PORT` | `51821` | Web UI port |
| `WGUI_BIND` | `0.0.0.0` | Listen address (`127.0.0.1` behind a proxy) |
| `WGUI_TRUST_PROXY` | `0` | Trust `X-Forwarded-For/-Proto` (set when behind Caddy/nginx) |
| `WGUI_DATA_DIR` | `/var/lib/wireguard-ui` | Database location |
| `WGUI_POLL_MS` | `5000` | Traffic sampling interval |
| `WGUI_SESSION_DAYS` | `7` | Login session lifetime |
| `WGUI_ADMIN_USER` / `WGUI_ADMIN_PASSWORD` | `admin` / random | First admin account |
| `WG_HOST`, `WG_PORT`, `WG_ADDRESS`, `WG_ADDRESS6`, `WG_DNS`, `WG_INTERFACE`, `WG_MTU`, `WG_KEEPALIVE`, `WG_ALLOWED_IPS` | | Defaults for the first interface on the first start |
| `WGUI_IMPORT_EXISTING` | `0` | On the first start, import the existing `wg0.conf` it replaces (set by `--import`) |

---

### Connect a computer with one command

A client's **Connect** dialog has a tab per device: **Phone** (QR code), **Windows**, **macOS**, **Linux** and **File & link**. Opening the Windows, macOS or Linux tab creates a one-line command:

- **Windows**: open PowerShell as administrator and paste it. It downloads the latest official WireGuard installer from download.wireguard.com, checks that it carries a valid "WireGuard LLC" code signature, installs it silently, saves the profile (readable only by SYSTEM and Administrators) and starts it as a tunnel service that comes back after a restart.
- **macOS**: paste it into Terminal (no sudo; it asks for the Mac password when needed). If the WireGuard app is installed, the profile opens in it (click Allow, then Activate). Otherwise it installs `wireguard-tools` with Homebrew, connects with `wg-quick` and adds a LaunchDaemon so the tunnel comes back after a restart. With neither, it opens WireGuard in the App Store and adds the profile as soon as the app is installed.
- **Linux**: paste it into a terminal (it runs with sudo). It installs `wireguard-tools` with the system's package manager, saves `/etc/wireguard/<name>.conf` and enables `wg-quick@<name>`.

![The Connect dialog, Windows tab: two steps and the one-line command with a copy button](docs/screenshots/en/connect-windows.webp)

**Turning it off and on again.** Under the command, **How to turn the VPN off or on later** gives two commands for that computer, each with a copy button (the script prints them too when it finishes). Turned off, the VPN stays off after a restart; turned on again, it starts by itself again. Disabling the device in the panel does not turn the VPN off on the computer: whatever it sends through the VPN just stops working.

| System | Turn off | Turn on again |
|---|---|---|
| Windows (PowerShell as administrator) | `& "$env:ProgramFiles\WireGuard\wireguard.exe" /uninstalltunnelservice <name>` | `& "$env:ProgramFiles\WireGuard\wireguard.exe" /installtunnelservice "$env:ProgramData\WireGuard UI\<name>.conf"` |
| macOS, set up with Homebrew | `sudo launchctl disable system/com.wireguard-ui.<name>; sudo env PATH="$(brew --prefix)/bin:$PATH" wg-quick down <name>` | the same with `enable` and `up` |
| macOS, WireGuard app | the WireGuard icon in the menu bar | the same |
| Linux with systemd | `sudo systemctl disable --now wg-quick@<name>` | `sudo systemctl enable --now wg-quick@<name>` |
| Linux without systemd | `sudo wg-quick down <name>` | `sudo wg-quick up <name>` |

`<name>` is the client's name in lowercase with spaces turned into dashes, at most 15 characters (for "Home WinPC" it is `home-winpc`). Running the setup command again also turns the VPN back on.

The command works **once**, within 24 hours. It sends a POST request, so chat apps that preview links cannot use it up. When the panel uses its own self-signed certificate, the command pins that certificate (curl `--pinnedpubkey`; on Windows the built-in `curl.exe`), so it is safe without a trusted certificate. The macOS and Linux scripts run inside one function, so nothing they start can read the rest of the script from the pipe. Windows needs version 10 (1803) or newer.

### Access rules (per-client firewall)

Under **Edit client → Access rules**, turn on **Only allow the destinations below** and list what the client may reach, one per line:

| Rule | Allows |
|---|---|
| `192.168.1.0/24` | a whole network, any protocol |
| `10.0.0.5:443` | port 443 (TCP and UDP) on one host |
| `10.0.0.5:443/tcp` | TCP only |
| `10.0.0.5:8000-8100/udp` | a port range |
| `192.168.1.1/icmp` | ping |
| `any:443/tcp` | port 443 anywhere, the internet included |
| `[fd00::5]:22/tcp` | IPv6 (brackets when a port is given) |

Everything else from that client is dropped, the server itself included. DNS to the client's DNS servers (and to the server's own tunnel address, which answers DNS while monitoring is on) stays allowed, and replies to connections the client did not start always pass. The rules live in an iptables chain per network (`WGUI-wg0`), change instantly without a restart, and are also written into PostUp so they hold from boot.

### Monitoring (connections, sites, traffic)

Open **Monitoring** in the menu (it replaces the old Activity page). Connections and the audit log are always recorded; sites and traffic are off until you turn monitoring on with the settings button. Per client you then get:

| Tab | What you see |
|---|---|
| **Connections** | Every session: when it started and ended, the public IP it came from, every IP it moved to (Wi-Fi to 4G), and the data used |
| **Sites** | Every domain looked up, grouped by site (`googlevideo.com`) or by full name, with how often and by whom |
| **Traffic** | Every address and port reached (TCP, UDP, ICMP), with the domain behind it, the number of connections and the bytes each way |
| **Timeline** | One client's whole history in order: connects, IP changes, admin changes, and per hour the sites it used and where its data went |
| **Audit log** | Sign-ins, every change and automatic actions (expiry, data limits), filterable by type |

Every list filters by time range, client or group and text, and downloads as CSV (downloads are logged). History stays when a client is deleted.

How it works:

- **Sites**: the server answers DNS for its clients. Every DNS query that leaves the tunnel is redirected to it (an iptables `DNAT` in the `WGUI-DNS` chain), forwarded to the client's own DNS servers and logged. Answers are never changed.
- **Encrypted DNS** (DNS over HTTPS/TLS/QUIC) would hide lookups, so it is blocked: port 853, port 443 to the well-known public resolvers (Google, Cloudflare, Quad9, OpenDNS, AdGuard, NextDNS...), and the names browsers and phones use to switch it on (`use-application-dns.net` for Firefox, `mask.icloud.com` for iCloud Private Relay, `dns.google`...). Browsers then fall back to normal DNS.
- **Traffic**: read from the kernel's connection tracker (`conntrack -E`, installed by the installer). Connections show up when they close, grouped per hour.
- **Connections** are recorded whether or not monitoring is on.

Things to know:

- Only traffic that goes through the VPN can be seen. A split-tunnel client shows its lookups, but only the traffic it routes through the server.
- HTTPS hides pages and content: you see `youtube.com`, not which video.
- An app with its own encrypted DNS to an unknown server can still hide its lookups (rare).
- **Leave a client out** under **Edit client → Monitoring**. Its DNS is still answered, just not logged.
- **People are told** by default: their share page says what is recorded and for how long (the text is yours to edit). Laws on personal data (for example Vietnam's Decree 13/2023 or the GDPR) usually require that.
- **Retention** is 30 days by default (1 to 3650). Older lookups and traffic are deleted every hour. Connections and the activity log are kept for a year.
- When the service stops, it removes the DNS redirect, so clients keep resolving names directly.

### Blocking websites, addresses and ports

**Monitoring → Blocking → Add rule**, or the block button on any row of the **Websites** and **Traffic** tabs. One entry per line:

| Entry | Blocks |
|---|---|
| `facebook.com` (or a pasted link) | the site and every name under it (`www.`, `m.`, `graph.facebook.com`...) |
| `*.xyz` | a whole top-level domain |
| `203.0.113.7`, `10.0.0.0/8`, `[2001:db8::1]:443/tcp` | an address or network, optionally one port |
| `any:25/tcp` | a port anywhere |

![Monitoring → Blocking: block and allow rules, who they apply to and how many lookups they blocked](docs/screenshots/en/blocking.webp)

Each rule applies to **everyone**, a **group** or **one client**, and either **blocks** or **allows**. Allow is an exception: block `youtube.com` for everyone and allow it for the Marketing group. The narrowest scope with a matching rule decides (client, then its group, then everyone); within one scope the most specific entry wins (`mail.google.com` over `google.com`).

How it works:

- **Websites** are answered by the DNS server described above with an empty address (`0.0.0.0` / `::`), so apps fail at once. That works whether monitoring is on or off, and for clients left out of monitoring (they are filtered, not logged). Keep **Send every DNS query through this server** and **Block encrypted DNS** on (Monitoring settings → DNS options), or devices set to another DNS server get around it.
- **Addresses and ports** are rejected in the firewall (iptables chain `WGUI-BLOCK`, checked for traffic coming out of the tunnel). They stay in force while the service is stopped or restarting.
- Blocked lookups are counted per rule, and with monitoring on they show in **Websites** with the **Blocked** filter. Every rule added or removed is in the audit log. Rules are part of the backup.

Things to know:

- Only traffic that goes through the VPN is filtered. A device can still reach a blocked site by turning the VPN off, through a split tunnel, by going to an IP address directly, or through another VPN or proxy.
- Rules are not applied to the IP addresses a blocked name resolves to: big sites share addresses (Cloudflare, Google), and blocking one would break hundreds of others.
- A device that has a site open may keep it for about a minute (cached answers and open connections).

### Two-factor sign-in

**Settings → Account & security → Turn on two-factor sign-in**, scan the QR code with an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password, Bitwarden, Aegis…) and save the 10 recovery codes. Each recovery code works once. Codes can't be replayed, and 5 wrong codes end the sign-in attempt. Lost your phone? `sudo bash /opt/wireguard-ui/install.sh --reset-password` also turns two-factor sign-in off.

### Single sign-on (Google, GitHub, OpenID Connect)

**Settings → Single sign-on → Add provider**, register the redirect URL shown there at the provider, paste the client ID and secret, and list who may sign in (email addresses or `@your-domain`). Only verified addresses count. Each person gets their own admin account on first sign-in, listed on the same page, where you can remove it. Behind a reverse proxy that changes the address, set **Public address of this panel**.

### Metrics (Prometheus, JSON)

**Settings → Metrics**: turn the endpoints on and create a token. Then scrape `/api/metrics/prometheus` or read `/api/metrics/json` with `Authorization: Bearer <token>`. The page shows a ready-to-copy Prometheus scrape config. Metrics: `wireguard_interface_up`, `wireguard_configured_peers`, `wireguard_enabled_peers`, `wireguard_connected_peers`, `wireguard_sent_bytes`, `wireguard_received_bytes`, `wireguard_latest_handshake_seconds` (same names as wg-easy), plus `wireguard_peer_connected`, `wireguard_peer_quota_bytes` and `wireguard_peer_quota_used_bytes`.

### Share links and QR codes

<img src="docs/screenshots/en/share.webp" alt="The share page on a phone: setup steps, config download and QR code" width="300" align="right">

- **The share page** has the same tabs as the Connect dialog: **Phone or file** (QR code, download, copy, QR image) and **Windows**, **macOS**, **Linux** with the one-line command. On a computer it opens on that system's tab and creates the command right away, so whoever gets the link can connect with one paste. A share link can make at most 20 commands, and each one expires no later than the link itself.
- **One-time links** work in the first browser that opens them, for 15 minutes, and then stop. Link previews in chat apps don't use them up.
- **Save QR as PNG** in the Connect dialog and on the share page downloads the QR code as an image.

<br clear="right">

### Language

English and Vietnamese. The app follows the browser language; switch it from the account menu, the command palette or the sign-in page.

## Security notes

- **HTTPS by default.**
  - Without `--domain` the UI serves HTTPS with a self-signed certificate, so the browser warns once. With `--domain` it gets a trusted Let's Encrypt certificate through Caddy (whose admin API is turned off).
  - `--insecure-http` exists for setups behind your own proxy, and the UI shows a red banner whenever it is opened over plain HTTP.
- **Sign-in protection.**
  - Passwords are hashed with scrypt (2^15).
  - Every attempt is counted *before* the hash, so parallel requests can't bypass the limit: 10 per address per 15 minutes, with IPv6 grouped by /64.
  - Only 4 sign-ins are checked at a time, and repeated failures for a username add a growing delay rather than a lockout.
  - Behind a proxy, only the right-most `X-Forwarded-For` entry from a local proxy is trusted.
- **Sessions and pages.**
  - Sessions use HttpOnly, SameSite=Strict (and Secure over HTTPS) cookies, and write requests need a custom header, which blocks CSRF.
  - Pages use a strict Content-Security-Policy, and all text is escaped when rendered.
- **Network isolation.**
  - Clients of one interface cannot open connections to clients of another interface unless you allow it (Networks → (a network) → Settings → Access).
  - VPN clients can never reach the cloud metadata address range (169.254.0.0/16).
  - "Client isolation" also blocks traffic between clients on the same interface.
- **Configs can't be tampered with.**
  - Every value is validated, including everything in a restored backup.
  - Values are forced onto one line when written, so nothing can inject extra lines or hooks into `wg0.conf` or client configs.
  - The restore dialog lists any shell hooks in the backup before you confirm.
- **Secrets on disk.**
  - Data, keys, TLS files and the SQLite WAL are created owner-only (umask 077).
  - The generated admin password is never written to the log, and `--reset-password` takes the new password from the terminal (`--password -`) or the environment, never from the process list.
- **Clients that lose access lose it at once.** Expired or over-limit clients are removed within seconds, also right after a restart. Their share links stop working immediately, and disabling a client revokes its links.
- **Admin access is root access.** Anyone who can sign in effectively has root on the server, because PostUp/PostDown commands run as root. Use a strong password.
- **Treat secrets like passwords.** Backups and QR codes contain private keys.
- **Share links and setup commands** are random 192-bit tokens. Only their hash is stored. One-time links are bound to the first browser by a cookie; setup commands can be used once and only with POST.
- **Two-factor codes** are checked with a one-step clock window, can't be replayed, and recovery codes are stored hashed. The second step does not reset the sign-in rate limit, so codes can't be brute-forced.
- **Single sign-on** uses the authorization-code flow with PKCE and a state cookie (no login CSRF), reads the identity from the provider over TLS, and only lets in verified addresses on the allow-list. Client secrets are never sent back to the browser.
- **Metrics** are off by default. The token is stored hashed and compared in constant time.
- **Known limits.**
  - Node.js and Caddy downloads are verified against checksums from the same HTTPS server (no signature check). Set `WGUI_TARBALL_SHA256` when installing from a tarball.
  - Backups are not encrypted.
  - On firewalld systems the WireGuard interface is placed in the `trusted` zone.

## Troubleshooting

| Symptom | Check |
|---|---|
| Client never shows online | Is `51820/udp` open in the cloud firewall? Is the **endpoint** in Settings the server's public address? |
| Connected but no internet | Networks → (a network) → Settings → Routing & firewall → *Internet interface* must match `ip route show default` (e.g. `eth0`, `ens3`) |
| "Interface is down" banner | `journalctl -u wireguard-ui -n 50` and `systemctl status wg-quick@wg0` |
| Can't reach the UI | Is `51821/tcp` open? With `--domain`, does the DNS point to the server and are ports 80/443 open? |
| Forgot the password | `sudo bash /opt/wireguard-ui/install.sh --reset-password` prints a new one (or add `--password <new>`) |

## Project layout

```
install.sh            one-click installer / updater / uninstaller
server/               Node.js backend (no dependencies)
  index.js            entry point
  vpn.js              settings + client logic, applies the config
  system.js           wg / wg-quick / systemctl integration
  wireguard.js        key generation, config rendering, dump parsing
  collector.js        traffic sampling, sessions, limits & expiry
  updates.js          WireGuard versions, update checks and upgrades
  totp.js             two-factor sign-in codes (RFC 6238)
  sso.js              single sign-on (Google, GitHub, OpenID Connect)
  metrics.js          Prometheus and JSON metrics
  firewall.js         per-client access rules (iptables chain)
  monitor.js          monitoring: settings, who is who, logging
  dns.js              DNS server that forwards and logs lookups
  flows.js            connection log from conntrack events
  monitor-net.js      DNS redirect, encrypted DNS block and address blocks (iptables)
  blocking.js         blocking rules: parsing, which rule wins, firewall rules
  exit.js             internet exit: who goes through it, routing rules, offline fallback
  connect.js          one-line setup commands for Windows, macOS and Linux
  store.js, db.js     SQLite (node:sqlite) schema and queries
  routes.js, app.js   HTTP API and static files
  version.js          version (package.json) and build (git commit, from build.json or git)
  routes-monitor.js   monitoring API and CSV export
  qr.js               QR code generator
  demo.js             simulated WireGuard + demo data
  demo-monitor.js     demo monitoring history
web/                  web UI source: React, TypeScript, Tailwind CSS, shadcn/ui (Vite)
public/               the built web UI that the server serves (from web/, committed)
test/                 node:test unit tests
```

## License

[MIT](LICENSE): free to use, change and share, also commercially. Keep the copyright notice.
