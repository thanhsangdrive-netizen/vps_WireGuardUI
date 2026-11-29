// Installable app (PWA): registers the service worker and offers "Install app" where the
// browser supports it. Chrome, Edge and Android give an install prompt; iPhone and iPad Safari
// do not, so there the menu item shows the Add to Home Screen steps instead.

import { html, t, modal, button } from './ui.js';

let promptEvent = null;

const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const appleMobile = () => /iphone|ipad|ipod/i.test(navigator.userAgent)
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

export async function installApp() {
  if (promptEvent) {
    const e = promptEvent;
    promptEvent = null;
    e.prompt();
    await e.userChoice.catch(() => {});
    return;
  }
  const m = modal({
    title: t('Install WireGuard UI'),
    sub: t('Add it to your Home Screen to open it full screen, like an app.'),
    body: html`<ol class="steps">
      <li>${t('In Safari, tap the Share button')}</li>
      <li>${t('Choose Add to Home Screen')}</li>
      <li>${t('Tap Add')}</li></ol>`,
    foot: button({ label: t('Got it'), variant: 'primary', attrs: { 'data-close': true } }),
  });
  m.el.querySelector('[data-close]')?.focus();
}
