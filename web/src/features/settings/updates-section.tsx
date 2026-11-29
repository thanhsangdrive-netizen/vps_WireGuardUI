// Settings → Updates: wireguard-tools version, update checks, the upgrade job and restarts.

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle, ArrowRight, Check, Download, Loader2, RefreshCw, X } from 'lucide-react';
import { t, th, tServer } from '@/i18n';
import { get, post } from '@/lib/api';
import { useApiQuery, queryClient } from '@/lib/query';
import { notify } from '@/lib/notify';
import { fmtDateTime, timeAgo } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useApp } from '@/app/context';
import { setQuery } from '@/app/router';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Notice } from '@/components/common';
import { confirm } from '@/components/dialogs';
import { SettingsCard, KeyValue, CardSkeleton, Code } from './settings-card';

export const UPDATES_KEY = '/api/system/updates';

// How to update by hand, per package manager
const PM_TOOLS_CMD: Record<string, string> = {
  apt: 'sudo apt update && sudo apt install --only-upgrade wireguard-tools',
  dnf: 'sudo dnf upgrade wireguard-tools',
  yum: 'sudo yum update wireguard-tools',
  zypper: 'sudo zypper update wireguard-tools',
  pacman: 'sudo pacman -Syu',
  apk: 'apk upgrade wireguard-tools',
};
const PM_SYSTEM_CMD: Record<string, string> = {
  apt: 'sudo apt update && sudo apt upgrade',
  dnf: 'sudo dnf upgrade',
  yum: 'sudo yum update',
  zypper: 'sudo zypper update',
  pacman: 'sudo pacman -Syu',
  apk: 'apk upgrade',
};

/** The updates payload (GET /api/system/updates), shared with the section nav. */
export function useUpdates(enabled = true) {
  return useApiQuery<any>(UPDATES_KEY, { enabled, retry: false, refetchOnWindowFocus: false, staleTime: 30_000 });
}

const merge = (patch: any) => queryClient.setQueryData([UPDATES_KEY], (old: any) => (old ? { ...old, ...patch } : patch));

