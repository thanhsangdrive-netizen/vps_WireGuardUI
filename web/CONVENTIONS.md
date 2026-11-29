# Web UI conventions

The web UI is React 19 + TypeScript + Tailwind CSS v4 + shadcn/ui, built with Vite into `../public`,
which the Node server serves. The server and the VPS install never need npm: the built files are
committed.

```
web/
  index.html, share.html      entry pages (the app, the public share page)
  public/                     copied as is: icons, logo, manifest, service worker, theme.js
  src/
    app/                      shell: providers, sign-in gate, sidebar, top bar, banners, palette, router, routes
    components/ui/            shadcn/ui components (generated, edit with care)
    components/               app-wide building blocks (see below)
    features/<area>/          pages and dialogs of one area
    i18n/                     t(), th(), tServer() and the Vietnamese dictionaries
    lib/                      api, query, format, notify, theme, types, pwa
    share/                    the public share page (/s/<token>)
```

## Pages

A page is `src/features/<area>/<name>-page.tsx` with a default export receiving `{ params, query }`
(`PageProps` from `@/app/routes`). It renders:

```tsx
<Page>
  <PageHeader title={t('Clients')} description={…} actions={<Button>…</Button>} />
  …cards…
</Page>
```

- Routes and the sidebar are in `src/app/routes.tsx` and `src/app/nav.ts`. Links are hash URLs:
  `<a href="#/clients/7">`, `navigate('#/clients/7')`, `setQuery({ tab: 'keys' })` (from `@/app/router`).
- Tabs that change the URL: `<Tabs value={query.tab || 'overview'} onValueChange={(v) => setQuery({ tab: v })}>`.
- Unsaved forms: `useUnsavedChanges(dirty)` asks before leaving.
- Signed-in state: `const app = useApp()` gives `user`, `status` (polled /api/status), `demo`,
  `changed()` (reload all data), `newClient()`, `refreshStatus()`, `openPalette()`.

## Data

TanStack Query, keyed by the API path:

```tsx
const { data, isLoading, error, refetch } = useApiQuery<Client[]>('/api/clients', { refetchInterval: 10_000 });
await post('/api/clients', body);      // get / post / put / del from '@/lib/api' (they throw ApiError)
invalidate('/api/clients');            // reload queries whose path starts with this
refreshAll();                          // or app.changed()
```

Show `<PageLoading />` while the first load runs and `<ErrorState error={error} onRetry={refetch} />` if it fails.

## Building blocks

- `@/components/ui/*`: Button (`loading` prop shows a spinner), Card, Badge, Input, Textarea, Select,
  Switch, Checkbox, RadioGroup, Tabs, Table, Dialog, AlertDialog, Sheet, DropdownMenu, Popover, Tooltip,
  Separator, Skeleton, Avatar, Progress, ScrollArea, Command, ToggleGroup, Collapsible, HoverCard.
- `@/components/common`: Page, PageHeader, SectionTitle, StatCard, EmptyState, ErrorState, PageLoading,
  Notice (info / warning / danger / brand callout), StatusDot, OnlineStatus, GroupDot, GroupChip,
  groupColor, GROUP_COLORS, Kbd, CopyButton, Copyable, Field, PasswordInput, SearchInput, InitialsAvatar.
- `@/components/charts`: TimeSeriesChart, ChartLegend, Sparkline, BarList, Heatmap, Meter, RangePicker,
  niceTicks, TRAFFIC_SERIES.
- `@/components/client-bits`: ClientStatus, clientStatus, ClientBadges, Pill, KIND_META.
- `@/components/activity`: EventList, EventItem, EventIcon, eventStyle, SessionTable.
- `@/components/setup-command`: CommandPanel, Steps, detectComputerOs, COMPUTER_OS.
- `@/components/dialogs`: `openDialog((close) => <MyDialog close={close} />)` with `useClosable(close)`,
  and `await confirm({ title, message, confirmLabel, danger, typeToConfirm })`.
