import { useQuery } from '@tanstack/react-query';
import { Activity, Calendar, Clock, Users } from 'lucide-react';

import { Card, CardContent, CardDescription, CardHeader, CardTitle, Skeleton } from '@scheduler/ui';

import { meQueryOptions } from '../../features/auth/api.ts';
import { QuickToggles } from '../../features/dashboard/components/quick-toggles.tsx';
import { TodayWidget } from '../../features/dashboard/components/today-widget.tsx';
import { VacationCard } from '../../features/vacations/components/vacation-card.tsx';
import { apiClient } from '../../lib/api-client.ts';

interface HealthData {
  status: string;
  uptime: number;
}

export function Dashboard() {
  const {
    data: health,
    isLoading,
    isError,
  } = useQuery<HealthData>({
    queryKey: ['health'],
    queryFn: () => apiClient.get<HealthData>('/health'),
  });
  const { data: me } = useQuery(meQueryOptions);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Dashboard</h1>
          <p className="text-muted-foreground">
            Manage your booking links, schedules, and upcoming appointments.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {isLoading ? (
            <Skeleton className="h-6 w-24 rounded-full" />
          ) : isError ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-destructive/10 px-3 py-1 text-xs font-medium text-destructive">
              <span className="h-1.5 w-1.5 rounded-full bg-destructive" />
              API Offline
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              API Connected ({health?.status ?? 'ok'})
            </span>
          )}
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium">Event Types</CardTitle>
            <Calendar className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">1</div>
            <p className="text-xs text-muted-foreground">30-min meeting (default)</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium">Upcoming Bookings</CardTitle>
            <Clock className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">0</div>
            <p className="text-xs text-muted-foreground">No bookings yet</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium">Total Invitees</CardTitle>
            <Users className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">0</div>
            <p className="text-xs text-muted-foreground">Invitee database active</p>
          </CardContent>
        </Card>
      </div>

      {me && (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <TodayWidget me={me} />
          <div className="space-y-4">
            <QuickToggles me={me} />
            <VacationCard me={me} />
          </div>
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Activity className="h-5 w-5 text-primary" />
            <span>Phase 1 Architecture Status</span>
          </CardTitle>
          <CardDescription>
            Core foundation complete. Ready for Phase 2 authentication and event features.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-2 text-sm text-muted-foreground">
          <p>• Express REST API active with request ID tracing, validation, and Bull Board.</p>
          <p>
            • BullMQ distributed workers connected across all 5 queues with PostgreSQL dead-letter
            persistence.
          </p>
          <p>
            • React SPA wired with TanStack Query, Tailwind v4 design tokens, and accessible WCAG AA
            contrast.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
