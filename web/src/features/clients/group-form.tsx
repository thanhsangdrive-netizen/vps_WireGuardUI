// New / edit group dialog: name, what the group is used for, colour and description.

import { useState, type FormEvent } from 'react';
import { t } from '@/i18n';
import { post, put, ApiError } from '@/lib/api';
import { notify } from '@/lib/notify';
import { cn } from '@/lib/utils';
import { openDialog, useClosable } from '@/components/dialogs';
import { Field, GROUP_COLORS, GROUP_COLOR_LABELS, Notice, groupColor } from '@/components/common';
import { KIND_META } from '@/components/client-bits';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { clientsChanged, type GroupInfo } from './shared';

const KINDS = ['people', 'machines', 'sites', 'guests', 'other'];

/** Opens the group editor. Resolves with the saved group, or null when cancelled. */
export function openGroupForm(group: GroupInfo | null = null, { onSaved }: { onSaved?: (g: GroupInfo) => void } = {}): Promise<GroupInfo | null> {
  return new Promise((resolve) => {
    let saved: GroupInfo | null = null;
    openDialog((close) => (
      <GroupDialog
        group={group}
        close={() => { resolve(saved); close(); }}
        onSaved={(g) => { saved = g; onSaved?.(g); }}
      />
    ));
  });
}

function GroupDialog({ group, close, onSaved }: { group: GroupInfo | null; close: () => void; onSaved: (g: GroupInfo) => void }) {
  const d = useClosable(close);
  const isNew = !group;
  const [name, setName] = useState(group?.name || '');
  const [kind, setKind] = useState(group?.kind || 'people');
  // Old colour keys (blue, aqua…) map to the current ones the same way the group dot shows them
  const [color, setColor] = useState<string>(() => (group?.color ? GROUP_COLORS.find((k) => groupColor(k) === groupColor(group.color)) : null) || GROUP_COLORS[0]);
  const [description, setDescription] = useState(group?.description || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ field?: string; message: string } | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) { setError({ field: 'name', message: t('Group name is required (max 48 characters)') }); return; }
    setBusy(true);
    setError(null);
    try {
      const body = { name: name.trim(), kind, color, description: description.trim() };
      const res = isNew ? await post('/api/groups', body) : await put(`/api/groups/${group!.id}`, body);
      notify.success(isNew ? t('Group "{name}" created', { name: res.group.name }) : t('Group saved'));
      clientsChanged();
      onSaved(res.group);
      d.dismiss();
    } catch (err) {
      setError({ field: err instanceof ApiError ? err.field : undefined, message: err instanceof Error ? err.message : String(err) });
      setBusy(false);
    }
  };

  return (
    <Dialog open={d.open} onOpenChange={d.onOpenChange}>
      <DialogContent className="max-h-[calc(100svh-2rem)] grid-cols-1 overflow-y-auto sm:max-w-xl scroll-thin" data-form="group">
        <form onSubmit={submit} noValidate className="grid min-w-0 grid-cols-1 gap-5">
          <DialogHeader>
            <DialogTitle>{isNew ? t('New group') : t('Edit {name}', { name: group!.name })}</DialogTitle>
            <DialogDescription>{t('Groups sort clients by who or what uses them: people, machines, sites or any team.')}</DialogDescription>
          </DialogHeader>

          {error && !error.field && <Notice tone="danger">{error.message}</Notice>}

          <Field label={t('Name')} htmlFor="g-name" error={error?.field === 'name' ? error.message : undefined}>
            <Input
              id="g-name"
              autoFocus
              maxLength={48}
              value={name}
              placeholder={t('e.g. Sales team, Office servers')}
              aria-invalid={error?.field === 'name' || undefined}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>

          <Field label={t('Used for')}>
            <div role="radiogroup" aria-label={t('Used for')} className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {KINDS.map((k) => {
                const m = KIND_META[k];
                const on = kind === k;
                return (
                  <button
                    key={k}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    data-kind={k}
                    onClick={() => setKind(k)}
                    className={cn(
                      'flex flex-col items-start gap-1 rounded-lg border p-3 text-left text-sm outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50',
                      on ? 'border-primary bg-brand-soft/60 ring-1 ring-primary' : 'hover:bg-muted/60',
                    )}
                  >
                    <span className="flex items-center gap-2 font-medium">
                      <m.icon className={cn('size-4', on ? 'text-brand-text' : 'text-muted-foreground')} />
                      {m.label}
                    </span>
                    <span className="text-xs leading-snug text-muted-foreground">{m.hint}</span>
                  </button>
                );
              })}
            </div>
          </Field>

          <Field label={t('Colour')}>
            <div role="radiogroup" aria-label={t('Colour')} className="flex flex-wrap gap-2">
              {GROUP_COLORS.map((c) => {
                const on = color === c;
                return (
                  <button
                    key={c}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    data-color={c}
                    title={GROUP_COLOR_LABELS[c]()}
                    onClick={() => setColor(c)}
                    className={cn(
                      'inline-flex h-9 items-center gap-2 rounded-full border pl-1.5 pr-3 text-sm outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50',
                      on ? 'border-foreground/40 bg-muted font-medium' : 'hover:bg-muted/60',
                    )}
                  >
                    <span
                      className="size-5 rounded-full"
                      style={{ background: groupColor(c), boxShadow: on ? `0 0 0 2px var(--background), 0 0 0 3.5px ${groupColor(c)}` : undefined }}
                    />
                    {GROUP_COLOR_LABELS[c]()}
                  </button>
                );
              })}
            </div>
          </Field>

          <Field label={t('Description')} htmlFor="g-desc" optional error={error?.field === 'description' ? error.message : undefined}>
            <Input id="g-desc" maxLength={200} value={description} placeholder={t('Who or what belongs here?')} onChange={(e) => setDescription(e.target.value)} />
          </Field>

          <DialogFooter>
            <Button variant="outline" onClick={d.dismiss}>{t('Cancel')}</Button>
            <Button type="submit" loading={busy} data-a="save-group">{isNew ? t('Create group') : t('Save group')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
