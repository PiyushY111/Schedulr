import type { ReactNode } from 'react';

import { GoogleButton } from './google-button.tsx';
import type { GoogleButtonProps } from './google-button.tsx';

interface AuthCardProps {
  title: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
}

export function AuthCard({ title, description, children, footer }: AuthCardProps) {
  return (
    <div className="auth-card">
      <header className="auth-card-header">
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </header>
      <div className="auth-card-content">{children}</div>
      {footer && <div className="auth-card-footer">{footer}</div>}
    </div>
  );
}

/** Styling belongs to the auth pages; the shared Google link also serves owner settings. */
export function AuthGoogleOption(props: GoogleButtonProps) {
  return (
    <>
      <div className="auth-google-control">
        <svg aria-hidden="true" viewBox="0 0 24 24">
          <path
            fill="#4285F4"
            d="M21.6 12.23c0-.71-.06-1.39-.18-2.05H12v3.87h5.38a4.6 4.6 0 0 1-2 3.02v2.51h3.24c1.9-1.75 2.98-4.33 2.98-7.35Z"
          />
          <path
            fill="#34A853"
            d="M12 22c2.7 0 4.96-.9 6.62-2.42l-3.24-2.51c-.9.6-2.05.97-3.38.97-2.61 0-4.83-1.76-5.62-4.13H3.04v2.59A10 10 0 0 0 12 22Z"
          />
          <path
            fill="#FBBC05"
            d="M6.38 13.91a6 6 0 0 1 0-3.82V7.5H3.04a10 10 0 0 0 0 9l3.34-2.59Z"
          />
          <path
            fill="#EA4335"
            d="M12 5.96c1.47 0 2.79.51 3.82 1.51l2.87-2.87A9.6 9.6 0 0 0 12 2a10 10 0 0 0-8.96 5.5l3.34 2.59A5.99 5.99 0 0 1 12 5.96Z"
          />
        </svg>
        <GoogleButton {...props} />
      </div>
      <div className="auth-divider">or continue with email</div>
    </>
  );
}
