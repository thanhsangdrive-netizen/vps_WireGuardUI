# Build the frontend so the routing page is included in the served assets.
FROM node:22-alpine AS web-build
WORKDIR /src
COPY web/package.json web/package-lock.json ./web/
RUN npm --prefix web ci --no-audit --no-fund
COPY web ./web
COPY public ./public
RUN npm --prefix web run build

FROM node:22-alpine
RUN apk add --no-cache wireguard-tools bash iptables ip6tables iproute2 docker-cli \
 && mkdir -p /var/lib/wireguard-ui /etc/wireguard

WORKDIR /app
COPY package.json ./
COPY server ./server
COPY --from=web-build /src/public ./public

ENV WGUI_DATA_DIR=/var/lib/wireguard-ui \
    WGUI_WG_DIR=/etc/wireguard \
    WGUI_SERVICE_MODE=wg-quick \
    WGUI_PORT=51821

EXPOSE 51820/udp 51821/tcp
VOLUME ["/var/lib/wireguard-ui", "/etc/wireguard"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD sh -c "wget -qO- http://127.0.0.1:$WGUI_PORT/api/auth/me >/dev/null || exit 1"

CMD ["node", "--disable-warning=ExperimentalWarning", "server/index.js"]
