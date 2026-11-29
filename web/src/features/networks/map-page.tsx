// Network map: a live left-to-right picture of the VPN.
// Internet → this server → WireGuard interfaces → clients (by group) → LANs routed behind clients
// and internet exits. Wide screens get an SVG diagram (fits the width, zoom and drag to pan, hover
// for details, click to open); phones get an indented tree.

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Cloud, Globe, Laptop, Maximize2, Minus, Plus, Router, Server, Shield, Users, Zap, type LucideIcon,
} from 'lucide-react';
import { t, th } from '@/i18n';
import type { PageProps } from '@/app/routes';
import { useApp } from '@/app/context';
import { useApiQuery } from '@/lib/query';
import { fmtBytes, fmtRate, timeAgo } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { Client, Status } from '@/lib/types';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ErrorState, GroupChip, GroupDot, Page, PageHeader, StatusDot, groupColor } from '@/components/common';
import { clientStatus } from '@/components/client-bits';
import { NetworkTabs, Rates, bareIp, splitList, useInterfaces } from './lib';

// ------------------------------------------------------------------ preferences

interface Prefs { iface: string; group: string; offline: boolean; disabled: boolean }
const PREFS_KEY = 'wgui-map';
function loadPrefs(): Prefs {
  let saved: Partial<Prefs> = {};
  try { saved = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}'); } catch { /* ignore */ }
  return { iface: 'all', group: 'all', offline: true, disabled: false, ...saved };
}
function savePrefs(p: Prefs) {
  try { localStorage.setItem(PREFS_KEY, JSON.stringify(p)); } catch { /* ignore */ }
}

// ------------------------------------------------------------------ text fitting

let measureCtx: CanvasRenderingContext2D | null = null;
let fontFamily = '';
let monoFamily = '';
const widthCache = new Map<string, number>();
function textWidth(s: string, font: string) {
  const k = `${font}|${s}`;
  let w = widthCache.get(k);
  if (w === undefined) {
    if (!measureCtx) {
      measureCtx = document.createElement('canvas').getContext('2d');
      const cs = getComputedStyle(document.body);
      fontFamily = cs.fontFamily || 'sans-serif';
      monoFamily = getComputedStyle(document.documentElement).getPropertyValue('--font-mono') || 'monospace';
    }
    if (!measureCtx) return s.length * 7;
    measureCtx.font = font.replace('$sans', fontFamily).replace('$mono', monoFamily);
    w = measureCtx.measureText(s).width;
    if (widthCache.size > 5000) widthCache.clear();
    widthCache.set(k, w);
  }
  return w;
}
/** Cut text with "…" so it fits `max` pixels. */
function fit(s: string, max: number, font: string) {
  const str = String(s ?? '');
  if (textWidth(str, font) <= max) return str;
  let lo = 0;
  let hi = str.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (textWidth(`${str.slice(0, mid)}…`, font) <= max) lo = mid; else hi = mid - 1;
  }
  return `${str.slice(0, Math.max(1, lo)).trimEnd()}…`;
}
const F_TITLE = '600 13px $sans';
const F_SUB = '400 11.5px $sans';
const F_MONO = '400 11px $mono';

// ------------------------------------------------------------------ layout

const PAD = 20;
const W = { net: 132, srv: 188, ifc: 188, cli: 264, site: 184 };
const NODE_H = 52;
const IFC_H = 64;
const ROW = 62;
const GROUP_HEAD = 26;
const BLOCK_GAP = 30;

type LinkState = 'flow' | 'on' | 'idle' | 'off' | 'disabled';
interface Link { key: string; x1: number; y1: number; x2: number; y2: number; state: LinkState; width: number }
interface Extra { kind: 'lan' | 'exit'; x: number; y: number; h: number; nets?: string[]; users?: number }
interface ClientRow { c: Client; y: number; extras: Extra[] }
interface Block { s: any; y: number; rows: ClientRow[]; heads: { y: number; name: string; color: string | null; n: number }[]; emptyY: number | null; anyClients: boolean }

function layout(ifs: any[], visible: Map<number, Client[]>, all: Client[], avail: number, showHeads: boolean) {
  const anyExtras = [...visible.values()].some((l) => l.some((c) => c.routedIps || c.exit));
  const cols = anyExtras ? 5 : 4;
  const base = PAD * 2 + W.net + W.srv + W.ifc + W.cli + (anyExtras ? W.site : 0);
  const gap = Math.max(36, Math.min(150, (avail - base) / (cols - 1)));
  const X = { net: PAD, srv: 0, ifc: 0, cli: 0, site: 0 };
  X.srv = X.net + W.net + gap;
  X.ifc = X.srv + W.srv + gap;
  X.cli = X.ifc + W.ifc + gap;
  X.site = X.cli + W.cli + gap;
  const width = (anyExtras ? X.site + W.site : X.cli + W.cli) + PAD;

  let y = PAD;
  const blocks: Block[] = ifs.map((s) => {
    const list = visible.get(s.id) || [];
    const top = y;
    const rows: ClientRow[] = [];
    const heads: Block['heads'] = [];
    let lastGroup: string | undefined;
    for (const c of list) {
      const g = c.groupId ? String(c.groupId) : '';
      if (showHeads && g !== lastGroup) {
        heads.push({ y, name: c.groupName || t('No group'), color: c.groupId ? c.groupColor : null, n: list.filter((x) => (x.groupId ? String(x.groupId) : '') === g).length });
        y += GROUP_HEAD;
        lastGroup = g;
      }
      const extras: Extra[] = [];
      const nets = splitList(c.routedIps);
      if (nets.length) extras.push({ kind: 'lan', x: X.site, y: 0, h: 34 + nets.length * 18, nets });
      if (c.exit) extras.push({ kind: 'exit', x: X.site, y: 0, h: NODE_H, users: c.exit.users || 0 });
      const extrasH = extras.reduce((a, e) => a + e.h, 0) + Math.max(0, extras.length - 1) * 8;
      const h = Math.max(ROW, extrasH + 12);
      const rowY = y + (h - NODE_H) / 2;
      let ey = rowY + NODE_H / 2 - extrasH / 2;
      for (const e of extras) { e.y = ey; ey += e.h + 8; }
      rows.push({ c, y: rowY, extras });
      y += h;
    }
    let emptyY: number | null = null;
    if (!list.length) { emptyY = y; y += Math.max(ROW, IFC_H + 8); }
    const bottom = y;
    y += BLOCK_GAP;
    return { s, y: Math.max(top, (top + bottom) / 2 - IFC_H / 2), rows, heads, emptyY, anyClients: all.some((c) => c.interfaceId === s.id) };
  });
  const height = Math.max(y - BLOCK_GAP + PAD, 240);
  const serverY = blocks.length ? (blocks[0].y + blocks[blocks.length - 1].y + IFC_H) / 2 - NODE_H / 2 : height / 2 - NODE_H / 2;
  return { X, width, height, blocks, serverY, anyExtras };
}

