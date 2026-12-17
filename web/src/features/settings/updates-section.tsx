// Settings → Updates: WireGuard UI self-update (pull latest source & run setup),
// wireguard-tools package updates, versions and restarts.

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
  const [reconnecting, setReconnecting] = useState(false);
  const toolsRunning = !!upd?.job?.running;
  const appRunning = !!upd?.appJob?.running;
  const anyRunning = toolsRunning || appRunning;

  async function checkNow() {
    setChecking(true);
    try {
      const res = await post(`${UPDATES_KEY}/check`);
      queryClient.setQueryData([UPDATES_KEY], res);
      const lc = res.lastCheck;
      const ac = res.appCheck;
      if (ac?.available) notify.info(t('New WireGuard UI commit {commit} is available', { commit: ac.shortLatest }));
      else if (lc?.available) notify.info(t('WireGuard tools {version} is available', { version: lc.available }));
      else if (ac?.error && lc?.error) notify.error(t('Could not check for updates: {error}', { error: tServer(ac.error) }));
      else notify.success(t('WireGuard is up to date'));
    } catch (err) {
      notify.error(err);
    }
    setChecking(false);
    await app.refreshStatus();
  }

  async function upgradeAppNow() {
    const src = upd.appSource || { repo: 'GitHub', branch: 'main' };
    const target = upd.appCheck?.shortLatest ? ` (${upd.appCheck.shortLatest})` : '';
    const ok = await confirm({
      title: t('Pull latest WireGuard UI code and run setup?'),
      message: t('Downloads the latest code from {repo} ({branch}){target}, builds the web UI, and runs install.sh. All clients, WireGuard configs, Docker profiles and running VPN tunnels are preserved. The web UI restarts briefly when finished.', {
        repo: src.repo,
        branch: src.branch,
        target,
      }),
      confirmLabel: t('Pull & install update'),
    });
    if (!ok) return;
    try {
      setReconnecting(false);
      merge(await post(`${UPDATES_KEY}/app`));
    } catch (err) {
      notify.error(err);
    }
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
    const anyAvail = !!(upd?.lastCheck?.available || upd?.appCheck?.available);
    if (upd && s && (s.available !== anyAvail || s.rebootRequired !== !!upd.versions?.reboot?.required)) app.refreshStatus();
  }, [upd]); // eslint-disable-line react-hooks/exhaustive-deps

  // While either update runs, follow its log every 1.5 seconds (tolerating brief restarts)
  useEffect(() => {
    if (!anyRunning) return;
    let stopped = false;
    const timer = setInterval(async () => {
      try {
        const st = await get(`${UPDATES_KEY}/job`);
        if (!stopped) {
          setReconnecting(false);
          merge(st);
        }
      } catch {
        if (!stopped && appRunning) setReconnecting(true);
      }
    }, 1500);
    return () => { stopped = true; clearInterval(timer); };
  }, [anyRunning, appRunning]);

  // wireguard-tools update finished
  const wasToolsRunning = useRef(toolsRunning);
  useEffect(() => {
    if (wasToolsRunning.current && !toolsRunning && upd?.job) {
      if (upd.job.ok) notify.success(t('WireGuard tools updated'));
      else notify.error(t('The update did not complete. See the log'));
      app.refreshStatus();
      q.refetch();
    }
    wasToolsRunning.current = toolsRunning;
  }, [toolsRunning]); // eslint-disable-line react-hooks/exhaustive-deps

  // WireGuard UI self-update finished
  const wasAppRunning = useRef(appRunning);
  useEffect(() => {
    if (wasAppRunning.current && !appRunning && upd?.appJob) {
      setReconnecting(false);
      if (upd.appJob.ok) {
        notify.success(t('WireGuard UI updated. Reloading interface…'));
        setTimeout(() => { window.location.reload(); }, 1500);
      } else {
        notify.error(t('The update did not complete. See the log'));
      }
      app.refreshStatus();
      q.refetch();
    }
    wasAppRunning.current = appRunning;
  }, [appRunning]); // eslint-disable-line react-hooks/exhaustive-deps

  if (q.isLoading) return <><CardSkeleton lines={3} /><CardSkeleton lines={4} /></>;
  if (q.error || !upd) {
    return (
      <SettingsCard title={t('Updates')}>
        <Notice tone="danger" actions={<Button size="sm" variant="outline" className="bg-background" onClick={() => q.refetch()}><RefreshCw />{t('Try again')}</Button>}>
          {q.error?.message}
        </Notice>
      </SettingsCard>
    );
  }

  const v = upd.versions;
  const lc = upd.lastCheck;
  const ac = upd.appCheck;
  const avail = lc?.available;
  const appAvail = !!ac?.available;
  const pm: string = upd.packageManager;
  const installed = v.package || v.tools || t('unknown');
  const currentApp = `v${v.app}${v.appCommit ? ` (${v.appCommit})` : ''}`;
  const isChecking = checking || upd.checking;
  const checked = lc
    ? (lc.refreshed ? t('Last checked {time}.', { time: timeAgo(lc.at) }) : t('Last checked {time} (daily check).', { time: timeAgo(lc.at) }))
    : t('Checked automatically once a day.');
  const appChecked = ac
    ? t('Last checked {time}.', { time: timeAgo(ac.at) })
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
        title="WireGuard UI"
        description={t('Pull the latest source code from GitHub, rebuild the web UI, and run the installer without interrupting active WireGuard tunnels.')}
        action={<AppUpdateBadge upd={upd} checking={isChecking} />}
        footerHint={appChecked}
        footer={(
          <>
            <Button variant="outline" loading={isChecking} disabled={anyRunning} onClick={checkNow}><RefreshCw />{t('Check now')}</Button>
            {upd.supportsAppUpgrade && (
              <Button variant={appAvail ? 'default' : 'outline'} disabled={anyRunning} loading={appRunning} onClick={upgradeAppNow}>
                <Download />{appAvail ? t('Pull & install update') : t('Re-pull & reinstall')}
              </Button>
            )}
          </>
        )}
      >
        <div className="grid gap-4">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
            <VersionBlock label={t('Installed')} value={currentApp} />
            {ac?.shortLatest && (
              <>
                <ArrowRight className="size-5 text-muted-foreground max-sm:hidden" aria-hidden />
                <VersionBlock label={t('Latest on GitHub')} value={ac.shortLatest} highlight={appAvail} />
              </>
            )}
          </div>
          {upd.appSource && (
            <div className="text-xs text-muted-foreground">
              {t('Source')}: <Code>{upd.appSource.repo} ({upd.appSource.branch})</Code>
              {ac?.message && <span className="mt-1 block truncate">{ac.message}{ac.date ? ` · ${timeAgo(Date.parse(ac.date))}` : ''}</span>}
            </div>
          )}
          {ac?.error && <Notice tone="danger">{t('Could not check GitHub: {error}', { error: tServer(ac.error) })}</Notice>}
          {reconnecting && (
            <Notice tone="info" icon={Loader2}>
              {t('WireGuard UI service is restarting with the new build. Reconnecting automatically…')}
            </Notice>
          )}
          {!upd.supportsAppUpgrade && (
            <Notice>
              {upd.container
                ? th('WireGuard UI runs in a container. Update by pulling the new image: {cmd}', { cmd: <Code>docker compose pull && docker compose up -d</Code> })
                : th('To update manually on this server, run {cmd}.', { cmd: <Code>sudo bash /opt/wireguard-ui/install.sh</Code> })}
            </Notice>
          )}
          {upd.appJob && <JobBox job={upd.appJob} runningLabel={t('Pulling code and running setup…')} />}
        </div>
      </SettingsCard>

      <SettingsCard
        title={t('WireGuard tools')}
        description={th('Updating {wg} and {wgquick} does not interrupt the VPN: the tunnels run in the Linux kernel.', { wg, wgquick: wgQuick })}
        action={<UpdateBadge upd={upd} checking={isChecking} />}
        footerHint={checked}
        footer={(
          <>
            <Button variant="outline" loading={isChecking} disabled={anyRunning} onClick={checkNow}><RefreshCw />{t('Check now')}</Button>
            {avail && upd.supportsUpgrade && <Button disabled={anyRunning} onClick={upgradeNow}><Download />{t('Update now')}</Button>}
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
          {upd.job && <JobBox job={upd.job} runningLabel={t('Updating wireguard-tools…')} />}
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
          <li className="text-pretty">{th('{app}: pull the latest code above, or run {cmd} on the server. It keeps your data and settings, and updates wireguard-tools too.', { app: strong('WireGuard UI'), cmd: <Code>sudo bash /opt/wireguard-ui/install.sh</Code> })}</li>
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

function AppUpdateBadge({ upd, checking }: { upd: any; checking: boolean }) {
  const ac = upd.appCheck;
  if (upd.appJob?.running) return <Badge className="border-brand-soft-strong bg-brand-soft text-brand-text"><Loader2 className="animate-spin" />{t('Updating…')}</Badge>;
  if (checking) return <Badge variant="outline" className="text-muted-foreground"><Loader2 className="animate-spin" />{t('Checking…')}</Badge>;
  if (!ac) return <Badge variant="outline" className="text-muted-foreground">{t('Not checked yet')}</Badge>;
  if (ac.error) return <Badge className="border-danger-border bg-danger-soft text-danger"><X />{t('Check failed')}</Badge>;
  if (ac.available) return <Badge className="border-warning-border bg-warning-soft text-warning"><AlertTriangle />{t('Update available')}</Badge>;
  return <Badge className="border-success-border bg-success-soft text-success"><Check />{t('Up to date')}</Badge>;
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

function JobBox({ job, runningLabel }: { job: any; runningLabel: string }) {
  const logRef = useRef<HTMLPreElement>(null);
  const atBottom = useRef(true);
  useEffect(() => {
    const el = logRef.current;
    if (el && atBottom.current) el.scrollTop = el.scrollHeight;
  }, [job.log.length]);
  const head = job.running
    ? <span className="flex items-center gap-2 font-medium"><Loader2 className="size-4 animate-spin text-brand-text" />{runningLabel}</span>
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
        {(job.log || []).join('\n')}
      </pre>
    </div>
  );
}
