// Public share page (/s/<token>): standalone, no sign-in and no app shell.
import '@fontsource-variable/inter';
import '../index.css';
import '@/lib/theme';
import { createRoot } from 'react-dom/client';
import { TooltipProvider } from '@/components/ui/tooltip';
import { Toaster } from '@/components/ui/sonner';
import { SharePage } from './share-page';

createRoot(document.getElementById('root')!).render(
  <TooltipProvider delayDuration={300}>
    <SharePage />
    <Toaster position="bottom-center" />
  </TooltipProvider>,
);
