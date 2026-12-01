import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import {
  Activity, AlertTriangle, CheckCircle2, Container, Network, Play, Làm mớiCw,
  RotateCw, ScrollText, Server, ShieldCheck, Square, Save, Trash2,
} from 'lucide-react';
import type { PageProps } from '@/app/routes';
import { get, post } from '@/lib/api';
import { useApiQuery, refreshAll } from '@/lib/query';
import { notify } from '@/lib/notify';
import { Page, PageHeader, PageLoading, ErrorState, SectionTitle } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

const UNITS = [
  { unit: 'wg-peer-telegram.timer', label: 'Bộ hẹn giờ giám sát WireGuard / Honeygain', control: true },
  { unit: 'wg-telegram-command-bot.service', label: 'Bot lệnh Telegram', control: true },
  { unit: 'wg-peer-telegram.service', label: 'Monitor chạy một lần', control: false },
] as const;

type UnitStatus = { unit: string; LoadState?: string; Đang hoạt độngState?: string; SubState?: string; UnitFileState?: string; error?: string };
type WatchdogStatus = {
  updatedAt?: string | null;
  interfaces: { name: string; peerCount: number; healthyCount: number; peers: { key: string; allowedIps: string; healthy: boolean; age: number | null }[] }[];
  containers: { name: string; running: boolean; status: string; networks: string[]; image: string }[];
  networks: { name: string; ip: string | null; ok: boolean; failures: number; checkedAt: number | null }[];
  pendingAlerts: number;
  units: UnitStatus[];
  installation?: { installerPresent: boolean; uninstallerPresent?: boolean; installed?: boolean; configured: boolean };
};

function unitLabel(unit: UnitStatus) {
  if (unit.LoadState === 'not-found') return 'Chưa cài';
  if (unit.Đang hoạt độngState === 'active') return unit.SubState === 'waiting' ? 'Đang chờ' : 'Đang hoạt động';
  if (unit.Đang hoạt độngState === 'failed') return 'Lỗi';
  if (unit.Đang hoạt độngState === 'inactive') return 'Không hoạt động';
  return unit.Đang hoạt độngState || unit.LoadState || 'Không xác định';
}

function UnitCard({ item, status, onAction, busy }: {
  item: typeof UNITS[number]; status?: UnitStatus;
  onAction: (unit: string, action: 'start' | 'stop' | 'restart') => void;
  busy: boolean;
}) {
  const active = status?.Đang hoạt độngState === 'active';
  const installed = status?.LoadState !== 'not-found';
  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <CardTitle className="text-base">{item.label}</CardTitle>
            <CardDescription className="mt-1 break-all font-mono text-xs">{item.unit}</CardDescription>
          </div>
          <Badge variant="outline" className={active ? 'border-success-border bg-success-soft text-success' : status?.Đang hoạt độngState === 'failed' ? 'border-danger-border bg-danger-soft text-danger' : ''}>
            {unitLabel(status || { unit: item.unit })}
          </Badge>
        </div>
      </CardHeader>
      <CardContent className="flex flex-wrap gap-2">
        {item.control && installed && <>
          <Button size="sm" variant="outline" disabled={busy || active} onClick={() => onAction(item.unit, 'start')}><Play />Chạy</Button>
          <Button size="sm" variant="outline" disabled={busy || !active} onClick={() => onAction(item.unit, 'stop')}><Square />Dừng</Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => onAction(item.unit, 'restart')}><RotateCw />Khởi động lại</Button>
        </>}
      </CardContent>
    </Card>
  );
}