export function UpdatesSection({ autoCheck }: { autoCheck: boolean }) {
  const app = useApp();
  const q = useUpdates();
  const upd = q.data;
  const [checking, setChecking] = useState(false);
  const running = !!upd?.job?.running;

  async function checkNow() {
    setChecking(true);
    try {
      const res = await post(`${UPDATES_KEY}/check`);
      queryClient.setQueryData([UPDATES_KEY], res);
      const lc = res.lastCheck;
      if (lc?.error) notify.error(t('Could not check for updates: {error}', { error: tServer(lc.error) }));
      else if (lc?.available) notify.info(t('WireGuard tools {version} is available', { version: lc.available }));
      else notify.success(t('WireGuard is up to date'));
    } catch (err) {
      notify.error(err);
    }
    setChecking(false);
    await app.refreshStatus();
  }

  async function upgradeNow() {
    const ok = await confirm({
      title: t('Update wireguard-tools to {version}?', { version: upd.lastCheck?.available }),
      message: t('The server runs its package manager ({pm}) to install the new version. Connected devices stay connected. This usually takes under a minute.', { pm: upd.packageManager }),
      confirmLabel: t('Update now'),
    });
    if (!ok) return;
    try {
      merge(await post(`${UPDATES_KEY}/upgrade`));
    } catch (err) {
      notify.error(err);
    }
  }

  // ?check=1 (palette): start a check once the versions are loaded, then drop it from the URL
  const pendingCheck = useRef(false);
  const seenCheck = useRef(false);
  useEffect(() => {
    if (!autoCheck) { seenCheck.current = false; return; }
    if (seenCheck.current) return;
    seenCheck.current = true;
    pendingCheck.current = true;
    setQuery({ check: null });
  }, [autoCheck]);
  useEffect(() => {
    if (pendingCheck.current && upd) { pendingCheck.current = false; checkNow(); }
  }, [upd, autoCheck]); // eslint-disable-line react-hooks/exhaustive-deps

  // The sidebar dot follows this page's (fresher) data
  useEffect(() => {
    const s = app.status?.updates;
    if (upd && s && (s.available !== !!upd.lastCheck?.available || s.rebootRequired !== !!upd.versions?.reboot?.required)) app.refreshStatus();
  }, [upd]); // eslint-disable-line react-hooks/exhaustive-deps

  // While an update runs, follow its log every second
  useEffect(() => {
    if (!running) return;
    let stopped = false;
    const timer = setInterval(async () => {
      try {
        const st = await get(`${UPDATES_KEY}/job`);
        if (!stopped) merge(st);
      } catch { /* try again */ }
    }, 1000);
    return () => { stopped = true; clearInterval(timer); };
  }, [running]);

  // Finished: say so, then reload versions and the sidebar dot
  const wasRunning = useRef(running);
  useEffect(() => {
    if (wasRunning.current && !running && upd?.job) {
      if (upd.job.ok) notify.success(t('WireGuard tools updated'));
      else notify.error(t('The update did not complete. See the log'));
      app.refreshStatus();
      q.refetch();
    }
    wasRunning.current = running;
  }, [running]); // eslint-disable-line react-hooks/exhaustive-deps

  if (q.isLoading) return <><CardSkeleton lines={2} /><CardSkeleton lines={4} /></>;
  if (q.error || !upd) {
    return (
      <SettingsCard title={t('WireGuard tools')}>
        <Notice tone="danger" actions={<Button size="sm" variant="outline" className="bg-background" onClick={() => q.refetch()}><RefreshCw />{t('Try again')}</Button>}>
          {q.error?.message}
        </Notice>
      </SettingsCard>
    );
  }

  const v = upd.versions;
  const lc = upd.lastCheck;
  const avail = lc?.available;
  const pm: string = upd.packageManager;
  const installed = v.package || v.tools || t('unknown');
  const isChecking = checking || upd.checking;
  const checked = lc
    ? (lc.refreshed ? t('Last checked {time}.', { time: timeAgo(lc.at) }) : t('Last checked {time} (daily check).', { time: timeAgo(lc.at) }))
    : t('Checked automatically once a day.');
  const toolsCmd = <Code>{PM_TOOLS_CMD[pm] || t('your package manager')}</Code>;
  const strong = (s: ReactNode) => <strong className="font-medium text-foreground">{s}</strong>;
  const wg = <Code>wg</Code>;
  const wgQuick = <Code>wg-quick</Code>;

  return (
    <>
      {v.reboot?.required && (
        <Notice tone="warning" icon={AlertTriangle} title={t('Restart the server to finish installing updates.')}>
          {th('Updates that need a restart (often a new kernel, which carries WireGuard) are installed but not running yet. Restart at a quiet time with {cmd}. Devices reconnect on their own.', { cmd: <Code>sudo reboot</Code> })}
          {v.reboot.packages.length > 0 && <div className="mt-1 text-xs">{t('Waiting: {list}', { list: v.reboot.packages.join(', ') })}</div>}
        </Notice>
      )}

      <SettingsCard
        title={t('WireGuard tools')}
        description={th('Updating {wg} and {wgquick} does not interrupt the VPN: the tunnels run in the Linux kernel.', { wg, wgquick: wgQuick })}
        action={<UpdateBadge upd={upd} checking={isChecking} />}
        footerHint={checked}
        footer={(
          <>
            <Button variant="outline" loading={isChecking} disabled={running} onClick={checkNow}><RefreshCw />{t('Check now')}</Button>
            {avail && upd.supportsUpgrade && <Button disabled={running} onClick={upgradeNow}><Download />{t('Update now')}</Button>}
          </>
        )}
      >
        <div className="grid gap-5">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
            <VersionBlock label={t('Installed')} value={installed} />
            {avail && (
              <>
                <ArrowRight className="size-5 text-muted-foreground max-sm:hidden" aria-hidden />
                <VersionBlock label={t('Available')} value={avail} highlight />
              </>
            )}
          </div>
          {lc?.error && <Notice tone="danger">{t('Could not check: {error}', { error: tServer(lc.error) })}</Notice>}
          {!upd.supportsUpgrade && (
            <Notice>
              {upd.container
                ? th('WireGuard UI runs in a container. Update by pulling the new image: {cmd}', { cmd: <Code>docker compose pull && docker compose up -d</Code> })
                : pm === 'pacman'
                  ? th('Arch updates the whole system at once (partial upgrades break things). Run {cmd} on the server.', { cmd: toolsCmd })
                  : th('Updating from the web is not supported on this system. Run {cmd} on the server.', { cmd: toolsCmd })}
            </Notice>
          )}
          {upd.job && <JobBox job={upd.job} />}
        </div>
      </SettingsCard>

      <SettingsCard title={t('Versions')}>
        <KeyValue
          rows={[
            ['wireguard-tools', <span key="t" className="flex flex-wrap items-baseline gap-x-2"><span className="font-mono text-[13px]">{v.tools || t('Unknown')}</span><span className="text-xs text-muted-foreground">wg, wg-quick</span></span>],
            [t('Package'), <span key="p" className="flex flex-wrap items-baseline gap-x-2"><span className="font-mono text-[13px]">{v.package || t('Unknown')}</span>{pm && <span className="text-xs text-muted-foreground">{t('via {pm}', { pm })}</span>}</span>],
            [t('Linux kernel'), <span key="k" className="font-mono text-[13px]">{v.kernel}</span>],
            [t('WireGuard module'), tServer(v.module)],
            ['WireGuard UI', <span key="a" className="flex flex-wrap items-baseline gap-x-2"><span className="font-mono text-[13px]">v{v.app}</span>{v.appCommit && <span className="text-xs text-muted-foreground">{t('build {commit}', { commit: v.appCommit })}</span>}</span>],
            ['Node.js', v.node],
          ]}
        />
      </SettingsCard>

      <SettingsCard title={t('How WireGuard is updated')}>
        <ul className="grid gap-3.5 text-sm text-muted-foreground">
          <li className="text-pretty">{th('{tools} ({wg}, {wgquick}): updated here, or by your system updates. No downtime.', { tools: strong(t('Tools')), wg, wgquick: wgQuick })}</li>
          <li className="text-pretty">
            {upd.container
              ? th('{module}: the part that carries the traffic. It ships with the Linux kernel (5.6 and newer), so it is updated with the system of the host and takes effect after a restart.', { module: strong(t('Kernel module')) })
              : th('{module}: the part that carries the traffic. It ships with the Linux kernel (5.6 and newer), so it is updated with the system ({cmd}) and takes effect after a restart.', { module: strong(t('Kernel module')), cmd: <Code>{PM_SYSTEM_CMD[pm] || t('your package manager')}</Code> })}
          </li>
          <li className="text-pretty">{th('{app}: re-run the installer, {cmd}. It keeps your data and settings, and updates wireguard-tools too.', { app: strong('WireGuard UI'), cmd: <Code>sudo bash /opt/wireguard-ui/install.sh</Code> })}</li>
        </ul>
      </SettingsCard>
    </>
  );
}

