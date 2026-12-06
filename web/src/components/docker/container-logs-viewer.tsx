import { useEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { t } from '@/i18n';
import { Button } from '@/components/ui/button';

type ContainerLogsViewerProps = {
  title: string;
  content: string;
  loading?: boolean;
  error?: string | null;
  onRefresh: () => void | Promise<unknown>;
  description?: string;
};

export function ContainerLogsViewer({ title, content, loading = false, error, onRefresh, description }: ContainerLogsViewerProps) {
  const [autoRefresh, setAutoRefresh] = useState(true);
  const refreshRef = useRef(onRefresh);
  const outputRef = useRef<HTMLPreElement>(null);
  const shouldStickRef = useRef(true);

  useEffect(() => { refreshRef.current = onRefresh; }, [onRefresh]);
  useEffect(() => {
    if (!autoRefresh) return;
    const timer = window.setInterval(() => { void refreshRef.current(); }, 5000);
    return () => window.clearInterval(timer);
  }, [autoRefresh]);

  useEffect(() => {
    const node = outputRef.current;
    if (node && shouldStickRef.current) node.scrollTop = node.scrollHeight;
  }, [content]);

  return (
    <section className="grid min-h-0 gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h3 className="font-semibold">{title}</h3>
          {description && <p className="text-xs text-muted-foreground">{description}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <input type="checkbox" checked={autoRefresh} onChange={(e) => setAutoRefresh(e.target.checked)} />
            {t('Auto refresh (5s)')}
          </label>
          <Button size="sm" variant="outline" onClick={() => void onRefresh()} loading={loading}>
            <RefreshCw className="size-3.5" />{t('Refresh logs')}
          </Button>
        </div>
      </div>
      {error && <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 p-2 text-sm text-destructive">{error}</p>}
      <div
        ref={outputRef}
        onScroll={(e) => {
          const node = e.currentTarget;
          shouldStickRef.current = node.scrollHeight - node.scrollTop - node.clientHeight < 48;
        }}
        className="max-h-[60vh] min-h-48 overflow-auto rounded-md bg-neutral-950 p-3 text-xs text-neutral-100"
      >
        {loading && !content ? <p className="text-neutral-400">{t('Loading logs…')}</p>
          : content ? <pre className="whitespace-pre-wrap break-all font-mono">{content}</pre>
          : <p className="text-neutral-400">{t('No log output. The container may not have emitted stdout/stderr, or Docker returned an empty log stream.')}</p>}
      </div>
    </section>
  );
}
