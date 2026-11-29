// Keyboard shortcuts: Ctrl/⌘ K palette, n new client, / search, ? help, g + letter to go to a page.

import { useEffect } from 'react';
import { t } from '@/i18n';
import { dialogOpen, openDialog, useClosable } from '@/components/dialogs';
import { Kbd } from '@/components/common';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { NAV_FLAT, MOD } from './nav';
import { navigate } from './router';

function ShortcutsDialog({ close }: { close: () => void }) {
  const d = useClosable(close);
  const rows: [string, string][] = [
    [`${MOD} K`, t('Open the command palette')],
    ['/', t('Search on this page')],
    ['n', t('New client')],
    ...NAV_FLAT.filter((n) => n.keys).map((n) => [n.keys!, t('Go to {page}', { page: n.label })] as [string, string]),
    ['?', t('Show this list')],
    ['Esc', t('Close dialogs and menus')],
  ];
  return (
    <Dialog open={d.open} onOpenChange={d.onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('Keyboard shortcuts')}</DialogTitle>
          <DialogDescription className="sr-only">{t('Keyboard shortcuts')}</DialogDescription>
        </DialogHeader>
        <div className="-mx-1 divide-y">
          {rows.map(([k, label]) => (
            <div key={label} className="flex items-center justify-between gap-4 px-1 py-2 text-sm">
              <span>{label}</span>
              <span className="flex gap-1">{k.split(' ').map((x, i) => <Kbd key={i}>{x}</Kbd>)}</span>
            </div>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}

export const showShortcuts = () => openDialog((close) => <ShortcutsDialog close={close} />);

export function useShortcuts({ openPalette, newClient }: { openPalette: () => void; newClient: () => void }) {
  useEffect(() => {
    let pendingG = 0;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        openPalette();
        return;
      }
      const el = e.target as HTMLElement;
      const typing = el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName);
      if (typing || e.metaKey || e.ctrlKey || e.altKey || dialogOpen()) return;
      if (pendingG && Date.now() - pendingG < 1200) {
        pendingG = 0;
        const nav = NAV_FLAT.find((n) => n.keys === `g ${e.key}`);
        if (nav) { e.preventDefault(); navigate(nav.href); }
        return;
      }
      if (e.key === 'g') { pendingG = Date.now(); return; }
      if (e.key === '?') { e.preventDefault(); showShortcuts(); return; }
      if (e.key === 'n') { e.preventDefault(); newClient(); return; }
      if (e.key === '/') {
        e.preventDefault();
        const search = document.querySelector<HTMLElement>('#view [data-search]');
        if (search) search.focus();
        else openPalette();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [openPalette, newClient]);
}
