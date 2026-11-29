// Settings → Metrics: Prometheus and JSON endpoints with a bearer token.

import { get, post, put } from '../api.js';
import { html, icon, button, toast, copyable, copyText, fmtDateTime, busy, confirmDialog, t, th } from '../ui.js';

export async function mountMetrics(box) {
  let state = await get('/api/metrics/settings');
  let freshToken = null; // shown once, right after it is created

  const promUrl = `${location.origin}/api/metrics/prometheus`;
  const jsonUrl = `${location.origin}/api/metrics/json`;

  function scrapeConfig(token) {
    const u = new URL(location.origin);
    return `scrape_configs:
  - job_name: wireguard
    scheme: ${u.protocol.replace(':', '')}
    metrics_path: /api/metrics/prometheus
    authorization:
      credentials: ${token || '<your-metrics-token>'}${u.protocol === 'https:' ? `
    tls_config:
      insecure_skip_verify: true   # ${t('remove when the panel has a trusted certificate')}` : ''}
    static_configs:
      - targets: ['${u.host}']`;
  }

  function render() {
    const curl = `curl -s${location.protocol === 'https:' ? 'k' : ''} -H "Authorization: Bearer ${freshToken || '<token>'}" ${jsonUrl}`;
    box.innerHTML = String(html`
      <section class="card">
        <div class="card-head"><h2>${t('Metrics endpoints')}</h2>
          ${state.enabled ? html`<span class="badge good">${icon('check')}${t('On')}</span>` : html`<span class="badge">${t('Off')}</span>`}</div>
        <div class="card-body stack" style="gap:16px">
          <p class="text-2 small" style="max-width:640px">${t('Let Prometheus, Grafana or your own scripts read live numbers: interfaces up, peers configured, enabled and connected, bytes sent and received per client, latest handshake, data limits. The metric names match wg-easy, so its Grafana dashboards work as they are.')}</p>
          <label class="switch"><input type="checkbox" data-enabled ${state.enabled ? 'checked' : ''}><span class="track"></span><span>${th('Turn on {prom} and {json}', { prom: html`<code>/api/metrics/prometheus</code>`, json: html`<code>/api/metrics/json</code>` })}</span></label>
          <dl class="kv">
            <dt>Prometheus</dt><dd>${copyable(promUrl)}</dd>
            <dt>JSON</dt><dd>${copyable(jsonUrl)}</dd>
            <dt>${t('Token')}</dt><dd>${state.hasToken ? html`${t('Created {date}', { date: fmtDateTime(state.tokenCreatedAt) })}` : html`<span style="color:var(--warning-text)">${t('None yet')}</span>`}</dd>
          </dl>
          ${freshToken ? html`<div class="banner info">${icon('key')}<div class="grow stack" style="gap:8px">
              <strong>${t('Your new token. Copy it now: it is not shown again.')}</strong>
              <div>${copyable(freshToken)}</div></div></div>` : ''}
          <div class="row wrap" style="gap:8px">
            ${button({ label: state.hasToken ? t('Replace token') : t('Create token'), icon: 'key', variant: state.hasToken ? 'secondary' : 'primary', attrs: { 'data-token': true } })}
          </div>
        </div>
      </section>
      <section class="card">
        <div class="card-head"><h2>${t('Prometheus scrape config')}</h2><span class="spacer"></span>
          ${button({ label: t('Copy'), icon: 'copy', size: 'sm', attrs: { 'data-copy-scrape': true } })}</div>
        <div class="card-body stack" style="gap:12px">
          <pre class="config">${scrapeConfig(freshToken)}</pre>
          <div class="small text-2">${t('Try the JSON endpoint from a terminal:')}</div>
          <pre class="config">${curl}</pre>
        </div>
      </section>`);
    box.querySelector('[data-enabled]').addEventListener('change', async (e) => {
      try {
        state = await put('/api/metrics/settings', { enabled: e.target.checked });
        toast(state.enabled ? t('Metrics endpoints on') : t('Metrics endpoints off'));
        if (state.enabled && !state.hasToken) await createToken();
        else render();
      } catch (err) {
        toast(err.message, 'error');
      }
    });
    box.querySelector('[data-token]').addEventListener('click', async (e) => {
      if (state.hasToken) {
        const ok = await confirmDialog({
          title: t('Replace the metrics token?'),
          message: t('The current token stops working at once. Update Prometheus and your scripts with the new one.'),
          confirmLabel: t('Replace token'),
          danger: true,
        });
        if (!ok) return;
      }
      await busy(e.currentTarget, createToken);
    });
    box.querySelector('[data-copy-scrape]').addEventListener('click', () => copyText(scrapeConfig(freshToken), t('Scrape config copied')));
  }

  async function createToken() {
    const res = await post('/api/metrics/token');
    freshToken = res.token;
    state = { enabled: res.enabled, hasToken: res.hasToken, tokenCreatedAt: res.tokenCreatedAt };
    render();
  }

  render();
}
