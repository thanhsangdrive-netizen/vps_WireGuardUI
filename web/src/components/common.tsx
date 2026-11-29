// Shared building blocks for pages. Import from '@/components/common'.

import { useEffect, useRef, useState, type ReactNode, type ComponentType } from 'react';
import { AlertTriangle, Check, CheckCircle2, Copy, Eye, EyeOff, Info, Search, RefreshCw, type LucideIcon } from 'lucide-react';
import { t } from '@/i18n';
import { cn } from '@/lib/utils';
import { copyText } from '@/lib/notify';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Card, CardContent } from '@/components/ui/card';

// ------------------------------------------------------------------ page header

/** Sets the browser tab title: "Clients · WireGuard UI". */
export function usePageTitle(title: string | null | undefined) {
  useEffect(() => {
    document.title = title ? `${title} · WireGuard UI` : 'WireGuard UI';
  }, [title]);
}

/**
 * Top of every page: title, optional description, actions on the right.
 * `eyebrow` is a small line above the title (a back link or the parent page).
 */
export function PageHeader({
  title, description, actions, eyebrow, icon, className,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  eyebrow?: ReactNode;
  icon?: ReactNode;
  className?: string;
}) {
  usePageTitle(typeof title === 'string' ? title : null);
  return (
    <div className={cn('flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between', className)}>
      <div className="flex min-w-0 items-start gap-3.5">
        {icon}
        <div className="min-w-0">
          {eyebrow && <div className="mb-1.5 text-sm text-muted-foreground">{eyebrow}</div>}
          <h1 className="text-2xl font-semibold tracking-tight text-balance">{title}</h1>
          {description && <p className="mt-1 max-w-3xl text-sm text-muted-foreground text-pretty">{description}</p>}
        </div>
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/** Vertical rhythm for a page: header, then sections. */
export function Page({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('flex flex-col gap-6', className)}>{children}</div>;
}

/** A titled block inside a page or card (settings sections, detail panes). */
export function SectionTitle({ title, description, actions, className }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; className?: string }) {
  return (
    <div className={cn('flex flex-wrap items-end justify-between gap-3', className)}>
      <div className="min-w-0">
        <h2 className="text-base font-semibold tracking-tight">{title}</h2>
        {description && <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  );
}

// ------------------------------------------------------------------ status

/**
 * Online / offline dot. Online pulses in the brand red ("live"); offline is a hollow grey ring.
 * Always put a text label next to it, or give it a `label` for screen readers.
 */
export function StatusDot({ online, tone, className, label, pulse = true }: {
  online?: boolean;
  /** Override: 'danger' (problem), 'warning', 'neutral' */
  tone?: 'danger' | 'warning' | 'neutral';
  className?: string;
  label?: string;
  pulse?: boolean;
}) {
  const color = tone === 'danger' ? 'bg-danger' : tone === 'warning' ? 'bg-warning' : online ? 'bg-online' : '';
  return (
    <span className={cn('relative inline-flex size-2 shrink-0', className)} role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      {online && !tone && pulse && <span className="absolute inset-0 rounded-full bg-online animate-pulse-ring" />}
      <span className={cn('relative inline-flex size-full rounded-full', color || 'border-[1.5px] border-neutral-dot bg-transparent')} />
    </span>
  );
}

/** Dot + label: "Online" / "Offline" (or a custom label). */
export function OnlineStatus({ online, label, className }: { online: boolean; label?: ReactNode; className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-2 text-sm', online ? 'text-foreground' : 'text-muted-foreground', className)}>
      <StatusDot online={online} />
      {label ?? (online ? t('Online') : t('Offline'))}
    </span>
  );
}

// ------------------------------------------------------------------ groups

/** Group colour keys the server accepts, in order. Old keys (blue, green, …) map to these. */
export const GROUP_COLORS = ['red', 'amber', 'pink', 'stone', 'ink'] as const;
const LEGACY: Record<string, string> = { blue: 'ink', orange: 'amber', aqua: 'stone', yellow: 'amber', magenta: 'pink', green: 'stone', violet: 'pink' };
export const groupColor = (c?: string | null) => {
  const k = c && (GROUP_COLORS as readonly string[]).includes(c) ? c : LEGACY[c || ''] || 'stone';
  return `var(--group-${k})`;
};
export const GROUP_COLOR_LABELS: Record<string, () => string> = {
  red: () => t('Red'), amber: () => t('Amber'), pink: () => t('Pink'), stone: () => t('Grey'), ink: () => t('Black'),
};

export function GroupDot({ color, className }: { color?: string | null; className?: string }) {
  return <span className={cn('inline-block size-2 shrink-0 rounded-full', className)} style={{ background: groupColor(color) }} aria-hidden />;
}

export function GroupChip({ name, color, className, small }: { name: ReactNode; color?: string | null; className?: string; small?: boolean }) {
  return (
    <span className={cn('inline-flex max-w-full items-center gap-1.5 whitespace-nowrap rounded-full border bg-background px-2 py-0.5 font-medium text-foreground/80', small ? 'text-[11.5px]' : 'text-xs', className)}>
      <GroupDot color={color} />
      <span className="truncate">{name}</span>
    </span>
  );
}

// ------------------------------------------------------------------ stats

/** A KPI tile: label (with icon), big value + unit, a sub line, and room for a sparkline. */
export function StatCard({
  label, icon: Icon, value, unit, sub, children, className, href,
}: {
  label: ReactNode;
  icon?: LucideIcon | ComponentType<{ className?: string }>;
  value: ReactNode;
  unit?: ReactNode;
  sub?: ReactNode;
  children?: ReactNode;
  className?: string;
  href?: string;
}) {
  const body = (
    <CardContent className="flex h-full flex-col gap-3 p-5">
      <div className="flex items-start gap-2 text-sm font-medium leading-snug text-muted-foreground">
        {Icon && <Icon className="mt-0.5 size-4 shrink-0 max-sm:hidden" />}
        <span className="line-clamp-2">{label}</span>
      </div>
      <div className="flex items-baseline gap-1.5">
        <span className="text-3xl font-semibold tracking-tight tabular-nums">{value}</span>
        {unit && <span className="text-sm font-medium text-muted-foreground">{unit}</span>}
      </div>
      {sub && <div className="text-xs text-muted-foreground">{sub}</div>}
      {children && <div className="mt-auto">{children}</div>}
    </CardContent>
  );
  return (
    <Card className={cn('gap-0 py-0 shadow-card', href && 'transition-colors hover:border-foreground/20', className)}>
      {href ? <a href={href} className="h-full rounded-xl outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">{body}</a> : body}
    </Card>
  );
}

// ------------------------------------------------------------------ empty / error / loading

export function EmptyState({ icon: Icon, title, description, actions, className, compact }: {
  icon?: LucideIcon | ComponentType<{ className?: string }>;
  title?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
  compact?: boolean;
}) {
  return (
    <div className={cn('flex flex-col items-center justify-center text-center', compact ? 'gap-2 px-4 py-8' : 'gap-3 px-6 py-14', className)}>
      {Icon && (
        <span className={cn('grid place-items-center rounded-xl border bg-muted/60 text-muted-foreground shadow-card', compact ? 'size-9' : 'size-11')}>
          <Icon className={compact ? 'size-4' : 'size-5'} />
        </span>
      )}
      {title && <div className="font-semibold">{title}</div>}
      {description && <div className="max-w-md text-sm text-muted-foreground text-pretty">{description}</div>}
      {actions && <div className="mt-2 flex flex-wrap justify-center gap-2">{actions}</div>}
    </div>
  );
}

/** Failed to load: message + retry. */
export function ErrorState({ error, onRetry, className }: { error: unknown; onRetry?: () => void; className?: string }) {
  const status = (error as any)?.status;
  return (
    <Card className={cn('shadow-card', className)}>
      <EmptyState
        icon={AlertTriangle}
        title={status === 404 ? t('Not found') : t('Something went wrong')}
        description={error instanceof Error ? error.message : String(error ?? '')}
        actions={(
          <>
            {onRetry && status !== 404 && <Button variant="outline" onClick={onRetry}><RefreshCw />{t('Try again')}</Button>}
            <Button variant="ghost" asChild><a href="#/dashboard">{t('Go to dashboard')}</a></Button>
          </>
        )}
      />
    </Card>
  );
}

/** Placeholder while a page loads. */
export function PageLoading({ rows = 2 }: { rows?: number }) {
  return (
    <div className="flex flex-col gap-6" aria-busy="true" aria-label={t('Loading…')}>
      <div className="flex flex-col gap-2"><Skeleton className="h-7 w-56" /><Skeleton className="h-4 w-80 max-w-full" /></div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-32 rounded-xl" />)}</div>
      {Array.from({ length: rows }, (_, i) => <Skeleton key={i} className="h-72 rounded-xl" />)}
    </div>
  );
}

// ------------------------------------------------------------------ notices

const NOTICE_TONES = {
  info: { box: 'border-border bg-muted/50 text-foreground', icon: 'text-muted-foreground', Icon: Info },
  success: { box: 'border-success-border bg-success-soft text-foreground', icon: 'text-success', Icon: CheckCircle2 },
  warning: { box: 'border-warning-border bg-warning-soft text-foreground', icon: 'text-warning', Icon: AlertTriangle },
  danger: { box: 'border-danger-border bg-danger-soft text-foreground', icon: 'text-danger', Icon: AlertTriangle },
  brand: { box: 'border-brand-soft-strong bg-brand-soft text-foreground', icon: 'text-brand-text', Icon: Info },
} as const;

/** Inline callout: tone info (neutral) / success / warning / danger / brand. */
export function Notice({ tone = 'info', icon, title, children, actions, className }: {
  tone?: keyof typeof NOTICE_TONES;
  icon?: LucideIcon | ComponentType<{ className?: string }>;
  title?: ReactNode;
  children?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  const s = NOTICE_TONES[tone];
  const Icon = icon || s.Icon;
  return (
    <div role={tone === 'danger' ? 'alert' : undefined} className={cn('flex flex-col gap-3 rounded-lg border px-4 py-3 text-sm sm:flex-row sm:items-center', s.box, className)}>
      <div className="flex min-w-0 flex-1 gap-3">
        <Icon className={cn('mt-0.5 size-4 shrink-0', s.icon)} />
        <div className="min-w-0 flex-1">
          {title && <div className="font-medium">{title}</div>}
          {children && <div className={cn(title && 'mt-0.5 text-muted-foreground')}>{children}</div>}
        </div>
      </div>
      {actions && <div className="flex shrink-0 flex-wrap gap-2 pl-7 sm:pl-0">{actions}</div>}
    </div>
  );
}

// ------------------------------------------------------------------ small pieces

export function Kbd({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <kbd className={cn('pointer-events-none inline-flex h-5 min-w-5 select-none items-center justify-center gap-0.5 rounded border border-b-2 bg-background px-1 font-sans text-[11px] font-medium text-muted-foreground', className)}>
      {children}
    </kbd>
  );
}

/** Copy button with a short "copied" check. */
export function CopyButton({ value, label = t('Copy'), toast: toastText, size = 'icon-sm', variant = 'ghost', className, showLabel }: {
  value: string;
  label?: string;
  toast?: string;
  size?: 'icon-sm' | 'icon' | 'sm' | 'default' | 'icon-xs';
  variant?: 'ghost' | 'outline' | 'default' | 'secondary';
  className?: string;
  showLabel?: boolean;
}) {
  const [done, setDone] = useState(false);
  const timer = useRef<number>(0);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <Button
      type="button"
      size={showLabel ? (size.startsWith('icon') ? 'sm' : size) : size}
      variant={variant}
      className={className}
      aria-label={label}
      title={label}
      onClick={async () => {
        await copyText(value, toastText);
        setDone(true);
        clearTimeout(timer.current);
        timer.current = window.setTimeout(() => setDone(false), 1500);
      }}
    >
      {done ? <Check /> : <Copy />}
      {showLabel && label}
    </Button>
  );
}

/** A value (key, address, URL) with a copy button. */
export function Copyable({ value, display, mono = true, className }: { value: string; display?: ReactNode; mono?: boolean; className?: string }) {
  return (
    <span className={cn('group inline-flex max-w-full items-center gap-1', className)}>
      <span className={cn('min-w-0 truncate', mono && 'font-mono text-[12.5px]')} title={value}>{display ?? value}</span>
      <CopyButton value={value} size="icon-xs" className="shrink-0 text-muted-foreground opacity-70 group-hover:opacity-100" />
    </span>
  );
}

/** Label + control + hint + error, stacked. */
export function Field({ label, htmlFor, hint, error, children, className, optional }: {
  label?: ReactNode;
  htmlFor?: string;
  hint?: ReactNode;
  error?: ReactNode;
  children: ReactNode;
  className?: string;
  optional?: boolean;
}) {
  return (
    <div className={cn('grid gap-2', className)} data-invalid={error ? true : undefined}>
      {label && (
        <Label htmlFor={htmlFor} className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 leading-snug">
          {label}
          {optional && <span className="font-normal text-muted-foreground">{t('(optional)')}</span>}
        </Label>
      )}
      {children}
      {error ? <p className="text-[13px] text-danger" role="alert">{error}</p> : hint ? <p className="text-[13px] text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

/** Password input with a show/hide toggle and a Caps Lock hint. */
export function PasswordInput({ className, ref: outerRef, ...props }: React.ComponentProps<'input'>) {
  const [show, setShow] = useState(false);
  const [caps, setCaps] = useState(false);
  const ref = useRef<HTMLInputElement | null>(null);
  const setRef = (el: HTMLInputElement | null) => {
    ref.current = el;
    if (typeof outerRef === 'function') outerRef(el);
    else if (outerRef) (outerRef as React.RefObject<HTMLInputElement | null>).current = el;
  };
  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => setCaps(!!e.getModifierState?.('CapsLock'));
  return (
    <div className="grid gap-1.5">
      <div className="relative">
        <Input ref={setRef} {...props} type={show ? 'text' : 'password'} className={cn('pr-10', className)} onKeyUp={onKey} onKeyDown={(e) => { onKey(e); props.onKeyDown?.(e); }} />
        <button
          type="button"
          className="absolute inset-y-0 right-0 grid w-10 place-items-center rounded-r-md text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
          aria-label={show ? t('Hide password') : t('Show password')}
          title={show ? t('Hide password') : t('Show password')}
          onClick={() => { setShow((s) => !s); ref.current?.focus(); }}
        >
          {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
        </button>
      </div>
      {caps && <p className="flex items-center gap-1.5 text-[13px] text-warning"><AlertTriangle className="size-3.5" />{t('Caps Lock is on')}</p>}
    </div>
  );
}

/** Search box for a page. The "/" shortcut focuses it (data-search). */
export function SearchInput({ value, onChange, placeholder = t('Search…'), className, autoFocus }: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  className?: string;
  autoFocus?: boolean;
}) {
  return (
    <div className={cn('relative', className)}>
      <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input
        type="search"
        data-search
        autoFocus={autoFocus}
        value={value}
        placeholder={placeholder}
        aria-label={placeholder}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Escape' && value) { e.stopPropagation(); onChange(''); } }}
        className="pl-9 pr-10"
      />
      {!value && <Kbd className="absolute right-2.5 top-1/2 -translate-y-1/2 max-sm:hidden">/</Kbd>}
    </div>
  );
}

/** Avatar with initials and an online dot (clients). */
export function InitialsAvatar({ name, online, problem, className }: { name: string; online?: boolean; problem?: boolean; className?: string }) {
  const parts = String(name).replace(/[^\p{L}\p{N}\s]/gu, ' ').trim().split(/\s+/);
  const ini = ((parts[0]?.[0] || '?') + (parts.length > 1 ? parts[parts.length - 1][0] : parts[0]?.[1] || '')).toUpperCase();
  return (
    <span className={cn('relative grid size-9 shrink-0 place-items-center rounded-full bg-muted text-xs font-semibold text-foreground/80 ring-1 ring-border', className)} aria-hidden>
      {ini}
      {(online || problem) && (
        <span className="absolute -bottom-0.5 -right-0.5 grid size-3 place-items-center rounded-full bg-background">
          <span className={cn('size-2 rounded-full', problem ? 'bg-danger' : 'bg-online')} />
        </span>
      )}
    </span>
  );
}
