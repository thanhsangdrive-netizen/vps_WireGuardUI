// Monitoring settings: on/off, what is logged, how long it is kept, the notice on share pages,
// and the DNS options that blocking relies on. Opens as a side sheet.

import { useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { t, tServer } from '@/i18n';
import { put } from '@/lib/api';
import { invalidate, queryClient } from '@/lib/query';
import { notify } from '@/lib/notify';
import { fmtNum } from '@/lib/format';
import { cn } from '@/lib/utils';
import { openDialog, useClosable } from '@/components/dialogs';
import { Field } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Separator } from '@/components/ui/separator';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { RETENTION } from './shared';

export interface SettingsOptions {
  /** Opened from "Turn on": the main switch starts on. */
  turnOn?: boolean;
  /** Opened from a DNS warning: the DNS options start expanded. */
  dnsOptions?: boolean;
}

export function openMonitorSettings(mon: any, opts: SettingsOptions = {}) {
  openDialog((close) => <SettingsSheet close={close} mon={mon} {...opts} />);
}

function SwitchRow({ id, label, hint, checked, onChange, disabled }: {
  id: string;
  label: ReactNode;
  hint?: ReactNode;
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <div className={cn('flex items-start justify-between gap-4', disabled && 'opacity-60')}>
      <div className="grid gap-1">
        <Label htmlFor={id} className="leading-snug">{label}</Label>
        {hint && <p className="text-[13px] text-muted-foreground text-pretty">{hint}</p>}
      </div>
      <Switch id={id} checked={checked} onCheckedChange={onChange} disabled={disabled} className="mt-0.5" />
    </div>
  );
}