function VersionBlock({ label, value, highlight }: { label: string; value: string; highlight?: boolean }) {
  return (
    <div className="min-w-0">
      <div className="text-xs font-medium text-muted-foreground">{label}</div>
      <div className={cn('mt-0.5 break-all font-mono text-lg font-semibold tracking-tight', highlight && 'text-brand-text')}>{value}</div>
    </div>
  );
}

function UpdateBadge({ upd, checking }: { upd: any; checking: boolean }) {
  const lc = upd.lastCheck;
  if (upd.job?.running) return <Badge className="border-brand-soft-strong bg-brand-soft text-brand-text"><Loader2 className="animate-spin" />{t('Updating…')}</Badge>;
  if (checking) return <Badge variant="outline" className="text-muted-foreground"><Loader2 className="animate-spin" />{t('Checking…')}</Badge>;
  if (!lc) return <Badge variant="outline" className="text-muted-foreground">{t('Not checked yet')}</Badge>;
  if (lc.error) return <Badge className="border-danger-border bg-danger-soft text-danger"><X />{t('Check failed')}</Badge>;
  if (lc.available) return <Badge className="border-warning-border bg-warning-soft text-warning"><AlertTriangle />{t('Update available')}</Badge>;
  return <Badge className="border-success-border bg-success-soft text-success"><Check />{t('Up to date')}</Badge>;
}

function JobBox({ job }: { job: any }) {
  const logRef = useRef<HTMLPreElement>(null);
  const atBottom = useRef(true);
  useEffect(() => {
    const el = logRef.current;
    if (el && atBottom.current) el.scrollTop = el.scrollHeight;
  }, [job.log.length]);
  const head = job.running
    ? <span className="flex items-center gap-2 font-medium"><Loader2 className="size-4 animate-spin text-brand-text" />{t('Updating wireguard-tools…')}</span>
    : job.ok
      ? <span className="flex items-center gap-2 font-medium"><Check className="size-4 text-brand-text" />{t('Update finished')}</span>
      : <span className="flex items-center gap-2 font-medium text-danger"><X className="size-4" />{t('Update failed')}</span>;
  return (
    <div className="overflow-hidden rounded-lg border">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/40 px-3.5 py-2.5 text-sm">
        {head}
        <span className="text-xs text-muted-foreground">{fmtDateTime(job.startedAt)}{job.actor ? ` · ${t('by {name}', { name: job.actor })}` : ''}</span>
      </div>
      <pre
        ref={logRef}
        tabIndex={0}
        aria-label={t('Update log')}
        aria-live="polite"
        onScroll={(e) => { const el = e.currentTarget; atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24; }}
        className="max-h-64 overflow-auto bg-muted/20 px-3.5 py-3 font-mono text-[12px] leading-relaxed whitespace-pre-wrap break-all scroll-thin"
      >
        {job.log.join('\n')}
      </pre>
    </div>
  );
}
