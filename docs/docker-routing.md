# Docker per-router routing

The Docker Routing page creates a profile per WireGuard router. A profile owns a Docker bridge/subnet, a dedicated Linux routing table and source-policy rule. After Setup Firewall/Routing succeeds, containers can be created on that profile's Docker network.

## Required deployment permissions

This feature changes the VPS host routing and firewall and uses the Docker daemon. The UI must run on Linux with NET_ADMIN and access to /var/run/docker.sock. The Docker socket is root-equivalent: protect the UI with a strong admin password, HTTPS and trusted access only.

For Docker Compose, use the host-network profile (stop the existing service first if it is already running):

1. Create .env beside the compose file and set WG_HOST=your.public.ip.or.domain.
2. Stop the existing UI container first with docker compose down (persistent data and WireGuard configs remain in the bind-mounted folders).
3. Persist forwarding: echo net.ipv4.ip_forward=1 | sudo tee /etc/sysctl.d/99-wgui-routing.conf, then run sudo sysctl --system.
4. Start with docker compose -f docker-compose.routing.yml up -d --build.

The routing compose file uses host networking so ip rule and iptables modify the VPS host namespace. It mounts the Docker socket and adds NET_ADMIN. Do not run both compose definitions simultaneously; they use the same service/container name.

## Profile workflow

1. Create the WireGuard interface and peer for the router. Set the interface Table option to off (so wg-quick does not install a default route in the main table). The router peer must have 0.0.0.0/0 in its AllowedIPs so it can carry internet-bound traffic.
2. In Docker Routing, create a profile and choose that WireGuard interface.
3. Assign a unique IPv4 subnet, gateway, bridge, Docker network and routing table.
4. Press Setup Firewall/Routing. This creates/validates the Docker bridge network, adds a connected Docker-subnet route and a default route only to the profile's table, adds a source-based ip rule plus an unreachable fallback guard (so tunnel loss cannot fall through to the VPS WAN), forwarding and masquerade rules.
5. Press Create Docker, choose the profile and fill in container name, image, environment variables and command arguments (JSON array). The container is attached to the profile network.

The manager stores profiles in WGUI_DATA_DIR/honey-routing.json with mode 0600. Setup is idempotent, restores configured profiles when the UI starts, and does not modify the main routing table or wg0. Honeygain email/password are passed as command arguments; Docker administrators can inspect them, so use a trusted VPS and account.

## Important

Use a different subnet, table ID, rule priority, bridge and Docker network name for every profile. Do not overlap the VPS LAN, WireGuard tunnel addresses, or existing Docker networks. The UI validates duplicates within its profiles; check other host networks before applying. Removing profiles/rules is intentionally not automatic in this initial version, to avoid deleting pre-existing host rules.