// ------------------------------------------------------------------ page

export default function MapPage(_props: PageProps) {
  const app = useApp();
  const status = app.status;
  const ifaces = useInterfaces();
  const groupsQ = useApiQuery<any>('/api/groups');
  const clientsQ = useApiQuery<Client[]>('/api/clients', { refetchInterval: () => (document.hidden ? false : 30_000) });
  const liveQ = useApiQuery<any>('/api/live', { refetchInterval: () => (document.hidden ? false : 4_000) });
  const [prefs, setPrefsState] = useState<Prefs>(loadPrefs);
  const [zoom, setZoom] = useState(1);
  const [compact, setCompact] = useState(false);
  const setPrefs = (patch: Partial<Prefs>) => setPrefsState((p) => { const n = { ...p, ...patch }; savePrefs(n); return n; });

  // Live speeds and states every few seconds on top of the full client list
  const clients = useMemo(() => {
    const byId = new Map<number, any>((liveQ.data?.clients || []).map((x: any) => [x.id, x]));
    return (clientsQ.data || []).map((c): Client => {
      const l = byId.get(c.id);
      return l ? { ...c, online: l.online, downRate: l.downRate, upRate: l.upRate, lastHandshake: l.handshake ?? c.lastHandshake, endpoint: l.endpoint ?? c.endpoint } : c;
    });
  }, [clientsQ.data, liveQ.data]);

  const ifs = ifaces.data || [];
  const groups: any[] = groupsQ.data?.groups || [];
  const ifaceFilter = ifs.some((s) => String(s.id) === String(prefs.iface)) ? prefs.iface : 'all';
  const groupFilter = prefs.group === 'none' || groups.some((g) => String(g.id) === String(prefs.group)) ? prefs.group : 'all';
  const shownIfaces = ifs.filter((s) => ifaceFilter === 'all' || String(s.id) === ifaceFilter);

  const visible = useMemo(() => {
    const m = new Map<number, Client[]>();
    for (const s of ifs) {
      m.set(s.id, clients
        .filter((c) => c.interfaceId === s.id)
        .filter((c) => prefs.disabled || c.enabled)
        .filter((c) => prefs.offline || c.online || !c.enabled)
        .filter((c) => groupFilter === 'all' || (groupFilter === 'none' ? !c.groupId : String(c.groupId) === groupFilter))
        .sort((a, b) => (Number(!a.groupId) - Number(!b.groupId)) || String(a.groupName || '').localeCompare(String(b.groupName || '')) || (Number(b.online) - Number(a.online)) || a.name.localeCompare(b.name)));
    }
    return m;
  }, [ifs, clients, prefs.disabled, prefs.offline, groupFilter]);

  const loading = !ifaces.data || !clientsQ.data || !status;
  const error = ifaces.error || clientsQ.error;
  const siteCount = clients.reduce((a, c) => a + splitList(c.routedIps).length, 0);
  const totalDown = clients.reduce((a, c) => a + (c.downRate || 0), 0);
  const totalUp = clients.reduce((a, c) => a + (c.upRate || 0), 0);
  const onlineN = clients.filter((c) => c.online).length;

  return (
    <Page>
      <PageHeader
        title={t('Network map')}
        description={t('How your networks and devices are wired up right now, live.')}
        actions={<Button variant="outline" asChild><a href="#/clients"><Users />{t('Clients')}</a></Button>}
      />
      <NetworkTabs active="map" count={ifaces.data ? ifs.length : undefined} />

      {error ? <ErrorState error={error} onRetry={() => { ifaces.refetch(); clientsQ.refetch(); }} /> : (
        <>
          <div className="flex flex-wrap gap-2" aria-live="polite">
            {loading ? [0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-8 w-28 rounded-full" />) : (
              <>
                <SummaryChip icon={Shield}>{ifs.length === 1 ? th('{n} interface', { n: <strong>{ifs.length}</strong> }) : th('{n} interfaces', { n: <strong>{ifs.length}</strong> })}</SummaryChip>
                <SummaryChip icon={Users}>{clients.length === 1 ? th('{n} client', { n: <strong>{clients.length}</strong> }) : th('{n} clients', { n: <strong>{clients.length}</strong> })}</SummaryChip>
                <SummaryChip dot>{th('{n} online', { n: <strong>{onlineN}</strong> })}</SummaryChip>
                <SummaryChip icon={Globe}>{siteCount === 1 ? th('{n} site network', { n: <strong>{siteCount}</strong> }) : th('{n} site networks', { n: <strong>{siteCount}</strong> })}</SummaryChip>
                <SummaryChip icon={Zap}><Rates down={totalDown} up={totalUp} /></SummaryChip>
              </>
            )}
          </div>

          <Card className="gap-0 py-0 shadow-card">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-3 border-b px-4 py-3">
              {ifs.length > 1 && (
                <Select value={ifaceFilter} onValueChange={(v) => setPrefs({ iface: v })}>
                  <SelectTrigger size="sm" aria-label={t('Network')} className="min-w-36"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">{t('All networks')}</SelectItem>
                    {ifs.map((s) => <SelectItem key={s.id} value={String(s.id)}>{s.iface}</SelectItem>)}
                  </SelectContent>
                </Select>
              )}
              {groups.length > 0 && (
                <Select value={groupFilter} onValueChange={(v) => setPrefs({ group: v })}>
                  <SelectTrigger size="sm" aria-label={t('Group')} className="min-w-36"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">{t('All groups')}</SelectItem>
                    {groups.map((g) => <SelectItem key={g.id} value={String(g.id)}><GroupDot color={g.color} />{g.name}</SelectItem>)}
                    <SelectItem value="none">{t('No group')}</SelectItem>
                  </SelectContent>
                </Select>
              )}
              <label className="inline-flex items-center gap-2 text-sm text-muted-foreground">
                <Switch checked={prefs.offline} onCheckedChange={(v) => setPrefs({ offline: v })} />{t('Offline')}
              </label>
              <label className="inline-flex items-center gap-2 text-sm text-muted-foreground">
                <Switch checked={prefs.disabled} onCheckedChange={(v) => setPrefs({ disabled: v })} />{t('Disabled')}
              </label>
              {!loading && !compact && <ZoomControls zoom={zoom} setZoom={setZoom} />}
            </div>

            {loading ? (
              <div className="p-6"><Skeleton className="h-[420px] w-full rounded-lg" /></div>
            ) : (
              <MapView zoom={zoom} setZoom={setZoom} onCompact={setCompact} status={status!} ifs={ifs} shownIfaces={shownIfaces} visible={visible} clients={clients} totalDown={totalDown} totalUp={totalUp} />
            )}

            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t px-4 py-3 text-xs text-muted-foreground">
              {!compact && (
                <>
                  <LegendLine state="flow" label={t('Traffic flowing')} />
                  <LegendLine state="on" label={t('Connected')} />
                  <LegendLine state="off" label={t('Offline')} />
                </>
              )}
              <span className="inline-flex items-center gap-1.5"><span className="h-3 w-4 rounded-[3px] border border-dashed border-muted-foreground/60 bg-muted" aria-hidden />{t('Network behind client')}</span>
              <span className="inline-flex items-center gap-1.5"><Globe className="size-3.5" aria-hidden />{t('Internet exit')}</span>
            </div>
          </Card>
        </>
      )}
    </Page>
  );
}

