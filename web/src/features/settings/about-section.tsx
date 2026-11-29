// Settings → About: version and system information.

import { t, th } from '@/i18n';
import { fmtDate, fmtDuration } from '@/lib/format';
import { useApp } from '@/app/context';
import { SettingsCard, KeyValue, CardSkeleton } from './settings-card';

export function AboutSection() {
  const app = useApp();
  const st = app.status;
  if (!st) return <CardSkeleton lines={5} />;
  const sys: any = st.system || {};
  return (
    <SettingsCard
      title={(
        <span className="flex items-center gap-3.5">
          <img src="/logo.svg" alt="" width={44} height={44} className="size-11 rounded-xl shadow-card" />
          <span className="grid gap-0.5">
            <span className="text-[17px] font-semibold tracking-tight">WireGuard UI</span>
            <span className="text-sm font-normal text-muted-foreground">{t('Version {version}', { version: st.version })}</span>
            {st.build?.commit && (
              <span className="text-xs font-normal text-muted-foreground">
                {st.build.date
                  ? th('Build {commit} from {date}', { commit: <span className="font-mono">{st.build.commit}</span>, date: fmtDate(Date.parse(st.build.date)) })
                  : th('Build {commit}', { commit: <span className="font-mono">{st.build.commit}</span> })}
              </span>
            )}
          </span>
        </span>
      )}
    >
      <KeyValue
        rows={[
          [t('Host'), sys.hostname],
          [t('Operating system'), sys.platform],
          ['Node.js', sys.node],
          [t('App uptime'), fmtDuration((sys.appUptime || 0) * 1000)],
          [t('Mode'), st.mock ? t('Simulated (demo)') : t('Real system')],
          [t('Networks'), (
            <span key="n">
              {st.interfaces.map((i, n) => (
                <span key={i.id}>
                  {n > 0 && ', '}
                  <a href={`#/networks/${i.id}`} className="font-medium text-brand-text underline-offset-4 hover:underline">{i.name}</a>
                </span>
              ))}
            </span>
          )],
        ]}
      />
    </SettingsCard>
  );
}
