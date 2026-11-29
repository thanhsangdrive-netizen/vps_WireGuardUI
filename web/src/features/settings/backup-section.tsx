// Settings → Backup & restore: download everything as one JSON file, or restore from one.

import { useRef, useState, type DragEvent } from 'react';
import { Download, FileJson, Upload } from 'lucide-react';
import { t, th } from '@/i18n';
import { post } from '@/lib/api';
import { notify, notifyResult } from '@/lib/notify';
import { cn } from '@/lib/utils';
import { useApp } from '@/app/context';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/common';
import { confirm } from '@/components/dialogs';
import { SettingsCard, Code } from './settings-card';

export function BackupSection() {
  return (
    <>
      <SettingsCard
        title={t('Backup')}
        description={t('One JSON file with every interface, group, client and key. Keep it somewhere safe: it contains private keys.')}
        footer={<Button asChild><a href="/api/backup" download><Download />{t('Download backup')}</a></Button>}
      />
      <RestoreCard />
      <SettingsCard
        title={t('Coming from another WireGuard setup?')}
        description={th('Import an existing {file} under {link}. Devices keep working without changes.', {
          file: <Code>wg0.conf</Code>,
          link: <a href="#/networks?import=1" className="font-medium text-brand-text underline-offset-4 hover:underline">{t('Networks → Import config')}</a>,
        })}
      />
    </>
  );
}

function RestoreCard() {
  const app = useApp();
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);

  async function restore(file: File | undefined) {
    if (!file) return;
    let data: any;
    try {
      data = JSON.parse(await file.text());
    } catch {
      notify.error(t('That file is not valid JSON'));
      return;
    }
    if (!data || typeof data !== 'object') { notify.error(t('That file is not valid JSON')); return; }
    const count = Array.isArray(data.interfaces)
      ? data.interfaces.reduce((a: number, i: any) => a + (i?.clients?.length || 0), 0)
      : data.clients?.length ?? 0;
    // Backups can carry shell hooks that run as root: make them visible before restoring
    const settingsList: any[] = Array.isArray(data.interfaces) ? data.interfaces.map((i: any) => i?.settings || {}) : [data.settings || {}];
    const hooks = settingsList.flatMap((st) => ['preUp', 'postUp', 'preDown', 'postDown']
      .filter((k) => String(st[k] || '').trim())
      .map((k) => `${k}: ${String(st[k]).slice(0, 300)}`));
    const ok = await confirm({
      title: t('Restore this backup?'),
      message: (
        <div className="grid gap-3">
          <p>{t('All current interfaces, groups, clients and server keys are replaced with the {count} clients from "{file}". Traffic history is kept. This cannot be undone.', { count, file: file.name })}</p>
          {hooks.length > 0 && (
            <Notice tone="warning" title={t('This backup contains commands that will run as root on this server:')}>
              <pre className="mt-1.5 max-h-40 overflow-auto whitespace-pre-wrap break-all font-mono text-[12px] text-foreground scroll-thin">{hooks.join('\n')}</pre>
              <p className="mt-2">{t('Only restore backups you made yourself.')}</p>
            </Notice>
          )}
        </div>
      ),
      confirmLabel: t('Restore backup'),
      danger: true,
      typeToConfirm: 'restore',
    });
    if (!ok) return;
    setBusy(true);
    try {
      const res = await post('/api/restore', data);
      notifyResult(res, res.interfaces === 1
        ? t('Restored {clients} clients on {n} interface', { clients: res.clients, n: res.interfaces })
        : t('Restored {clients} clients on {n} interfaces', { clients: res.clients, n: res.interfaces }));
      await app.refreshStatus();
      app.changed();
    } catch (err) {
      notify.error(err);
    } finally {
      setBusy(false);
    }
  }

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    restore(e.dataTransfer.files?.[0]);
  };

  return (
    <SettingsCard
      tone="danger"
      title={t('Restore')}
      description={t('Networks, groups, clients and server keys are replaced by the ones in the file. Traffic history is kept.')}
      action={<span className="rounded-full border border-danger-border bg-danger-soft px-2 py-0.5 text-xs font-medium text-danger">{t('Replaces the current setup')}</span>}
    >
      <div
        onDragOver={(e) => { e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
        className={cn(
          'flex flex-col items-center gap-3 rounded-lg border border-dashed px-4 py-7 text-center transition-colors',
          over ? 'border-danger bg-danger-soft' : 'bg-muted/30',
        )}
      >
        <span className="grid size-10 place-items-center rounded-xl border bg-background text-muted-foreground shadow-card"><FileJson className="size-5" /></span>
        <p className="text-sm text-muted-foreground">{t('Drop a backup file here, or')}</p>
        <Button variant="destructive" loading={busy} onClick={() => input.current?.click()}><Upload />{t('Choose backup file…')}</Button>
        <input
          ref={input}
          type="file"
          accept="application/json,.json"
          hidden
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; restore(f); }}
        />
      </div>
    </SettingsCard>
  );
}
