import { useEffect, useState, type FormEvent } from 'react';
import { Plus, QrCode, Trash2, RefreshCw, Download } from 'lucide-react';
import { api, post } from '@/lib/api';
import { t } from '@/i18n';
import { notify } from '@/lib/notify';
import { openDialog, useClosable, confirm } from '@/components/dialogs';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { CopyButton } from '@/components/common';

type Peer = { publicKey: string; allowedIps: string; latestHandshake: number; rx: number; tx: number; name: string; clientAddress?: string | null; managed: boolean };
type Tunnel = { interfaceName: string; address: string; port: number; endpoint: string | null; serverPublicKey: string; peers: Peer[] };
type NewPeer = { publicKey: string; name: string; address: string; config: string };

export function openHoneyPeerManager(iface: string, initialQrKey = '') {
  openDialog((close) => <HoneyPeerDialog iface={iface} initialQrKey={initialQrKey} close={close} />);
}

function HoneyPeerDialog({ iface, initialQrKey, close }: { iface: string; initialQrKey: string; close: () => void }) {
  const d = useClosable(close);
  const [data, setData] = useState<Tunnel | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [newPeer, setNewPeer] = useState<NewPeer | null>(null);
  const [qrKey, setQrKey] = useState(initialQrKey);
  const [allowed, setAllowed] = useState<Record<string, string>>({});
  const [names, setNames] = useState<Record<string, string>>({});
  const endpoint = '/api/honey-peers/' + encodeURIComponent(iface);
  const load = async () => {
    try { const x = await api<Tunnel>(endpoint); setData(x); setAllowed(Object.fromEntries(x.peers.map(p => [p.publicKey, p.allowedIps]))); setNames(Object.fromEntries(x.peers.map(p => [p.publicKey, p.name]))); }
    catch (e) { notify.error(e); }
  };
  useEffect(() => { void load(); }, [iface]);

  const add = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true);
    try {
      const p = await post<NewPeer>(endpoint, { name });
      setNewPeer(p); setQrKey(p.publicKey); setName('');
      await load();
      notify.success(t('Router client created. Scan the QR code on the Router.'));
    } catch (e) { notify.error(e); }
    finally { setBusy(false); }
  };
  const update = async (p: Peer) => {
    setBusy(true);
    try { await api(endpoint, { method: 'PUT', body: { publicKey: p.publicKey, allowedIps: allowed[p.publicKey] || p.allowedIps, name: names[p.publicKey] || p.name } }); await load(); notify.success(t('Peer updated')); }
    catch (e) { notify.error(e); }
    finally { setBusy(false); }
  };
  const remove = async (p: Peer) => {
    if (!await confirm({ title: t('Remove peer {name}?', { name: p.name }), message: t('This disconnects its Router.'), confirmLabel: t('Remove'), danger: true })) return;
    setBusy(true);
    try { await api(endpoint, { method: 'DELETE', body: { publicKey: p.publicKey } }); if (qrKey === p.publicKey) setQrKey(''); await load(); notify.success(t('Peer removed')); }
    catch (e) { notify.error(e); }
    finally { setBusy(false); }
  };
  const configHref = (key: string) => endpoint + '/config?publicKey=' + encodeURIComponent(key);
  const qrHref = (key: string) => endpoint + '/qr.svg?publicKey=' + encodeURIComponent(key);

  return (
    <Dialog open={d.open} onOpenChange={d.onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t('Honey tunnel clients')} · <span className="font-mono">{iface}</span></DialogTitle>
          <DialogDescription>{t('Create a Router peer, scan its WireGuard QR, and manage peers on this dedicated tunnel. This does not modify wg0.')}</DialogDescription>
        </DialogHeader>
        {data && <div className="rounded-lg border bg-muted/30 p-3 text-sm"><div>{t('Server address')}: <span className="font-mono">{data.address}</span></div><div>{t('Endpoint')}: <span className="font-mono">{data.endpoint || t('Set WGUI_PUBLIC_HOST on the VPS')}</span></div></div>}
        <form onSubmit={add} className="flex gap-2">
          <Input value={name} onChange={e => setName(e.target.value)} placeholder={t('Router name, e.g. Honey-R7')} required maxLength={64} />
          <Button type="submit" loading={busy}><Plus />{t('Create Router peer')}</Button>
        </form>
        {newPeer && <div className="grid gap-3 rounded-lg border p-3 sm:grid-cols-[160px_1fr]">
          <div className="flex flex-col items-center gap-2"><img className="size-36 bg-white p-2" src={qrHref(newPeer.publicKey)} alt={t('WireGuard QR code for {name}', { name: newPeer.name })} /><span className="text-xs text-muted-foreground">{newPeer.address}</span></div>
          <div className="grid content-start gap-2"><div className="font-medium">{t('Scan this QR in the Router WireGuard client')}</div><p className="text-xs text-muted-foreground">{t('The client private key is stored securely on the VPS so this QR/config can be reopened later.')}</p><div className="flex flex-wrap gap-2"><Button variant="outline" size="sm" asChild><a href={configHref(newPeer.publicKey)} download={newPeer.name + '.conf'}><Download />{t('Download .conf')}</a></Button><CopyButton value={newPeer.config} label={t('Copy config')} showLabel /></div></div>
        </div>}
        <div className="grid gap-2">
          <div className="flex items-center"><h3 className="font-semibold">{t('Peers')} ({data?.peers.length ?? '…'})</h3><span className="flex-1" /><Button variant="ghost" size="sm" onClick={() => void load()}><RefreshCw />{t('Refresh')}</Button></div>
          {data?.peers.map(p => <div key={p.publicKey} className="grid gap-2 rounded-lg border p-3">
            <div className="flex items-center gap-2"><div className="min-w-0 flex-1 font-medium">{names[p.publicKey] || p.name}</div><span className="text-xs text-muted-foreground">{p.managed ? t('QR available') : t('Imported peer')}</span></div>
            <div className="break-all font-mono text-xs text-muted-foreground">{p.publicKey}</div>
            <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_auto]"><Input value={names[p.publicKey] ?? p.name} onChange={e => setNames(v => ({ ...v, [p.publicKey]: e.target.value }))} maxLength={64} placeholder={t('Router name')} /><Input className="font-mono text-xs" value={allowed[p.publicKey] ?? p.allowedIps} onChange={e => setAllowed(v => ({ ...v, [p.publicKey]: e.target.value }))} /><Button variant="outline" size="sm" loading={busy} onClick={() => void update(p)}>{t('Save')}</Button></div>
            <div className="flex flex-wrap gap-2">{p.managed && <><Button variant="outline" size="sm" onClick={() => setQrKey(qrKey === p.publicKey ? '' : p.publicKey)}><QrCode />{t('Show QR')}</Button><Button variant="outline" size="sm" asChild><a href={configHref(p.publicKey)} download={p.name + '.conf'}><Download />{t('Config')}</a></Button></>}<Button variant="destructive" size="sm" onClick={() => void remove(p)}><Trash2 />{t('Remove')}</Button></div>
            {qrKey === p.publicKey && p.managed && <img className="mx-auto size-44 bg-white p-2" src={qrHref(p.publicKey)} alt={t('WireGuard QR')} />}
          </div>)}
          {data && !data.peers.length && <p className="text-sm text-muted-foreground">{t('No peers on this interface yet.')}</p>}
        </div>
        <DialogFooter><Button variant="outline" onClick={d.dismiss}>{t('Close')}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
