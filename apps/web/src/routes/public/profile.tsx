import { Calendar, Clock, User } from 'lucide-react';
import { useParams } from 'react-router-dom';

import { isReservedUsername } from '@scheduler/shared';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@scheduler/ui';

import { NotFound } from '../not-found.tsx';

export function Profile() {
  const { username } = useParams<{ username: string }>();

  if (!username || isReservedUsername(username)) {
    return <NotFound />;
  }

  return (
    <div className="space-y-6">
      <Card className="shadow-lg">
        <CardHeader className="text-center sm:text-left sm:flex-row sm:items-center sm:gap-4">
          <div className="mx-auto sm:mx-0 flex h-16 w-16 items-center justify-center rounded-full bg-primary/10 text-primary">
            <User className="h-8 w-8" />
          </div>
          <div>
            <CardTitle className="text-2xl font-bold tracking-tight">@{username}</CardTitle>
            <CardDescription>
              Welcome to my scheduling page. Please select an event type below to book time.
            </CardDescription>
          </div>
        </CardHeader>
        <CardContent className="space-y-4 pt-4 border-t">
          <div className="rounded-lg border p-4 hover:border-primary/50 transition-colors">
            <div className="flex items-start justify-between">
              <div>
                <h3 className="font-semibold text-base">30-Minute Meeting</h3>
                <p className="text-sm text-muted-foreground mt-1">
                  Quick discussion or initial introductory sync.
                </p>
                <div className="flex items-center gap-4 mt-3 text-xs text-muted-foreground">
                  <span className="flex items-center gap-1">
                    <Clock className="h-3.5 w-3.5" /> 30 min
                  </span>
                  <span className="flex items-center gap-1">
                    <Calendar className="h-3.5 w-3.5" /> Google Meet
                  </span>
                </div>
              </div>
              <span className="rounded-full bg-secondary px-3 py-1 text-xs font-medium text-secondary-foreground">
                Coming in Phase 3
              </span>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