export default function WatchdogPage(_props: PageProps) {
  const statusQ = useApiQuery<WatchdogStatus>('/api/watchdog/status', {
    refetchInterval: () => document.hidden ? false : 15_000,
  });
  const [logUnit, setLogUnit] = useState('wg-peer-telegram.service');
  const [telegramToken, setTelegramToken] = useState('');
  const [telegramChatId, setTelegramChatId] = useState('');
  const logsQ = useApiQuery<{ unit: string; output: string }>(`/api/watchdog/logs?unit=${encodeURIComponent(logUnit)}&lines=60`, {
    refetchInterval: () => document.hidden ? false : 30_000,
  });
  const configureWatchdog = useMutation({
    mutationFn: () => post('/api/watchdog/configure', {
      token: telegramToken.trim(),
      chatId: telegramChatId.trim(),
    }),
    onSuccess: async () => {
      setTelegramToken('');
      setTelegramChatId('');
      notify.success('Đã lưu cấu hình Telegram an toàn');
      await statusQ.refetch();
    },
    onError: notify.error,
  });

  const uninstallWatchdog = useMutation({
    mutationFn: () => post('/api/watchdog/uninstall', {}),
    onSuccess: async () => {
      notify.success('Đã gỡ Watchdog; dữ liệu trạng thái monitor được giữ lại');
      await refreshAll();
      await statusQ.refetch();
      await logsQ.refetch();
    },
    onError: notify.error,
  });

  const action = useMutation({
    mutationFn: (payload: { unit: string; action: 'start' | 'stop' | 'restart' }) => post('/api/watchdog/action', payload),
    onSuccess: async (_data, variables) => {
      notify.success(`${variables.action} requested for ${variables.unit}`);
      await refreshAll();
    },
    onError: notify.error,
  });

  const installWatchdog = useMutation({
    mutationFn: () => post('/api/watchdog/install', {
      token: telegramToken.trim(),
      chatId: telegramChatId.trim(),
    }),
    onSuccess: async () => {
      setTelegramToken('');
      setTelegramChatId('');
      notify.success('Đã cài Watchdog và khởi chạy các dịch vụ');
      await refreshAll();
      await statusQ.refetch();
      await logsQ.refetch();
    },
    onError: notify.error,
  });

  if (statusQ.isPending) return <PageLoading />;
  if (statusQ.isError) return <ErrorState error={statusQ.error} onRetry={() => statusQ.refetch()} />;
  const data = statusQ.data;
  const unitByName = new Map((data.units || []).map((u) => [u.unit, u]));
  const runningContainers = data.containers.filter((c) => c.running).length;
  const healthyPeers = data.interfaces.reduce((sum, i) => sum + i.healthyCount, 0);
  const totalPeers = data.interfaces.reduce((sum, i) => sum + i.peerCount, 0);

  return (
    <Page>
      <PageHeader
        title="Watchdog VPS"
        description="Giám sát WireGuard peer, container Honeygain, kiểm tra mạng và quản lý dịch vụ Telegram. Watchdog chạy nền độc lập bằng systemd."
        icon={<ShieldCheck className="mt-1 size-6 text-brand-text" />}
        actions={<Button variant="outline" onClick={() => { statusQ.refetch(); logsQ.refetch(); }}><Làm mớiCw />Làm mới</Button>}
      />

      <section className="grid gap-3">
        <SectionTitle title="Quản lý Watchdog" description="Cài đặt đầy đủ, cấu hình Telegram, sửa chữa dịch vụ hoặc gỡ toàn bộ Watchdog khỏi VPS." />
        <Card><CardContent className="space-y-4 pt-5">
          {!data.installation?.installerPresent ? <p className="text-sm text-muted-foreground">Bản WireGuard UI này chưa có bộ cài Watchdog. Hãy cập nhật WireGuard UI trước.</p> : <>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <Badge variant="outline" className={data.installation?.installed ? 'border-success-border bg-success-soft text-success' : ''}>{data.installation?.installed ? 'Đã cài đầy đủ' : 'Chưa cài'}</Badge>
              <Badge variant="outline">{data.installation?.configured ? 'Đã cấu hình Telegram' : 'Chưa cấu hình Telegram'}</Badge>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="grid gap-1.5 text-sm"><span>Token bot Telegram</span><input type="password" autoComplete="new-password" value={telegramToken} onChange={(e) => setTelegramToken(e.target.value)} placeholder={data.installation?.configured ? 'Để trống nếu muốn giữ token hiện tại' : '123456:bot-token'} className="h-9 rounded-md border bg-background px-3 font-mono text-xs" /></label>
              <label className="grid gap-1.5 text-sm"><span>Chat ID Telegram</span><input type="text" inputMode="numeric" autoComplete="off" value={telegramChatId} onChange={(e) => setTelegramChatId(e.target.value)} placeholder={data.installation?.configured ? 'Để trống nếu muốn giữ Chat ID hiện tại' : 'Your chat ID'} className="h-9 rounded-md border bg-background px-3 font-mono text-xs" /></label>
            </div>
            <p className="text-xs text-muted-foreground">Cấu hình được lưu tại /etc/wg-honey-telegram.env với quyền 600. Token không được gửi ngược về trình duyệt. Có thể cập nhật riêng từng trường, trường còn lại sẽ được giữ nguyên.</p>
            <div className="flex flex-wrap gap-2">
              <Button disabled={installWatchdog.isPending || (!data.installation?.configured && !(telegramToken.trim() && telegramChatId.trim())) || (!!(telegramToken.trim() || telegramChatId.trim()) && !(telegramToken.trim() && telegramChatId.trim()))} onClick={() => installWatchdog.mutate()}>{installWatchdog.isPending ? 'Đang cài…' : data.installation?.installed ? 'Cài đặt / sửa chữa toàn bộ & chạy' : 'Cài đặt toàn bộ & chạy Watchdog'}</Button>
              <Button variant="outline" disabled={configureWatchdog.isPending || !(telegramToken.trim() || telegramChatId.trim()) || (!data.installation?.configured && !(telegramToken.trim() && telegramChatId.trim()))} onClick={() => configureWatchdog.mutate()}><Save />{configureWatchdog.isPending ? 'Đang lưu…' : 'Lưu cấu hình'}</Button>
              <Button variant="destructive" disabled={uninstallWatchdog.isPending || !data.installation?.installed || !data.installation?.uninstallerPresent} onClick={() => { if (window.confirm('Bạn có chắc muốn gỡ toàn bộ Watchdog (timer, monitor và Telegram bot), xóa token Telegram? Dữ liệu trạng thái/lịch sử monitor sẽ được giữ lại.')) uninstallWatchdog.mutate(); }}><Trash2 />{uninstallWatchdog.isPending ? 'Đang gỡ…' : 'Gỡ toàn bộ Watchdog'}</Button>
            </div>
          </>}
        </CardContent></Card>
      </section>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Card><CardHeader className="pb-2"><CardDescription className="flex items-center gap-2"><Network className="size-4" />WireGuard peer</CardDescription><CardTitle className="text-2xl tabular-nums">{healthyPeers}<span className="text-base font-normal text-muted-foreground"> / {totalPeers}</span></CardTitle></CardHeader><CardContent className="text-xs text-muted-foreground">Handshake trong ngưỡng cho phép</CardContent></Card>
        <Card><CardHeader className="pb-2"><CardDescription className="flex items-center gap-2"><Container className="size-4" />Container Honeygain</CardDescription><CardTitle className="text-2xl tabular-nums">{runningContainers}<span className="text-base font-normal text-muted-foreground"> / {data.containers.length}</span></CardTitle></CardHeader><CardContent className="text-xs text-muted-foreground">Đang chạy</CardContent></Card>
        <Card><CardHeader className="pb-2"><CardDescription className="flex items-center gap-2"><Activity className="size-4" />Network đã kiểm tra</CardDescription><CardTitle className="text-2xl tabular-nums">{data.networks.filter((n) => n.ok).length}<span className="text-base font-normal text-muted-foreground"> / {data.networks.length}</span></CardTitle></CardHeader><CardContent className="text-xs text-muted-foreground">Kiểm tra đường ra Internet Docker</CardContent></Card>
        <Card><CardHeader className="pb-2"><CardDescription className="flex items-center gap-2"><AlertTriangle className="size-4" />Cảnh báo Telegram đang chờ</CardDescription><CardTitle className="text-2xl tabular-nums">{data.pendingAlerts}</CardTitle></CardHeader><CardContent className="text-xs text-muted-foreground">Đang xếp hàng gửi lại</CardContent></Card>
      </div>

      <section className="grid gap-3">
        <SectionTitle title="Các dịch vụ Systemd" description="Controls are allowlisted to the watchdog timer and Bot lệnh Telegram; arbitrary commands are not accepted." />
        <div className="grid gap-3 lg:grid-cols-2">
          {UNITS.map((item) => <UnitCard key={item.unit} item={item} status={unitByName.get(item.unit)} busy={action.isPending} onAction={(unit, cmd) => action.mutate({ unit, action: cmd })} />)}
        </div>
      </section>

      <section className="grid gap-3">
        <SectionTitle title="Các interface WireGuard" description={data.updatedAt ? `Lần monitor chạy gần nhất: ${new Date(data.updatedAt).toLocaleString()}` : 'Chưa có dữ liệu trạng thái Watchdog.'} />
        {data.interfaces.length ? <div className="grid gap-3 md:grid-cols-2">
          {data.interfaces.map((iface) => <Card key={iface.name}>
            <CardHeader className="pb-3"><div className="flex items-center justify-between gap-3"><CardTitle className="font-mono text-base">{iface.name}</CardTitle><Badge variant="outline">{iface.healthyCount}/{iface.peerCount} healthy</Badge></div></CardHeader>
            <CardContent className="space-y-2">
              {iface.peers.map((peer) => <div key={peer.key} className="flex items-center justify-between gap-3 rounded-md bg-muted/40 px-3 py-2 text-sm">
                <div className="min-w-0"><div className="font-mono text-xs">{peer.key}</div><div className="text-xs text-muted-foreground">{peer.allowedIps}</div></div>
                <div className="flex shrink-0 items-center gap-1.5 text-xs">{peer.healthy ? <CheckCircle2 className="size-4 text-success" /> : <AlertTriangle className="size-4 text-warning" />}{peer.age == null ? 'No handshake' : `${peer.age}s ago`}</div>
              </div>)}
            </CardContent>
          </Card>)}
        </div> : <Card><CardContent className="py-6 text-sm text-muted-foreground">Watchdog state is not available yet. Confirm `wg-peer-telegram.timer` is installed and has run at least once.</CardContent></Card>}
      </section>

      <section className="grid gap-3">
        <SectionTitle title="Container Honeygain" description="Container state and associated Docker networks." />
        {data.containers.length ? <div className="grid gap-3 md:grid-cols-2">
          {data.containers.map((c) => <Card key={c.name}><CardHeader className="pb-3"><div className="flex items-center justify-between gap-3"><CardTitle className="text-base">{c.name}</CardTitle><Badge variant="outline" className={c.running ? 'border-success-border bg-success-soft text-success' : 'border-danger-border bg-danger-soft text-danger'}>{c.running ? 'Đang chạy' : 'Dừngped'}</Badge></div><CardDescription className="break-all">{c.status}</CardDescription></CardHeader><CardContent className="text-xs text-muted-foreground">Network: {c.networks.join(', ') || 'không có'}</CardContent></Card>)}
        </div> : <Card><CardContent className="py-6 text-sm text-muted-foreground">No Container Honeygain detected.</CardContent></Card>}
      </section>

      <section className="grid gap-3">
        <SectionTitle title="IP Internet đầu ra Docker" description="IP public và kết quả kết nối gần nhất của các network Honeygain." />
        {data.networks.length ? <Card><CardContent className="divide-y py-2">
          {data.networks.map((n) => <div key={n.name} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm"><div><div className="font-mono">{n.name}</div><div className="text-xs text-muted-foreground">{n.checkedAt ? new Date(n.checkedAt * 1000).toLocaleString() : 'Not checked yet'}</div></div><div className="flex items-center gap-2"><Badge variant="outline">{n.ip || 'No IP'}</Badge><Badge variant="outline" className={n.ok ? 'border-success-border bg-success-soft text-success' : 'border-warning-border bg-warning-soft text-warning'}>{n.ok ? 'OK' : `Lỗi ${n.failures}×`}</Badge></div></div>)}
        </CardContent></Card> : <Card><CardContent className="py-6 text-sm text-muted-foreground">Chưa ghi nhận network Docker Honeygain nào.</CardContent></Card>}
      </section>

      <section className="grid gap-3">
        <SectionTitle title="Nhật ký Watchdog" description="Nhật ký system gần đây; API trạng thái không trả về thông tin bí mật hoặc public key peer đầy đủ." actions={<div className="flex items-center gap-2"><select value={logUnit} onChange={(e) => setLogUnit(e.target.value)} className="h-9 rounded-md border bg-background px-2 text-sm">{UNITS.map((u) => <option key={u.unit} value={u.unit}>{u.unit}</option>)}</select><Button variant="outline" size="sm" onClick={() => logsQ.refetch()}><ScrollText />Tải nhật ký</Button></div>} />
        <Card><CardContent className="pt-5">
          {logsQ.isError ? <div className="text-sm text-muted-foreground">{logsQ.error.message}</div> : logsQ.isPending ? <div className="text-sm text-muted-foreground">Đang tải nhật ký…</div> : <pre className="max-h-[420px] overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted/40 p-3 font-mono text-xs leading-relaxed">{logsQ.data?.output || '(không có nội dung nhật ký)'}</pre>}
        </CardContent></Card>
      </section>
    </Page>
  );
}
