/** @jsxRuntime automatic */
import { Body, Container, Head, Html, Preview } from '@react-email/components';
import type { ReactNode } from 'react';

import { Footer } from './Footer';
import { colors, fontFamily, MAX_WIDTH_PX } from './theme';

export interface LayoutProps {
  /** Inbox preview line (hidden in the body). */
  preheader: string;
  children: ReactNode;
  /** Reminders only: the List-Unsubscribe target, repeated as a visible link. */
  unsubscribeUrl?: string | undefined;
}

// Clients that honour prefers-color-scheme get real dark colours; the others invert the light ones.
const darkModeCss = `
  :root { color-scheme: light dark; supported-color-schemes: light dark; }
  @media (prefers-color-scheme: dark) {
    .email-page { background-color: #0a0a0a !important; }
    .email-card { background-color: #171717 !important; border-color: #404040 !important; }
    .email-text { color: #fafafa !important; }
    .email-muted { color: #a3a3a3 !important; }
  }
`;

export function Layout({ preheader, children, unsubscribeUrl }: LayoutProps) {
  return (
    <Html lang="en" dir="ltr">
      <Head>
        <meta name="color-scheme" content="light dark" />
        <meta name="supported-color-schemes" content="light dark" />
        <style>{darkModeCss}</style>
      </Head>
      <Preview>{preheader}</Preview>
      <Body
        className="email-page"
        style={{ backgroundColor: colors.page, fontFamily, margin: 0, padding: '24px 0' }}
      >
        <Container
          className="email-card email-text"
          style={{
            maxWidth: `${String(MAX_WIDTH_PX)}px`,
            backgroundColor: colors.card,
            border: `1px solid ${colors.border}`,
            borderRadius: '8px',
            padding: '32px',
            color: colors.text,
          }}
        >
          {children}
        </Container>
        <Footer unsubscribeUrl={unsubscribeUrl} />
      </Body>
    </Html>
  );
}
