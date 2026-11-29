// Building blocks shared by the settings sections: a card with a header, body and footer
// (Stripe / Vercel style), a key-value list and small status badges.

import type { ReactNode } from 'react';
import { Check } from 'lucide-react';
import { t } from '@/i18n';
import { cn } from '@/lib/utils';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { CopyButton, Notice } from '@/components/common';
import { errorMessage } from '@/lib/api';

/**
 * A settings card: title + description (and an action or badge on the right), the body, and an
 * optional footer with a hint on the left and the buttons on the right.
 * `flush` removes the body padding (lists that run edge to edge).
 */
export function SettingsCard({
  title, description, action, children, footer, footerHint, tone, flush, className, bodyClassName, id,
}: {
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  footerHint?: ReactNode;
  tone?: 'danger';
  flush?: boolean;
  className?: string;
  bodyClassName?: string;
  id?: string;
}) {
  const danger = tone === 'danger';
  return (
    <Card id={id} className={cn('gap-0 overflow-hidden py-0 shadow-card', danger && 'border-danger-border', className)}>
      <div className={cn('px-5 pt-5 sm:px-6', !children && !footer && 'pb-5')}>
        <div className="flex items-start justify-between gap-x-4 gap-y-2">
          <h2 className="min-w-0 pt-px text-base font-semibold tracking-tight">{title}</h2>
          {action && <div className="-my-0.5 flex shrink-0 flex-wrap items-center justify-end gap-2">{action}</div>}
        </div>
        {description && <p className="mt-1 max-w-2xl text-sm text-muted-foreground text-pretty">{description}</p>}
      </div>
      {children && (
        <div className={cn(flush ? 'mt-4' : 'px-5 py-5 sm:px-6', bodyClassName)}>
          {children}
        </div>
      )}
      {!children && footer && <div className="h-5" />}
      {footer && (
        <div className={cn(
          'flex flex-col gap-3 border-t px-5 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-6',
          danger ? 'border-danger-border bg-danger-soft/50' : 'bg-muted/40',
        )}
        >
          {footerHint ? <div className="text-[13px] text-muted-foreground text-pretty">{footerHint}</div> : <span className="max-sm:hidden" />}
          <div className="flex flex-wrap items-center gap-2 sm:justify-end">{footer}</div>
        </div>
      )}
    </Card>
  );
}

/** Label / value rows. On phones the label sits above the value. */
export function KeyValue({ rows, className }: { rows: [ReactNode, ReactNode][]; className?: string }) {
  return (
    <dl className={cn('divide-y text-sm', className)}>
      {rows.map(([k, v], i) => (
        <div key={i} className="grid gap-1 py-2.5 first:pt-0 last:pb-0 sm:grid-cols-[minmax(150px,30%)_minmax(0,1fr)] sm:items-center sm:gap-4">
          <dt className="text-muted-foreground">{k}</dt>
          <dd className="min-w-0 break-words">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** "On" (brand, with a check) or "Off" (neutral). */
export function OnOffBadge({ on }: { on: boolean }) {
  return on
    ? <Badge className="border-brand-soft-strong bg-brand-soft text-brand-text"><Check />{t('On')}</Badge>
    : <Badge variant="outline" className="text-muted-foreground">{t('Off')}</Badge>;
}

/** Placeholder card while a section loads. */
export function CardSkeleton({ lines = 3 }: { lines?: number }) {
  return (
    <Card className="gap-4 px-5 py-5 shadow-card sm:px-6" aria-busy="true" aria-label={t('Loading…')}>
      <Skeleton className="h-5 w-48" />
      <Skeleton className="h-4 w-80 max-w-full" />
      {Array.from({ length: lines }, (_, i) => <Skeleton key={i} className="h-9 w-full" />)}
    </Card>
  );
}

/** Inline code in running text. */
export function Code({ children, className }: { children: ReactNode; className?: string }) {
  return <code className={cn('rounded bg-muted px-1.5 py-0.5 font-mono text-[12.5px] text-foreground [overflow-wrap:anywhere] box-decoration-clone', className)}>{children}</code>;
}

/** A value in a mono box with a copy button (URLs, tokens). */
export function CopyField({ value, label }: { value: string; label?: string }) {
  return (
    <div className="flex min-w-0 items-center gap-1 rounded-md border bg-muted/40 py-1 pl-3 pr-1">
      <span className="min-w-0 flex-1 truncate font-mono text-[12.5px]" title={value}>{value}</span>
      <CopyButton value={value} size="icon-sm" label={label || t('Copy')} className="shrink-0 text-muted-foreground hover:text-foreground" />
    </div>
  );
}


// ------------------------------------------------------------------ form errors

/** A failed request: the message, and the form field it is about (from the server) if any. */
export type FormErr = { field?: string; message: string } | null;
export const toFormErr = (err: unknown): FormErr => ({ field: (err as any)?.field, message: errorMessage(err) });
/** The message for one field, when the error is about it. */
export const fieldErr = (err: FormErr, name: string) => (err && err.field === name ? err.message : undefined);

/** The error of a form when it is not about one of its fields. */
export function FormAlert({ err, fields = [] }: { err: FormErr; fields?: string[] }) {
  if (!err || (err.field && fields.includes(err.field))) return null;
  return <Notice tone="danger">{err.message}</Notice>;
}
