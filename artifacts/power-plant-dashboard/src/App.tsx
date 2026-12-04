import { type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ErrorBoundary } from '@/components/error-boundary';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import { DashboardShell } from '@/components/dashboard-shell';
import EventsPage from '@/pages/events';
import GridCurvesPage from '@/pages/grid-curves';
import PlantDetailPage from '@/pages/plant-detail';
import PortfolioPage from '@/pages/portfolio';
import NotFound from '@/pages/not-found';
import {
  Route,
  Switch,
  useLocation,
  Router as WouterRouter,
} from 'wouter';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5 * 60 * 1000,
      refetchOnWindowFocus: false,
    },
  },
});

function Router() {
  return (
    // Keep a shared shell (sidebar, navbar) outside the boundary so it
    // survives a page crash.
    <DashboardShell>
      <RoutedErrorBoundary>
        <Switch>
          <Route path="/" component={PortfolioPage} />
          <Route path="/plant/:plantId" component={PlantDetailPage} />
          <Route path="/grid" component={GridCurvesPage} />
          <Route path="/events" component={EventsPage} />
          <Route component={NotFound} />
        </Switch>
      </RoutedErrorBoundary>
    </DashboardShell>
  );
}

function RoutedErrorBoundary({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  return <ErrorBoundary resetKey={location}>{children}</ErrorBoundary>;
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, '')}>
          <Router />
        </WouterRouter>
        <Toaster />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;
