import { AlertCircle } from 'lucide-react';
import { isRouteErrorResponse, useRouteError } from 'react-router-dom';

import { Button, Card, CardContent, CardFooter, CardHeader, CardTitle } from '@scheduler/ui';

import { BackToDashboard } from '../components/back-to-dashboard.tsx';
import { ApiError } from '../lib/api-client.ts';

export function RouteError() {
  const error = useRouteError();

  let title = 'Unexpected Error';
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
    <div className="flex min-h-screen items-center justify-center p-4 bg-background text-foreground">
      <Card className="w-full max-w-md shadow-lg border-destructive/20">
        <CardHeader className="text-center">
          <div className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-full bg-destructive/10 text-destructive">
            <AlertCircle className="h-6 w-6" />
          </div>
          <CardTitle className="text-xl">{title}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-center">
          <p className="text-sm text-muted-foreground">{message}</p>
          {Boolean(requestId ?? code) && (
            <div className="rounded-md bg-muted p-2 text-xs font-mono text-left space-y-1">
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
