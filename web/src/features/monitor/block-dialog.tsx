// "Add a blocking rule": websites, addresses or ports for everyone, a group or one client.
// Opened from the Blocking tab and from the Block buttons of the Websites and Traffic tabs.

import { useState } from 'react';
import { Ban, Check } from 'lucide-react';
import { t } from '@/i18n';
import { post, ApiError } from '@/lib/api';
import { invalidate } from '@/lib/query';
import { notify } from '@/lib/notify';
import type { Client, Group } from '@/lib/types';
import { openDialog, useClosable } from '@/components/dialogs';
import { Field } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { WhoPicker } from './shared';

export interface BlockDialogOptions {
  /** Prefilled websites, addresses or ports (one per line). */
  values?: string;
  /** '', 'all', 'g:<id>' or 'c:<id>' */
  who?: string;
  action?: 'block' | 'allow';
  clients: Client[];
  groups: Group[];
}

export function openBlockDialog(opts: BlockDialogOptions) {
  openDialog((close) => <BlockDialog close={close} {...opts} />);
}

function BlockDialog({ close, values = '', who = '', action = 'block', clients, groups }: BlockDialogOptions & { close: () => void }) {
  const d = useClosable(close);
  const [text, setText] = useState(values);
  const [scope, setScope] = useState(who || 'all');
  const [act, setAct] = useState<'block' | 'allow'>(action);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const hints = {
    block: t('Matching websites and connections fail at once on the device. It can take a minute on devices that have the site open.'),
    allow: t('An exception: lets these through even when a wider rule blocks them, for example YouTube for one group while it is blocked for everyone.'),
  };

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    try {
      const r = await post('/api/blocking/rules', {
        scope: scope === 'all' ? 'all' : scope.startsWith('g:') ? 'group' : 'client',
        targetId: scope === 'all' ? null : Number(scope.slice(2)),
        action: act,
        values: text,
        note,
      });
      notify.success(r.added === 1 ? t('Rule saved') : t('{n} rules saved', { n: r.added }));
      invalidate('/api/blocking');
      invalidate('/api/monitor');
      d.dismiss();
    } catch (err) {
      const field = err instanceof ApiError ? err.field : undefined;
      if (field) setErrors({ [field]: err instanceof Error ? err.message : String(err) });
      else notify.error(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={d.open} onOpenChange={d.onOpenChange}>
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-xl">
        <form onSubmit={save} noValidate className="grid gap-5">
          <DialogHeader>
            <DialogTitle>{t('Add a blocking rule')}</DialogTitle>
            <DialogDescription>{t('Websites are blocked by the VPN DNS server, IP addresses and ports by the firewall. Only traffic that goes through the VPN is affected.')}</DialogDescription>
          </DialogHeader>

          <Field
            label={t('Websites, IP addresses or ports')}
            htmlFor="bl-values"
            hint={t('One per line. facebook.com also covers www.facebook.com and m.facebook.com. A port anywhere: any:25/tcp.')}
            error={errors.values}
          >
            <Textarea
              id="bl-values"
              rows={4}
              autoFocus
              spellCheck={false}
              autoCapitalize="off"
              autoComplete="off"
              className="font-mono text-[13px]"
              placeholder={'facebook.com\ntiktok.com\n203.0.113.0/24\nany:25/tcp'}
              value={text}
              aria-invalid={!!errors.values || undefined}
              onChange={(e) => setText(e.target.value)}
              onFocus={(e) => { const n = e.target.value.length; e.target.setSelectionRange(n, n); }}
            />
          </Field>

          <div className="grid gap-5">
            <Field label={t('Applies to')} htmlFor="bl-scope" error={errors.scope}>
              <WhoPicker
                id="bl-scope"
                label={t('Applies to')}
                value={scope}
                onChange={setScope}
                clients={clients}
                groups={groups}
                allValue="all"
                allLabel={t('Everyone (all clients)')}
                invalid={!!errors.scope}
                className="w-full"
              />
            </Field>
            <div className="grid gap-2">
              <Label id="bl-act">{t('Action')}</Label>
              <ToggleGroup
                type="single"
                variant="outline"
                value={act}
                onValueChange={(v) => v && setAct(v as 'block' | 'allow')}
                aria-labelledby="bl-act"
                className="w-full"
              >
                <ToggleGroupItem value="block" className="flex-auto shrink gap-1.5 px-3 data-[state=on]:bg-foreground data-[state=on]:text-background">
                  <Ban />{t('Block')}
                </ToggleGroupItem>
                <ToggleGroupItem value="allow" className="flex-auto shrink gap-1.5 px-3 data-[state=on]:bg-foreground data-[state=on]:text-background">
                  <Check />{t('Allow (exception)')}
                </ToggleGroupItem>
              </ToggleGroup>
              {errors.action && <p className="text-[13px] text-danger" role="alert">{errors.action}</p>}
            </div>
          </div>
          <p className="-mt-2 text-[13px] text-muted-foreground">{hints[act]}</p>

          <Field label={t('Note (optional)')} htmlFor="bl-note" error={errors.note}>
            <Input id="bl-note" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('e.g. Company policy, request from HR')} />
          </Field>

          <DialogFooter>
            <Button variant="outline" onClick={d.dismiss}>{t('Cancel')}</Button>
            <Button type="submit" loading={busy}>{t('Save rule')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
