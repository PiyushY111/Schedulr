import { AlertCircle } from 'lucide-react';
import { isRouteErrorResponse, useRouteError } from 'react-router-dom';

import { Button, Card, CardContent, CardFooter, CardHeader } from '@scheduler/ui';

import './styles/app-theme.css';

import { BackToDashboard } from '../components/back-to-dashboard.tsx';
import { ApiError } from '../lib/api-client.ts';

export function RouteError() {
  const error = useRouteError();

  let title = 'Something went wrong';
  let message = 'Something went wrong while rendering this page.';
  let requestId: string | undefined;
  let code: string | undefined;

  if (isRouteErrorResponse(error)) {
    title = `${String(error.status)} ${error.statusText}`;
    const dataObj =
      typeof error.data === 'object' && error.data !== null && 'message' in error.data
        ? (error.data as { message?: unknown })
        : undefined;
    message =
      typeof dataObj?.message === 'string'
        ? dataObj.message
        : 'The requested resource could not be found or loaded.';
  } else if (error instanceof ApiError) {
    title = `API Error (${String(error.status || 'Network')})`;
    message = error.message;
    requestId = error.requestId;
    code = error.code;
  } else if (error instanceof Error) {
    message = error.message;
  }

  return (
    <div className="guest-shell flex min-h-screen items-center justify-center bg-background p-4 text-foreground">
      <Card className="w-full max-w-md">
        <CardHeader className="text-center">
          <div className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-full bg-destructive/10 text-destructive">
            <AlertCircle className="h-6 w-6" />
          </div>
          <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
        </CardHeader>
        <CardContent className="space-y-3 text-center">
          <p className="text-sm text-muted-foreground">{message}</p>
          {Boolean(requestId ?? code) && (
            <div className="space-y-1 rounded-lg bg-muted p-3 text-left font-mono text-xs">
              {code && <div>Error Code: {code}</div>}
              {requestId && <div>Request ID: {requestId}</div>}
            </div>
          )}
        </CardContent>
        <CardFooter className="flex flex-wrap justify-center gap-2">
          <Button
            onClick={() => {
              window.location.reload();
            }}
          >
            Try again
          </Button>
          <BackToDashboard variant="outline" />
        </CardFooter>
      </Card>
    </div>
  );
}