function ZoomControls({ zoom, setZoom }: { zoom: number; setZoom: (z: number) => void }) {
  return (
    <div className="ml-auto flex items-center gap-0.5 rounded-lg border bg-background p-0.5">
      <Button variant="ghost" size="icon-sm" className="size-7" aria-label={t('Zoom out')} title={t('Zoom out')} disabled={zoom <= 0.5} onClick={() => setZoom(Math.max(0.5, +(zoom - 0.25).toFixed(2)))}><Minus /></Button>
      <span className="min-w-11 text-center text-xs font-medium tabular-nums text-muted-foreground" aria-live="polite">{Math.round(zoom * 100)}%</span>
      <Button variant="ghost" size="icon-sm" className="size-7" aria-label={t('Zoom in')} title={t('Zoom in')} disabled={zoom >= 2.5} onClick={() => setZoom(Math.min(2.5, +(zoom + 0.25).toFixed(2)))}><Plus /></Button>
      <Button variant="ghost" size="icon-sm" className="size-7" aria-label={t('Fit to width')} title={t('Fit to width')} disabled={zoom === 1} onClick={() => setZoom(1)}><Maximize2 /></Button>
    </div>
  );
}

function SummaryChip({ icon: Icon, dot, children }: { icon?: LucideIcon; dot?: boolean; children: ReactNode }) {
  return (
    <span className="inline-flex h-8 items-center gap-2 rounded-full border bg-card px-3 text-sm text-muted-foreground shadow-card [&_strong]:font-semibold [&_strong]:text-foreground [&_strong]:tabular-nums">
      {Icon && <Icon className="size-3.5" aria-hidden />}
      {dot && <StatusDot online />}
      {children}
    </span>
  );
}

function LegendLine({ state, label }: { state: LinkState; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <svg width="22" height="8" aria-hidden className="overflow-visible">
        <line x1="1" y1="4" x2="21" y2="4" {...linkStyle(state, 2)} strokeLinecap="round" />
      </svg>
      {label}
    </span>
  );
}

function linkStyle(state: LinkState, width: number) {
  switch (state) {
    case 'flow': return { stroke: 'var(--online)', strokeWidth: width, strokeOpacity: 0.85 };
    case 'on': return { stroke: 'var(--muted-foreground)', strokeWidth: width, strokeOpacity: 0.6 };
    case 'idle': return { stroke: 'var(--muted-foreground)', strokeWidth: width, strokeOpacity: 0.32 };
    case 'off': return { stroke: 'var(--neutral-dot)', strokeWidth: width, strokeDasharray: '4 4' };
    default: return { stroke: 'var(--neutral-dot)', strokeWidth: width, strokeDasharray: '1 5', strokeOpacity: 0.7 };
  }
}

// ------------------------------------------------------------------ the map

interface Hover { key: string; content: ReactNode; rect: DOMRect }