- `@/lib/notify`: `notify.success(t('Saved'))`, `notify.error(err)`, `notify.warning(msg)`,
  `notifyResult(result, okText)` (shows the server's warning when there is one), `copyText(text)`.
- `@/lib/format`: fmtBytes, bytesParts, fmtRate, fmtNum, fmtPct, timeAgo, timeUntil, fmtDuration,
  fmtDate, fmtDateTime, fmtTime, initials, tz, downloadCsv, downloadBlob, RANGES, rangeLabel,
  rangeFormat, deltaLabel.
- Icons: `lucide-react`.

## Look and feel

- Modern SaaS: white cards (`<Card className="shadow-card">`) on the white page, thin borders,
  generous spacing (`gap-4`/`gap-6`), `text-2xl` page titles, `text-base` card titles, muted
  secondary text. Responsive grids: `grid gap-4 sm:grid-cols-2 xl:grid-cols-4`.
- Tables: shadcn Table inside a Card (`<Card className="gap-0 overflow-hidden py-0 shadow-card">`),
  row actions in a DropdownMenu behind a `MoreHorizontal` icon button, less important columns
  `hidden md:table-cell`. On phones, long tables become stacked rows or cards.
- Forms: short ones in a Dialog, long create or edit forms in a Sheet (`side="right"`,
  `className="sm:max-w-lg"`), with `Field` for label, hint and error. Footer buttons on the right:
  Cancel (outline or ghost), then the primary action. Destructive actions confirm first.
- Every action gives feedback: a loading button, then a toast. Empty lists get an `EmptyState`
  with the next step as a button.
- Keyboard: `/` focuses the page's `SearchInput` (it has `data-search`), Esc closes dialogs.

## Colour

Brand is WireGuard red. **No blue or purple anywhere, and green only for "good"** (online, connected,
running, success, allowed, done). Never use Tailwind palette colours (`blue-500`, `green-600`,
`emerald`, `sky`, `cyan`, `teal`, `indigo`, `violet`, `purple`, `lime`…) or hex colours in components.
Use the tokens only:

| Token | Use |
| --- | --- |
| `primary`, `brand`, `brand-text`, `brand-soft` | main actions, active states, links, highlights |
| `online` (via `StatusDot` / `OnlineStatus`) | the dot for live / online / connected / running |
| `success`, `success-soft`, `success-border`, `success-foreground` | good outcomes: success toasts, "On" and "Up to date" badges, allow rules, finished steps (`Notice tone="success"`, `Pill tone="success"`) |
| `warning`, `warning-soft`, `warning-border` | needs attention |
| `danger`, `danger-soft`, `danger-border`, `destructive` | errors, problems, delete |
| `muted`, `muted-foreground`, `foreground`, `border` | everything neutral |
| `chart-down`, `chart-up` (`TRAFFIC_SERIES`) | download / upload in charts |
| `groupColor(key)` / `GroupDot` | group identity, always next to the group name |

Status never relies on colour alone: a dot or icon always comes with a text label.

## Text and translations

- Every visible string goes through `t('English text', { vars })`; use `th()` when a placeholder
  holds markup (`th('Open {app}', { app: <strong>WireGuard</strong> })`). Server messages: `tServer(msg)`.
- English is the key. Reuse the exact English strings of the old UI (`legacy/js`, removed after the
  port) where the meaning is the same: they already have Vietnamese translations.
- New strings get a Vietnamese translation in the area's `src/i18n/vi-new-<area>.js`. Never use the
  em dash (U+2014) in UI text or translations.
- `node --test test/i18n.test.js` (project root) checks that every key used is translated.

## Checks

- `npm run typecheck` (in `web/`) must pass.
- `npm run build` writes `../public`; run it before committing.
- `npm run dev` serves the UI with hot reload and proxies `/api` to a server started with
  `npm run demo` in the project root (set `WGUI_DEV_API` for another address).
- Files use LF line endings.