function SettingsSheet({ close, mon, turnOn, dnsOptions }: { close: () => void; mon: any } & SettingsOptions) {
  const d = useClosable(close);
  const [s, setS] = useState(() => ({ ...mon.settings, ...(turnOn ? { enabled: true } : {}) }));
  const [busy, setBusy] = useState(false);
  const set = (k: string) => (v: unknown) => setS((p: any) => ({ ...p, [k]: v }));
  const off = !s.enabled;
  const retention = [...new Set([...RETENTION, Number(mon.settings.retentionDays) || 30])].sort((a, b) => a - b);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const body = {
      enabled: !!s.enabled, dns: !!s.dns, flows: !!s.flows, forceDns: !!s.forceDns,
      blockEncryptedDns: !!s.blockEncryptedDns, notice: !!s.notice,
      retentionDays: Number(s.retentionDays), noticeText: s.noticeText || '',
    };
    try {
      const next = await put('/api/monitor/settings', body);
      queryClient.setQueryData(['/api/monitor'], next);
      invalidate('/api/monitor');
      invalidate('/api/blocking');
      notify.success(body.enabled ? t('Monitoring settings saved') : t('Monitoring is off'));
      d.dismiss();
    } catch (err) {
      notify.error(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet open={d.open} onOpenChange={d.onOpenChange}>
      <SheetContent side="right" className="w-full gap-0 sm:max-w-lg">
        <form onSubmit={save} noValidate className="flex h-full min-h-0 flex-col">
          <SheetHeader className="border-b px-6 py-5">
            <SheetTitle className="text-lg">{t('Monitoring settings')}</SheetTitle>
            <SheetDescription>{t('Applies to every client except those you leave out (Edit client → Monitoring).')}</SheetDescription>
          </SheetHeader>

          <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-6 py-6">
            <div className="rounded-lg border bg-muted/40 p-4">
              <SwitchRow id="mon-enabled" label={<span className="text-[15px] font-semibold">{t('Monitoring on')}</span>} checked={!!s.enabled} onChange={set('enabled')} />
            </div>

            <fieldset disabled={off} className="grid gap-5">
              <SwitchRow
                id="mon-dns"
                label={t('Log the sites people look up')}
                hint={t('The server answers DNS for its clients and records each domain.')}
                checked={!!s.dns}
                onChange={set('dns')}
                disabled={off}
              />
              <SwitchRow
                id="mon-flows"
                label={t('Log connections: addresses, ports and data')}
                hint={t('Read from the kernel connection tracker (conntrack) when each connection closes.')}
                checked={!!s.flows}
                onChange={set('flows')}
                disabled={off}
              />
              <Field label={t('Keep sites and traffic for')} htmlFor="mon-ret" hint={t('Older entries are deleted every hour. Connections and the activity log are kept for a year.')}>
                <Select value={String(s.retentionDays)} onValueChange={(v) => set('retentionDays')(Number(v))} disabled={off}>
                  <SelectTrigger id="mon-ret" className="w-full sm:w-56"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {retention.map((n) => <SelectItem key={n} value={String(n)}>{t('{n} days', { n })}</SelectItem>)}
                  </SelectContent>
                </Select>
              </Field>
              <Separator />
              <SwitchRow
                id="mon-notice"
                label={t('Tell people on their share page')}
                hint={t('Says what is recorded and for how long. Personal data laws (Decree 13/2023, GDPR) usually require this.')}
                checked={!!s.notice}
                onChange={set('notice')}
                disabled={off}
              />
              {s.notice && (
                <Field label={t('Extra text for the notice (optional)')} htmlFor="mon-notice-text">
                  <Textarea
                    id="mon-notice-text"
                    rows={2}
                    maxLength={1000}
                    value={s.noticeText || ''}
                    onChange={(e) => set('noticeText')(e.target.value)}
                    placeholder={t('e.g. Company policy: work devices only. Questions: it@example.com')}
                  />
                </Field>
              )}
            </fieldset>

            <Collapsible defaultOpen={dnsOptions} className="rounded-lg border">
              <CollapsibleTrigger asChild>
                <button type="button" className="group flex w-full items-center gap-2 rounded-lg px-4 py-3 text-left text-sm font-medium outline-none hover:bg-muted/50 focus-visible:ring-[3px] focus-visible:ring-ring/50">
                  <ChevronRight className="size-4 text-muted-foreground transition-transform group-data-[state=open]:rotate-90" />
                  {t('DNS options')}
                </button>
              </CollapsibleTrigger>
              <CollapsibleContent>
                <div className="grid gap-5 border-t px-4 py-4">
                  <p className="text-[13px] text-muted-foreground">{t('These also apply to blocking websites, whether monitoring is on or off.')}</p>
                  <SwitchRow
                    id="mon-force"
                    label={t('Send every DNS query through this server')}
                    hint={t('Also catches devices set to another DNS server, like 8.8.8.8.')}
                    checked={!!s.forceDns}
                    onChange={set('forceDns')}
                  />
                  <SwitchRow
                    id="mon-doh"
                    label={t('Block encrypted DNS')}
                    hint={t('DNS over HTTPS/TLS to Google, Cloudflare, Quad9… hides lookups. Browsers fall back to normal DNS when it is blocked.')}
                    checked={!!s.blockEncryptedDns}
                    onChange={set('blockEncryptedDns')}
                  />
                </div>
              </CollapsibleContent>
            </Collapsible>

            <StatusBox mon={mon} />
          </div>

          <SheetFooter className="flex-row justify-end gap-2 border-t px-6 py-4">
            <Button variant="outline" onClick={d.dismiss}>{t('Cancel')}</Button>
            <Button type="submit" loading={busy}>{t('Save')}</Button>
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  );
}

/** What is running right now (only when monitoring is on). */
function StatusBox({ mon }: { mon: any }) {
  if (!mon.settings.enabled) return null;
  const rows: [string, ReactNode, boolean?][] = [];
  if (mon.simulated) {
    rows.push([t('Status'), t('Demo, simulated data')]);
  } else {
    const dnsLine = !mon.settings.dns ? t('Off')
      : mon.dns?.listening?.length ? t('Listening on {addresses}', { addresses: mon.dns.listening.join(', ') }) : t('Not listening yet');
    const flowLine = !mon.settings.flows ? t('Off')
      : mon.flows?.error ? tServer(mon.flows.error)
        : mon.flows?.running ? t('Running ({n} connections so far)', { n: fmtNum(mon.flows.events || 0) }) : t('Starting…');
    rows.push([t('DNS server'), dnsLine]);
    rows.push([t('Connection log'), flowLine, !!(mon.settings.flows && mon.flows?.error)]);
    rows.push([t('Stored'), t('{dns} site rows, {flows} traffic rows', { dns: fmtNum(mon.storage?.dnsRows), flows: fmtNum(mon.storage?.flowRows) })]);
    if (mon.firewallError) rows.push([t('Firewall'), tServer(mon.firewallError), true]);
  }
  return (
    <div className="grid gap-3">
      <h3 className="text-sm font-semibold">{t('Status')}</h3>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-2.5 rounded-lg border bg-muted/40 px-4 py-3 text-sm">
        {rows.map(([k, v, bad]) => (
          <div key={k} className="contents">
            <dt className="text-muted-foreground">{k}</dt>
            <dd className={cn('min-w-0 break-words', bad && 'text-danger')}>{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