function MapView({ zoom, setZoom, onCompact, status, ifs, shownIfaces, visible, clients, totalDown, totalUp }: {
  zoom: number;
  setZoom: (z: number) => void;
  onCompact: (c: boolean) => void;
  status: Status;
  ifs: any[];
  shownIfaces: any[];
  visible: Map<number, Client[]>;
  clients: Client[];
  totalDown: number;
  totalUp: number;
}) {
  const outerRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [avail, setAvail] = useState(0);
  const [hover, setHover] = useState<Hover | null>(null);
  const reduceMotion = useMemo(() => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches, []);

  useLayoutEffect(() => {
    const el = outerRef.current;
    if (!el) return;
    setAvail(el.clientWidth);
    const ro = new ResizeObserver(() => setAvail((w) => (Math.abs(el.clientWidth - w) > 4 ? el.clientWidth : w)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const st = (id: number) => status.interfaces.find((i) => i.id === id) || ({} as any);
  const hosts = [...new Set(ifs.map((s) => s.host).filter(Boolean))] as string[];
  const compact = avail > 0 && avail < 640;
  useEffect(() => { onCompact(compact); }, [compact]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div ref={outerRef} className="relative">
      {avail === 0 ? <div className="h-[420px]" /> : compact ? (
        <TreeView status={status} hosts={hosts} shownIfaces={shownIfaces} visible={visible} clients={clients} st={st} />
      ) : (
        <Diagram
          avail={avail}
          zoom={zoom}
          scrollRef={scrollRef}
          outerRef={outerRef}
          status={status}
          ifs={ifs}
          shownIfaces={shownIfaces}
          visible={visible}
          clients={clients}
          hosts={hosts}
          totalDown={totalDown}
          totalUp={totalUp}
          st={st}
          reduceMotion={reduceMotion}
          setHover={setHover}
        />
      )}
      {hover && !compact && <HoverCard hover={hover} outer={outerRef.current} />}
    </div>
  );
}

function HoverCard({ hover, outer }: { hover: Hover; outer: HTMLDivElement | null }) {
  if (!outer) return null;
  const o = outer.getBoundingClientRect();
  const r = hover.rect;
  const CARD_W = 272;
  let left = r.right - o.left + 10;
  if (left + CARD_W > o.width - 8) left = r.left - o.left - CARD_W - 10;
  if (left < 8) left = Math.max(8, Math.min(o.width - CARD_W - 8, r.left - o.left));
  const below = r.top - o.top < o.height / 2;
  const style: React.CSSProperties = below
    ? { left, top: Math.max(8, r.top - o.top) }
    : { left, bottom: Math.max(8, o.bottom - r.bottom) };
  return (
    <div
      role="tooltip"
      className="pointer-events-none absolute z-20 w-[272px] rounded-lg border bg-popover p-3 text-popover-foreground shadow-lg animate-in fade-in-0 zoom-in-95"
      style={style}
    >
      {hover.content}
    </div>
  );
}

function TipTitle({ children }: { children: ReactNode }) {
  return <div className="mb-2 truncate text-sm font-semibold">{children}</div>;
}
function TipRow({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-0.5 text-xs">
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <span className="min-w-0 truncate text-right font-medium tabular-nums">{children}</span>
    </div>
  );
}

function Diagram({
  avail, zoom, scrollRef, outerRef, status, ifs, shownIfaces, visible, clients, hosts, totalDown, totalUp, st, reduceMotion, setHover,
}: {
  avail: number;
  zoom: number;
  scrollRef: React.RefObject<HTMLDivElement | null>;
  outerRef: React.RefObject<HTMLDivElement | null>;
  status: Status;
  ifs: any[];
  shownIfaces: any[];
  visible: Map<number, Client[]>;
  clients: Client[];
  hosts: string[];
  totalDown: number;
  totalUp: number;
  st: (id: number) => any;
  reduceMotion: boolean;
  setHover: (h: Hover | null) => void;
}) {
  const showHeads = shownIfaces.some((s) => (visible.get(s.id) || []).some((c) => c.groupId));
  const L = useMemo(
    () => layout(shownIfaces, visible, clients, avail - 2, showHeads),
    [shownIfaces, visible, clients, avail, showHeads],
  );
  const { X, width, height, blocks, serverY } = L;
  const sys = status.system;
  const wan = [...new Set(ifs.map((s) => s.wanIface).filter(Boolean))].join(', ') || 'eth0';

  // Drag the map to pan when zoomed in
  const drag = useRef<{ x: number; y: number; left: number; top: number; moved: boolean } | null>(null);
  const onPointerDown = (e: React.PointerEvent) => {
    const el = scrollRef.current;
    if (!el || e.button !== 0 || (el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight)) return;
    drag.current = { x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop, moved: false };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    const el = scrollRef.current;
    if (!d || !el) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (!d.moved && Math.abs(dx) < 4 && Math.abs(dy) < 4) return;
    if (!d.moved) { d.moved = true; el.setPointerCapture(e.pointerId); setHover(null); }
    el.scrollLeft = d.left - dx;
    el.scrollTop = d.top - dy;
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (d?.moved) {
      scrollRef.current?.releasePointerCapture(e.pointerId);
      // Swallow the click that ends a drag so it does not open a node
      const stop = (ev: Event) => { ev.preventDefault(); ev.stopPropagation(); };
      window.addEventListener('click', stop, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', stop, { capture: true }), 50);
    }
  };

  const tip = (key: string, content: ReactNode) => ({
    onPointerEnter: (e: React.PointerEvent<SVGElement>) => { if (!drag.current?.moved) setHover({ key, content, rect: (e.currentTarget as SVGGraphicsElement).getBoundingClientRect() }); },
    onPointerLeave: () => setHover(null),
    onFocus: (e: React.FocusEvent<SVGElement>) => setHover({ key, content, rect: (e.currentTarget as SVGGraphicsElement).getBoundingClientRect() }),
    onBlur: () => setHover(null),
  });
  useEffect(() => { setHover(null); }, [zoom, avail]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------------------------------------------------------------- build links and nodes
  const links: Link[] = [];
  const mid = (y: number, h = NODE_H) => y + h / 2;
  links.push({ key: 'net-srv', x1: X.net + W.net, y1: mid(serverY), x2: X.srv, y2: mid(serverY), state: totalDown + totalUp > 1024 ? 'flow' : 'on', width: 2.5 });
  for (const b of blocks) {
    const ist = st(b.s.id);
    const ifaceOnline = b.rows.some((r) => r.c.online);
    links.push({ key: `srv-${b.s.id}`, x1: X.srv + W.srv, y1: mid(serverY), x2: X.ifc, y2: mid(b.y, IFC_H), state: ist.up ? (ifaceOnline ? 'on' : 'idle') : 'off', width: 2 });
    for (const r of b.rows) {
      const c = r.c;
      const rate = (c.downRate || 0) + (c.upRate || 0);
      const state: LinkState = !c.enabled ? 'disabled' : c.online ? (rate > 1024 ? 'flow' : 'on') : 'off';
      const w = c.online ? Math.min(4, 1.5 + Math.log10(1 + rate / 10240)) : 1.5;
      links.push({ key: `ifc-${c.id}`, x1: X.ifc + W.ifc, y1: mid(b.y, IFC_H), x2: X.cli, y2: mid(r.y), state, width: w });
      for (const e of r.extras) {
        const es: LinkState = !c.enabled ? 'disabled' : c.online ? (e.kind === 'exit' && rate > 1024 ? 'flow' : 'on') : 'off';
        links.push({ key: `x-${c.id}-${e.kind}`, x1: X.cli + W.cli, y1: mid(r.y), x2: e.x, y2: e.y + e.h / 2, state: es, width: 1.5 });
      }
    }
  }

  // 100% = the whole map fits the width; zooming in makes it scroll sideways
  const scale = Math.min(1, (avail - 2) / width) * zoom;
  const w = Math.round(width * scale);
  const h = Math.round(height * scale);
  const zoomed = zoom > 1;
  // Zooming keeps the middle of the view where it was
  const center = useRef({ x: 0.5, y: 0.5 });
  const onScroll = () => {
    const el = scrollRef.current;
    if (!el || !zoomed) return;
    center.current = { x: (el.scrollLeft + el.clientWidth / 2) / el.scrollWidth, y: (el.scrollTop + el.clientHeight / 2) / el.scrollHeight };
  };
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (!zoomed) { el.scrollTo({ left: 0, top: 0 }); center.current = { x: 0.5, y: 0.5 }; return; }
    el.scrollLeft = center.current.x * el.scrollWidth - el.clientWidth / 2;
    el.scrollTop = center.current.y * el.scrollHeight - el.clientHeight / 2;
  }, [w, h, zoomed, scrollRef]);

  return (
    <>
      <div
        ref={scrollRef}
        className={cn('scroll-thin', zoomed ? 'max-h-[72vh] overflow-auto' : 'overflow-x-auto overflow-y-hidden', w > avail && 'cursor-grab active:cursor-grabbing')}
        onScroll={onScroll}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => { drag.current = null; }}
      >
        <svg
          width={w}
          height={h}
          viewBox={`0 0 ${width} ${height}`}
          role="group"
          aria-label={t('Network map: {interfaces} interfaces, {clients} clients, {online} online', { interfaces: ifs.length, clients: clients.length, online: status.clients.online })}
          className={cn('block select-none', w < avail && 'mx-auto')}
          style={{ touchAction: 'pan-y' }}
        >
          <defs>
            <pattern id="map-dots" width="20" height="20" patternUnits="userSpaceOnUse">
              <circle cx="1" cy="1" r="1" fill="var(--border)" />
            </pattern>
            <filter id="map-shadow" x="-10%" y="-20%" width="120%" height="160%">
              <feDropShadow dx="0" dy="1" stdDeviation="1.2" style={{ floodColor: 'var(--foreground)', floodOpacity: 0.07 }} />
            </filter>
          </defs>
          <rect width={width} height={height} fill="url(#map-dots)" />

          <g fill="none">
            {links.map((l) => <MapLink key={l.key} l={l} reduceMotion={reduceMotion} />)}
          </g>

          {/* Internet */}
          <NodeShell x={X.net} y={serverY} w={W.net} h={NODE_H} label="Internet" {...tip('net', (
            <>
              <TipTitle>Internet</TipTitle>
              <TipRow label={t('Outgoing interface')}><span className="font-mono">{wan}</span></TipRow>
              <TipRow label={t('VPN traffic now')}><Rates down={totalDown} up={totalUp} /></TipRow>
            </>
          ))}>
            <IconTile icon={Cloud} h={NODE_H} />
            <NodeText w={W.net} h={NODE_H} title="Internet" sub={t('NAT via {iface}', { iface: wan })} />
          </NodeShell>

          {/* This server */}
          <NodeShell x={X.srv} y={serverY} w={W.srv} h={NODE_H} href="#/networks" label={sys?.hostname || t('Server')} {...tip('srv', (
            <>
              <TipTitle>{sys?.hostname}</TipTitle>
              <TipRow label={t('Public address')}>{hosts.join(', ') || t('Not set')}</TipRow>
              <TipRow label={t('Interfaces')}>{ifs.length}</TipRow>
              <TipRow label={t('Clients online')}>{status.clients.online}/{status.clients.enabled ?? status.clients.total}</TipRow>
            </>
          ))}>
            <IconTile icon={Server} h={NODE_H} tone="brand" />
            <NodeText w={W.srv} h={NODE_H} title={sys?.hostname || ''} sub={hosts.length ? hosts.join(', ') : t('endpoint not set')} subTone={hosts.length ? undefined : 'warning'} />
          </NodeShell>

          {blocks.map((b) => {
            const s = b.s;
            const ist = st(s.id);
            const up = !!ist.up;
            return (
              <g key={s.id}>
                <NodeShell x={X.ifc} y={b.y} w={W.ifc} h={IFC_H} href={`#/networks/${s.id}`} label={s.iface} tone={up ? undefined : 'danger'} {...tip(`ifc-${s.id}`, (
                  <>
                    <TipTitle>{s.iface} ({up ? t('running') : t('down')})</TipTitle>
                    <TipRow label={t('Port')}><span className="font-mono">{s.port}/udp</span></TipRow>
                    <TipRow label={t('Subnet')}><span className="font-mono">{s.network}</span></TipRow>
                    {s.network6 && <TipRow label="IPv6"><span className="font-mono">{s.network6}</span></TipRow>}
                    <TipRow label={t('Clients online')}>{ist.online ?? 0}/{ist.clients ?? 0}</TipRow>
                  </>
                ))}>
                  <IconTile icon={Shield} h={IFC_H} tone={up ? 'brand' : 'danger'} />
                  <text x={50} y={21} className="fill-foreground text-[13px] font-semibold">{fit(s.iface, W.ifc - 50 - 60, F_TITLE)}</text>
                  <text x={W.ifc - 12} y={21} textAnchor="end" className="fill-muted-foreground font-mono text-[11px]">:{s.port}</text>
                  <text x={50} y={37} className="fill-muted-foreground font-mono text-[11px]">{fit(`${s.network}${s.network6 ? ' + IPv6' : ''}`, W.ifc - 62, F_MONO)}</text>
                  <StatusMark x={54} y={50} tone={up ? 'online' : 'problem'} reduceMotion={reduceMotion} />
                  <text x={62} y={53.5} className={cn('text-[11.5px]', up ? 'fill-foreground' : 'fill-danger')}>
                    {fit(up ? `${t('Running')} · ${t('{n}/{total} online', { n: ist.online ?? 0, total: ist.clients ?? 0 })}` : t('Down'), W.ifc - 74, F_SUB)}
                  </text>
                </NodeShell>

                {b.heads.map((g, i) => (
                  <g key={i} transform={`translate(${X.cli},${g.y})`}>
                    <circle cx={5} cy={13} r={4} style={{ fill: g.color ? groupColor(g.color) : 'var(--neutral-dot)' }} />
                    <text x={15} y={17} className="fill-muted-foreground text-[11.5px] font-medium">
                      {fit(g.name, W.cli - 50, '500 11.5px $sans')}<tspan className="fill-muted-foreground/70"> · {g.n}</tspan>
                    </text>
                  </g>
                ))}

                {b.emptyY !== null && (
                  <text x={X.cli} y={mid(b.y, IFC_H) + 4} className="fill-muted-foreground text-[12.5px] italic">
                    {b.anyClients ? t('No clients match the filters') : t('No clients on this interface yet')}
                  </text>
                )}

                {b.rows.map((r) => <ClientNode key={r.c.id} r={r} X={X} reduceMotion={reduceMotion} tip={tip} />)}
              </g>
            );
          })}
        </svg>
      </div>
      <div className="px-4 pb-3 text-xs text-muted-foreground">
        {w > avail ? t('Drag or scroll sideways to see the whole map · click a node to open it') : t('Hover a node for details · click it to open')}
      </div>
    </>
  );
}

function MapLink({ l, reduceMotion }: { l: Link; reduceMotion: boolean }) {
  const mx = (l.x1 + l.x2) / 2;
  const d = `M${l.x1},${l.y1} C${mx},${l.y1} ${mx},${l.y2} ${l.x2},${l.y2}`;
  if (l.state !== 'flow') return <path d={d} {...linkStyle(l.state, l.width)} strokeLinecap="round" />;
  return (
    <g>
      <path d={d} stroke="var(--online)" strokeOpacity={0.28} strokeWidth={l.width + 1} strokeLinecap="round" />
      <path d={d} stroke="var(--online)" strokeWidth={Math.max(1.5, l.width - 0.5)} strokeLinecap="round" strokeDasharray="2 9">
        {!reduceMotion && <animate attributeName="stroke-dashoffset" from="22" to="0" dur="1s" repeatCount="indefinite" />}
      </path>
    </g>
  );
}

function NodeShell({ x, y, w, h, href, label, tone, dim, children, ...events }: {
  x: number; y: number; w: number; h: number; href?: string; label: string; tone?: 'danger'; dim?: boolean; children: ReactNode;
  onPointerEnter?: (e: React.PointerEvent<SVGElement>) => void;
  onPointerLeave?: () => void;
  onFocus?: (e: React.FocusEvent<SVGElement>) => void;
  onBlur?: () => void;
}) {
  const body = (
    <>
      <rect
        width={w}
        height={h}
        rx={12}
        filter="url(#map-shadow)"
        className={cn('fill-card transition-[stroke]', tone === 'danger' ? 'stroke-danger-border' : 'stroke-border', href && 'group-hover/node:stroke-foreground/35 group-focus-visible/node:stroke-ring')}
        strokeWidth={1}
      />
      {children}
    </>
  );
  const gProps = { transform: `translate(${x},${y})`, opacity: dim ? 0.55 : 1 };
  if (href) {
    return (
      <a href={href} aria-label={label} className="group/node cursor-pointer outline-none" {...(events as any)}>
        <g {...gProps}>{body}</g>
      </a>
    );
  }
  return <g {...gProps} {...events} tabIndex={0} aria-label={label} className="outline-none">{body}</g>;
}

function IconTile({ icon: Icon, h, tone, color }: { icon: LucideIcon; h: number; tone?: 'brand' | 'danger'; color?: string }) {
  const y = (h - 30) / 2;
  const c = color || (tone === 'brand' ? 'var(--brand-text)' : tone === 'danger' ? 'var(--danger)' : 'var(--muted-foreground)');
  const bg = tone === 'brand' ? 'var(--brand-soft)' : tone === 'danger' ? 'var(--danger-soft)' : color ? color : 'var(--muted)';
  return (
    <>
      <rect x={10} y={y} width={30} height={30} rx={8} style={{ fill: bg, fillOpacity: color ? 0.14 : 1 }} />
      <Icon x={17} y={y + 7} width={16} height={16} strokeWidth={2} style={{ color: c }} aria-hidden />
    </>
  );
}

function NodeText({ w, h, title, sub, subTone }: { w: number; h: number; title: string; sub: string; subTone?: 'warning' }) {
  return (
    <>
      <text x={50} y={h / 2 - 3} className="fill-foreground text-[13px] font-semibold">{fit(title, w - 60, F_TITLE)}</text>
      <text x={50} y={h / 2 + 13} className={cn('text-[11.5px]', subTone === 'warning' ? 'fill-warning' : 'fill-muted-foreground')}>{fit(sub, w - 60, F_SUB)}</text>
    </>
  );
}

function StatusMark({ x, y, tone, reduceMotion }: { x: number; y: number; tone: 'online' | 'offline' | 'disabled' | 'problem'; reduceMotion: boolean }) {
  if (tone === 'online') {
    return (
      <g>
        {!reduceMotion && (
          <circle cx={x} cy={y} r={3.5} fill="var(--online)">
            <animate attributeName="r" values="3.5;8;8" keyTimes="0;0.8;1" dur="2s" repeatCount="indefinite" />
            <animate attributeName="opacity" values="0.5;0;0" keyTimes="0;0.8;1" dur="2s" repeatCount="indefinite" />
          </circle>
        )}
        <circle cx={x} cy={y} r={3.5} fill="var(--online)" />
      </g>
    );
  }
  if (tone === 'problem') return <circle cx={x} cy={y} r={3.5} fill="var(--danger)" />;
  if (tone === 'disabled') return <circle cx={x} cy={y} r={3.5} fill="var(--neutral-dot)" />;
  return <circle cx={x} cy={y} r={3} fill="none" stroke="var(--neutral-dot)" strokeWidth={1.5} />;
}

function clientIcon(c: Client): LucideIcon {
  if (c.routedIps) return Router;
  if (c.groupKind === 'machines') return Server;
  return Laptop;
}

function clientLine(c: Client) {
  const s = clientStatus(c);
  if (s.tone === 'online') return `${s.label} · ↓${fmtRate(c.downRate || 0)} ↑${fmtRate(c.upRate || 0)}`;
  if (s.tone === 'offline' && c.lastHandshake) return `${s.label} · ${t('seen {time}', { time: timeAgo(c.lastHandshake) })}`;
  return s.label;
}

function ClientNode({ r, X, reduceMotion, tip }: {
  r: ClientRow;
  X: { cli: number; site: number };
  reduceMotion: boolean;
  tip: (key: string, content: ReactNode) => Record<string, any>;
}) {
  const c = r.c;
  const s = clientStatus(c);
  const color = c.groupId ? groupColor(c.groupColor) : undefined;
  const addr = bareIp(c.address);
  const addrW = textWidth(addr, F_MONO);
  const content = (
    <>
      <TipTitle>{c.name}</TipTitle>
      {c.groupName && <div className="mb-2"><GroupChip name={c.groupName} color={c.groupColor} small /></div>}
      <TipRow label={t('VPN address')}><span className="font-mono">{addr}</span></TipRow>
      <TipRow label={t('Status')}>
        <span className="inline-flex items-center gap-1.5"><StatusDot online={s.tone === 'online'} tone={s.tone === 'problem' ? 'danger' : undefined} pulse={false} />{s.label}</span>
      </TipRow>
      {s.tone === 'offline' && c.lastHandshake && <TipRow label={t('Last seen')}>{timeAgo(c.lastHandshake)}</TipRow>}
      {c.endpoint && <TipRow label={t('From')}><span className="font-mono">{String(c.endpoint).replace(/:\d+$/, '')}</span></TipRow>}
      {c.online && (
        <>
          <TipRow label={<span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-sm bg-chart-down" />{t('Download')}</span>}>{fmtRate(c.downRate || 0)}</TipRow>
          <TipRow label={<span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-sm bg-chart-up" />{t('Upload')}</span>}>{fmtRate(c.upRate || 0)}</TipRow>
        </>
      )}
      {c.routedIps && <TipRow label={t('Network behind client')}><span className="font-mono">{c.routedIps}</span></TipRow>}
      {c.exit && <div className="mt-1.5 text-xs text-muted-foreground">{t('Internet exit: {n} devices go out through it', { n: c.exit.users || 0 })}</div>}
      {c.exitVia && <div className="mt-1.5 text-xs text-muted-foreground">{t('Goes out to the internet through {name}', { name: c.exitVia.name })}</div>}
      <div className="mt-2 border-t pt-2"><TipRow label={t('Total transfer')}>{fmtBytes((c.totalDown || 0) + (c.totalUp || 0))}</TipRow></div>
    </>
  );
  return (
    <>
      <NodeShell x={X.cli} y={r.y} w={W.cli} h={NODE_H} href={`#/clients/${c.id}`} label={c.name} dim={!c.enabled} {...tip(`cli-${c.id}`, content)}>
        {color && <rect x={0} y={10} width={3} height={NODE_H - 20} rx={1.5} style={{ fill: color }} />}
        <IconTile icon={clientIcon(c)} h={NODE_H} color={color} />
        <text x={50} y={22} className="fill-foreground text-[13px] font-semibold">{fit(c.name, W.cli - 50 - addrW - 22, F_TITLE)}</text>
        <text x={W.cli - 12} y={22} textAnchor="end" className="fill-muted-foreground font-mono text-[11px]">{addr}</text>
        <StatusMark x={54} y={35} tone={s.tone} reduceMotion={reduceMotion} />
        <text x={62} y={38.5} className={cn('text-[11.5px]', s.tone === 'online' ? 'fill-foreground' : s.tone === 'problem' ? 'fill-danger' : 'fill-muted-foreground')}>
          {fit(clientLine(c), W.cli - 74 - (c.exit || c.exitVia ? 18 : 0), F_SUB)}
        </text>
        {(c.exit || c.exitVia) && (
          <Globe x={W.cli - 26} y={29} width={13} height={13} strokeWidth={2} style={{ color: 'var(--muted-foreground)' }} aria-hidden />
        )}
      </NodeShell>
      {r.extras.map((e) => (e.kind === 'lan' ? (
        <g key="lan" transform={`translate(${e.x},${e.y})`}>
          <rect width={W.site} height={e.h} rx={10} className="fill-muted/60 stroke-muted-foreground/45" strokeDasharray="4 3" strokeWidth={1} />
          <Globe x={10} y={10} width={14} height={14} strokeWidth={2} style={{ color: 'var(--muted-foreground)' }} aria-hidden />
          <text x={30} y={21.5} className="fill-muted-foreground text-[11px] font-medium">{fit(t('LAN behind {name}', { name: c.name }), W.site - 40, '500 11px $sans')}</text>
          {e.nets!.map((n, i) => (
            <text key={n} x={12} y={44 + i * 18} className="fill-foreground font-mono text-[12px]">{n}</text>
          ))}
        </g>
      ) : (
        <g key="exit" transform={`translate(${e.x},${e.y})`}>
          <rect width={W.site} height={e.h} rx={10} className="fill-muted/60 stroke-muted-foreground/45" strokeDasharray="4 3" strokeWidth={1} />
          <IconTile icon={Globe} h={e.h} />
          <NodeText w={W.site} h={e.h} title={t('Internet exit')} sub={e.users === 1 ? t('Used by {n} device', { n: e.users }) : t('Used by {n} devices', { n: e.users ?? 0 })} />
        </g>
      )))}
    </>
  );
}

// ------------------------------------------------------------------ phones: tree

function TreeView({ status, hosts, shownIfaces, visible, st }: {
  status: Status;
  hosts: string[];
  shownIfaces: any[];
  visible: Map<number, Client[]>;
  clients: Client[];
  st: (id: number) => any;
}) {
  const showHeads = shownIfaces.some((s) => (visible.get(s.id) || []).some((c) => c.groupId));
  const groupKey = (c: Client) => (c.groupId ? String(c.groupId) : '');
  return (
    <div className="grid gap-3 p-4">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border bg-muted/40 px-3 py-2.5 text-sm">
        <Cloud className="size-4 text-muted-foreground" aria-hidden />
        <strong className="font-semibold">Internet</strong>
        <span className="text-muted-foreground" aria-hidden>→</span>
        <Server className="size-4 text-brand-text" aria-hidden />
        <strong className="min-w-0 truncate font-semibold">{status.system?.hostname}</strong>
        <span className="w-full truncate pl-6 text-xs text-muted-foreground">{hosts.join(', ') || t('endpoint not set')}</span>
      </div>
      <ul className="grid gap-3">
        {shownIfaces.map((s) => {
          const ist = st(s.id);
          const list = visible.get(s.id) || [];
          return (
            <li key={s.id} className="overflow-hidden rounded-lg border">
              <a href={`#/networks/${s.id}`} className="flex items-center gap-2.5 border-b bg-muted/30 px-3 py-2.5 hover:bg-muted/60">
                <Shield className={cn('size-4 shrink-0', ist.up ? 'text-brand-text' : 'text-danger')} aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2">
                    <strong className="font-semibold">{s.iface}</strong>
                    <span className={cn('inline-flex items-center gap-1.5 text-xs', ist.up ? 'text-foreground' : 'text-danger')}>
                      <StatusDot online={!!ist.up} tone={ist.up ? undefined : 'danger'} />{ist.up ? t('Running') : t('Down')}
                    </span>
                  </span>
                  <span className="block truncate font-mono text-xs text-muted-foreground">
                    {s.network} · :{s.port} · {t('{n}/{total} online', { n: ist.online ?? 0, total: ist.clients ?? 0 })}
                  </span>
                </span>
              </a>
              {list.length ? (
                <ul className="divide-y">
                  {list.map((c, n) => {
                    const cs = clientStatus(c);
                    const nets = splitList(c.routedIps);
                    const head = showHeads && (n === 0 || groupKey(list[n - 1]) !== groupKey(c));
                    return (
                      <li key={c.id}>
                        {head && (
                          <div className="flex items-center gap-1.5 bg-muted/30 px-3 py-1.5 text-xs font-medium text-muted-foreground">
                            {c.groupId ? <GroupDot color={c.groupColor} /> : <span className="size-2 rounded-full bg-neutral-dot" aria-hidden />}
                            {c.groupName || t('No group')}
                            <span className="text-muted-foreground/70">· {list.filter((x) => groupKey(x) === groupKey(c)).length}</span>
                          </div>
                        )}
                        <a href={`#/clients/${c.id}`} className={cn('flex items-start gap-2.5 px-3 py-2.5 hover:bg-muted/50', !c.enabled && 'opacity-60')}>
                          <span className="mt-1.5"><StatusDot online={cs.tone === 'online'} tone={cs.tone === 'problem' ? 'danger' : undefined} /></span>
                          <span className="min-w-0 flex-1">
                            <span className="flex min-w-0 items-center gap-1.5">
                              <strong className="truncate text-sm font-medium">{c.name}</strong>
                            </span>
                            <span className="block truncate text-xs text-muted-foreground">
                              <span className="font-mono">{bareIp(c.address)}</span> · {clientLine(c)}
                            </span>
                            {(nets.length > 0 || c.exit) && (
                              <span className="mt-1.5 flex flex-wrap gap-1.5">
                                {nets.map((n) => (
                                  <span key={n} className="inline-flex items-center gap-1 rounded border border-dashed bg-muted/50 px-1.5 py-0.5 font-mono text-[11px] text-foreground/80">
                                    <Globe className="size-3 text-muted-foreground" aria-hidden />{n}
                                  </span>
                                ))}
                                {c.exit && (
                                  <span className="inline-flex items-center gap-1 rounded border border-dashed bg-muted/50 px-1.5 py-0.5 text-[11px] text-foreground/80">
                                    <Globe className="size-3 text-muted-foreground" aria-hidden />{t('Internet exit')}
                                  </span>
                                )}
                              </span>
                            )}
                          </span>
                        </a>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <div className="px-3 py-3 text-sm text-muted-foreground">{t('No clients match')}</div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
