import { ArrowLeft } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';

import { Button, type ButtonProps } from '@scheduler/ui';

const OWNER_PATH = /^\/(app|auth)(\/|$)/;

interface BackToDashboardProps {
  variant?: NonNullable<ButtonProps['variant']>;
}

/** Owner-area pages only: invitees on public pages must not be sent to the owner login. */
export function BackToDashboard({ variant = 'default' }: BackToDashboardProps) {
  const { pathname } = useLocation();
  if (!OWNER_PATH.test(pathname)) return null;

  return (
    <Button asChild variant={variant}>
      <Link to="/app" className="flex items-center gap-2">
        <ArrowLeft className="h-4 w-4" />
        <span>Back to dashboard</span>
      </Link>
    </Button>
  );
}
