/** @jsxRuntime automatic */
import { Heading as EmailHeading, Text } from '@react-email/components';
import type { ReactNode } from 'react';

import { colors } from './theme';

export function Heading({ children }: { children: string }) {
  return (
    <EmailHeading
      as="h1"
      className="email-text"
      style={{ fontSize: '22px', lineHeight: '30px', margin: '0 0 8px' }}
    >
      {children}
    </EmailHeading>
  );
}

export function Paragraph({ children }: { children: ReactNode }) {
  return (
    <Text
      className="email-text"
      style={{ color: colors.text, fontSize: '15px', lineHeight: '22px', margin: '0 0 12px' }}
    >
      {children}
    </Text>
  );
}

export function Muted({ children }: { children: ReactNode }) {
  return (
    <Text
      className="email-muted"
      style={{ color: colors.muted, fontSize: '13px', lineHeight: '20px', margin: '12px 0 0' }}
    >
      {children}
    </Text>
  );
}
