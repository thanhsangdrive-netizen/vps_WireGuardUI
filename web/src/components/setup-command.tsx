// The one-line setup command for computers: steps + command box.
// Used by the admin's Connect dialog and by the public share page.

import type { ReactNode } from 'react';
import { ChevronRight, Copy } from 'lucide-react';
import { t, th } from '@/i18n';
import { copyText } from '@/lib/notify';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { CopyButton, Kbd, Notice } from '@/components/common';

export const COMPUTER_OS = ['windows', 'macos', 'linux'] as const;
export type ComputerOs = (typeof COMPUTER_OS)[number];

/** The computer system this browser runs on, or null for phones and tablets. */
export function detectComputerOs(ua = navigator.userAgent): ComputerOs | null {
  if (/Android|iPhone|iPad|iPod/i.test(ua)) return null;
  if (/Windows/i.test(ua)) return 'windows';
  // iPadOS asks for desktop pages as "Macintosh" but has a touch screen
  if (/Macintosh|Mac OS X/i.test(ua)) return navigator.maxTouchPoints > 1 ? null : 'macos';
  if (/Linux|X11|CrOS/i.test(ua)) return 'linux';
  return null;
}

/** Numbered steps with round counters. */
export function Steps({ children }: { children: ReactNode[] }) {
  return (
    <ol className="grid gap-3">
      {children.map((c, i) => (
        <li key={i} className="flex gap-3 text-sm">
          <span className="grid size-6 shrink-0 place-items-center rounded-full bg-brand-soft text-xs font-semibold text-brand-text">{i + 1}</span>
          <span className="pt-0.5 text-pretty">{c}</span>
        </li>
      ))}
    </ol>
  );
}

function osSteps(os: ComputerOs): ReactNode[] {
  if (os === 'windows') {
    return [
      th('Open the Start menu, type {app}, right-click it and choose {run}.', { app: <strong>PowerShell</strong>, run: <strong>{t('Run as administrator')}</strong> }),
      th('Paste the command and press {enter}. It connects in about a minute.', { enter: <strong>Enter</strong> }),
    ];
  }
  if (os === 'macos') {
    return [
      th('Open {app}: press {keys}, type Terminal and press Enter.', { app: <strong>Terminal</strong>, keys: <><Kbd>⌘</Kbd> <Kbd>Space</Kbd></> }),
      th('Paste the command and press {enter}. Type your Mac password if it asks.', { enter: <strong>Enter</strong> }),
    ];
  }
  return [
    t('Open a terminal on the computer.'),
    th('Paste the command and press {enter}. It asks for your password (sudo).', { enter: <strong>Enter</strong> }),
  ];
}

function Disclosure({ title, children }: { title: ReactNode; children: ReactNode }) {
  return (
    <Collapsible className="group/c rounded-lg border">
      <CollapsibleTrigger className="flex w-full items-center gap-2 px-3.5 py-2.5 text-left text-sm font-medium hover:bg-muted/50 rounded-lg">
        <ChevronRight className="size-4 text-muted-foreground transition-transform group-data-[state=open]/c:rotate-90" />
        {title}
      </CollapsibleTrigger>
      <CollapsibleContent className="grid gap-3 px-3.5 pb-3.5 text-sm">{children}</CollapsibleContent>
    </Collapsible>
  );
}

function CommandRow({ label, text }: { label: string; text: string }) {
  return (
    <div className="grid gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <strong className="text-sm">{label}</strong>
        <CopyButton value={text} size="sm" showLabel label={t('Copy')} />
      </div>
      <pre className="code-block">{text}</pre>
    </div>
  );
}

/** How to turn the VPN off and on again later: the server's commands, each with a copy button. */
function ToggleHelp({ os, cmd, audience }: { os: ComputerOs; cmd: any; audience: 'admin' | 'user' }) {
  const sw = cmd.toggle && cmd.toggle[os];
  if (!sw) return null;
  const where = {
    windows: t('Run these in PowerShell opened with Run as administrator.'),
    macos: t('If the VPN was added to the WireGuard app, turn it off and on with the WireGuard icon in the menu bar. If the command installed it with Homebrew, run these in Terminal:'),
    linux: t('Run these in a terminal.'),
  }[os];
  return (
    <Disclosure title={t('How to turn the VPN off or on later')}>
      <p className="text-muted-foreground">{where}</p>
      <CommandRow label={t('Turn off')} text={sw.off} />
      <CommandRow label={t('Turn on again')} text={sw.on} />
      <p className="text-muted-foreground">{t('Once turned off, it stays off after a restart. Once turned on again, it starts by itself after a restart.')}</p>
      {audience === 'admin' && (
        <p className="text-muted-foreground">{t('Disabling the device in this panel does not turn the VPN off on the computer: what goes through the VPN stops working until it is turned off there.')}</p>
      )}
    </Disclosure>
  );
}

/**
 * cmd: the API answer ({ windows, macos, linux, windowsSource, toggle, secure, expiresAt }).
 * audience: 'admin' (Connect dialog) or 'user' (share page) only changes the wording of warnings.
 */
export function CommandPanel({ os, cmd, hint, audience = 'admin' }: { os: ComputerOs; cmd: any; hint?: ReactNode; audience?: 'admin' | 'user' }) {
  return (
    <div className="grid gap-4">
      <p className="text-sm text-muted-foreground">{t('One command installs the official WireGuard app, adds this profile and connects. No files to download.')}</p>
      <Steps>{osSteps(os)}</Steps>
      {os === 'macos' && (
        <p className="text-sm text-muted-foreground">{t('If the WireGuard app is installed, the profile opens in it: click Allow, then Activate. Otherwise the command installs WireGuard with Homebrew, or opens the App Store and adds the profile as soon as the app is installed.')}</p>
      )}
      <div className="overflow-hidden rounded-lg border bg-muted/40">
        <pre className="max-h-40 overflow-auto px-3.5 py-3 font-mono text-[12.5px] leading-relaxed whitespace-pre-wrap break-all scroll-thin" data-cmd={os}>{cmd[os]}</pre>
        <div className="flex justify-end border-t bg-background/60 px-2.5 py-2">
          <Button size="sm" data-cmd-copy={os} onClick={() => copyText(cmd[os], t('Command copied'))}><Copy />{t('Copy command')}</Button>
        </div>
      </div>
      {os === 'windows' && cmd.windowsSource && (
        <Disclosure title={t('What does this command run?')}>
          <pre className="code-block max-h-64 overflow-auto scroll-thin">{cmd.windowsSource}</pre>
          <p className="text-muted-foreground">{t('It downloads the setup script from this panel once, then installs WireGuard from download.wireguard.com (checking its signature) and adds the profile.')}</p>
        </Disclosure>
      )}
      <ToggleHelp os={os} cmd={cmd} audience={audience} />
      {!cmd.secure && (
        <Notice tone="warning">
          {audience === 'admin'
            ? t('This panel is opened over plain HTTP, so the profile travels unencrypted. Use HTTPS for setup commands.')
            : t('This page is not encrypted (HTTP). Ask your administrator to switch the VPN panel to HTTPS.')}
        </Notice>
      )}
      {hint && <div className="text-sm text-muted-foreground">{hint}</div>}
    </div>
  );
}
