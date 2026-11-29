// "Install app": the browser's prompt, or the Add to Home Screen steps on iPhone and iPad.

import { t } from '@/i18n';
import { promptInstall } from '@/lib/pwa';
import { openDialog, useClosable } from '@/components/dialogs';
import { Steps } from '@/components/setup-command';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';

function InstallHelp({ close }: { close: () => void }) {
  const d = useClosable(close);
  return (
    <Dialog open={d.open} onOpenChange={d.onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('Install WireGuard UI')}</DialogTitle>
          <DialogDescription>{t('Add it to your Home Screen to open it full screen, like an app.')}</DialogDescription>
        </DialogHeader>
        <Steps>{[t('In Safari, tap the Share button'), t('Choose Add to Home Screen'), t('Tap Add')]}</Steps>
        <DialogFooter><Button onClick={d.dismiss} autoFocus>{t('Got it')}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export async function installApp() {
  if (await promptInstall()) return;
  openDialog((close) => <InstallHelp close={close} />);
}
