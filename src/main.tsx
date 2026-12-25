import { lazy, StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import './index.css'
import App from './App.tsx'
import {
  CLIENT_ERROR_URL,
  createReportingCaches,
  reactErrorHandlers,
  reportUnhandledErrors,
  sendKeptReport,
  startReporting,
} from '@/lib/report'
import { supabase } from '@/lib/supabase'
import { Toaster } from '@/components/ui/sonner'
import { TooltipProvider } from '@/components/ui/tooltip'

// Tell the maintainers when something breaks (issue #138). Development stays
// silent: the receiver accepts only the production and preview sites.
startReporting({
  url: import.meta.env.PROD ? CLIENT_ERROR_URL : null,
  getToken: async () => (await supabase.auth.getSession()).data.session?.access_token ?? null,
})
reportUnhandledErrors(window)
supabase.auth.onAuthStateChange((event) => {
  // Supabase holds its session lock during this callback, so read the session later.
  if (event === 'SIGNED_IN' || event === 'INITIAL_SESSION') setTimeout(sendKeptReport, 0)
})

const queryClient = new QueryClient({
  ...createReportingCaches(),
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      gcTime: 10 * 60_000,
      refetchOnWindowFocus: true,
      refetchOnReconnect: true,
      retry: 1,
    },
  },
})

// Dev-only chart probe: `npm run dev` then open /__charts to see the three
// chart primitives with fixture data and no Supabase session. Used to verify a
// charting-library upgrade in a real browser.
// Keep the import dynamic and behind DEV: a normal import leaves the whole
// charting library in the first download, even though the probe never renders
// in production (issue #149). Guarded by scripts/check-entry-size.sh.
const ChartProbe = import.meta.env.DEV
  ? lazy(() => import('./dev/ChartProbe').then((m) => ({ default: m.ChartProbe })))
  : null
const isChartProbe = ChartProbe !== null && window.location.pathname === '/__charts'

createRoot(document.getElementById('root')!, reactErrorHandlers).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <TooltipProvider delayDuration={200}>
          {isChartProbe && ChartProbe ? (
            <Suspense fallback={null}>
              <ChartProbe />
            </Suspense>
          ) : (
            <App />
          )}
        </TooltipProvider>
      </BrowserRouter>
      <Toaster />
    </QueryClientProvider>
  </StrictMode>,
)
