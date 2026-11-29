// Toasts and clipboard. Toasts are sonner's: notify.success / notify.error / notify.warning.

import { toast } from 'sonner';
import { t, tServer } from '@/i18n';
import { errorMessage } from './api';

export const notify = {
  success: (message: string) => toast.success(message),
  info: (message: string) => toast(message),
  warning: (message: string, duration = 7000) => toast.warning(message, { duration }),
  error: (err: unknown) => toast.error(errorMessage(err), { duration: 6500 }),
};

/** A server answer may carry a warning (applied, but with a catch): show it instead of the success text. */
export function notifyResult(result: any, okMessage?: string) {
  if (result && result.warning) notify.warning(tServer(result.warning));
  else if (okMessage) notify.success(okMessage);
}

export async function copyText(text: string, label = t('Copied to clipboard')) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // Plain HTTP pages have no clipboard API: fall back to a hidden textarea
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.append(ta);
    ta.select();
    try { document.execCommand('copy'); } catch { /* ignore */ }
    ta.remove();
  }
  notify.success(label);
}
