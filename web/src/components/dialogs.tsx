// Imperative dialogs, for flows that start from a click anywhere (menu item, palette, banner):
//
//   openDialog((close) => <MyDialog onClose={close} />);           // render any dialog
//   const ok = await confirm({ title, message, confirmLabel, danger: true });
//   const ok = await confirm({ ..., typeToConfirm: client.name });  // user must type the name
//
// <DialogHost /> is mounted once by the app (and by the share page).
// A dialog given to openDialog gets close(); with useClosable(close) it keeps its close animation:
//   function MyDialog({ close }) {
//     const d = useClosable(close);
//     return <Dialog open={d.open} onOpenChange={d.onOpenChange}>… <Button onClick={d.dismiss}>OK</Button></Dialog>;
//   }

import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { AlertTriangle } from 'lucide-react';
import { t, th } from '@/i18n';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';

type Entry = { id: number; render: (close: () => void) => ReactNode };
let entries: Entry[] = [];
let seq = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((fn) => fn());

/** Show a dialog. Returns a function that removes it. */
export function openDialog(render: (close: () => void) => ReactNode): () => void {
  const id = ++seq;
  // Wait for the close animation before unmounting
  const close = () => { setTimeout(() => { entries = entries.filter((e) => e.id !== id); emit(); }, 200); };
  entries = [...entries, { id, render: () => render(close) }];
  emit();
  return close;
}

/** open / onOpenChange for a dialog opened with openDialog, plus dismiss() for its buttons. */
export function useClosable(close: () => void) {
  const [open, setOpen] = useState(true);
  const onOpenChange = (o: boolean) => { setOpen(o); if (!o) close(); };
  return { open, onOpenChange, dismiss: () => onOpenChange(false) };
}

/** Remove every open dialog (signing out). */
export function closeAllDialogs() {
  entries = [];
  emit();
}

/** True while any imperative dialog is open (keyboard shortcuts stay quiet). */
export const dialogOpen = () => entries.length > 0 || !!document.querySelector('[role="dialog"], [role="alertdialog"]');

export function DialogHost() {
  const list = useSyncExternalStore(
    (fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
    () => entries,
  );
  return <>{list.map((e) => <DialogSlot key={e.id} entry={e} />)}</>;
}

function DialogSlot({ entry }: { entry: Entry }) {
  return <>{entry.render(() => {})}</>;
}

export interface ConfirmOptions {
  title: string;
  message?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  /** The user must type this text before confirming (deleting something important). */
  typeToConfirm?: string | null;
}

export function confirm(opts: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => {
    openDialog((close) => <ConfirmDialog {...opts} onDone={(ok) => { resolve(ok); close(); }} />);
  });
}

function ConfirmDialog({ title, message, confirmLabel = t('Confirm'), cancelLabel = t('Cancel'), danger, typeToConfirm, onDone }: ConfirmOptions & { onDone: (ok: boolean) => void }) {
  const [open, setOpen] = useState(true);
  const [typed, setTyped] = useState('');
  const [answered, setAnswered] = useState<boolean | null>(null);
  useEffect(() => { if (!open) onDone(!!answered); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const blocked = !!typeToConfirm && typed.trim() !== typeToConfirm;
  return (
    <AlertDialog open={open} onOpenChange={(o) => { if (!o) setOpen(false); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <div className="flex items-start gap-3">
            {danger && (
              <span className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-full bg-danger-soft text-danger">
                <AlertTriangle className="size-4.5" />
              </span>
            )}
            <div className="grid gap-1.5 text-left">
              <AlertDialogTitle>{title}</AlertDialogTitle>
              {message ? <AlertDialogDescription asChild><div className="text-sm text-muted-foreground">{message}</div></AlertDialogDescription> : <AlertDialogDescription className="sr-only">{title}</AlertDialogDescription>}
            </div>
          </div>
        </AlertDialogHeader>
        {typeToConfirm && (
          <div className="grid gap-2">
            <Label htmlFor="confirm-type" className="text-muted-foreground font-normal">
              {th('Type {word} to confirm', { word: <code className="rounded bg-muted px-1 py-0.5 font-mono text-foreground">{typeToConfirm}</code> })}
            </Label>
            <Input id="confirm-type" autoFocus autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} />
          </div>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel>{cancelLabel}</AlertDialogCancel>
          <AlertDialogAction
            disabled={blocked}
            className={cn(danger && buttonVariants({ variant: 'destructive' }))}
            onClick={() => { setAnswered(true); }}
          >
            {confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
