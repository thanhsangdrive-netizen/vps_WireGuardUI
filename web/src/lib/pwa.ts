// Installable app (PWA): registers the service worker and offers "Install app" where the browser
// supports it. Chrome, Edge and Android give an install prompt; iPhone and iPad Safari do not, so
// there the menu item shows the Add to Home Screen steps instead (see InstallHelpDialog).

let promptEvent: any = null;

const standalone = () => matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone === true;
export const appleMobile = () => /iphone|ipad|ipod/i.test(navigator.userAgent)
  || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

export function initPwa() {
  // Needs HTTPS (or localhost). With a self-signed certificate the browser refuses, and the app
  // simply works as a normal web page.
  if ('serviceWorker' in navigator && window.isSecureContext) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); promptEvent = e; });
  window.addEventListener('appinstalled', () => { promptEvent = null; });
}

/** True when an "Install app" entry makes sense right now. */
export const canInstall = () => !standalone() && (!!promptEvent || appleMobile());

/** Shows the browser's install prompt. Returns false when the caller must show manual steps. */
export async function promptInstall(): Promise<boolean> {
  if (!promptEvent) return false;
  const e = promptEvent;
  promptEvent = null;
  e.prompt();
  await e.userChoice.catch(() => {});
  return true;
}
