import { Compass } from 'lucide-react';

import { Card, CardContent, CardFooter, CardHeader, CardTitle } from '@scheduler/ui';

import { BackToDashboard } from '../components/back-to-dashboard.tsx';

export function NotFound() {
  return (
    <div className="flex min-h-[60vh] items-center justify-center p-4">
      <Card className="w-full max-w-md text-center shadow-lg">
        <CardHeader>
          <div className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
            <Compass className="h-6 w-6" />
          </div>
          <CardTitle className="text-2xl font-bold">404 - Page Not Found</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">
            The page you are looking for doesn&apos;t exist or may have been moved.
          </p>
        </CardContent>
        <CardFooter className="flex justify-center empty:hidden">
          <BackToDashboard />
        </CardFooter>
      </Card>
    </div>
  );
}
