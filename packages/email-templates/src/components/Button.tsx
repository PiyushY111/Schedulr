/** @jsxRuntime automatic */
import { Button as EmailButton, Section } from '@react-email/components';

import { colors } from './theme';

export interface ButtonProps {
  href: string;
  /** Visible text: buttons always say what they do. */
  children: string;
}

export function Button({ href, children }: ButtonProps) {
  return (
    <Section style={{ margin: '24px 0' }}>
      <EmailButton
        href={href}
        style={{
          backgroundColor: colors.primary,
          color: colors.onPrimary,
          borderRadius: '6px',
          fontSize: '15px',
          fontWeight: 600,
          padding: '12px 20px',
          textDecoration: 'none',
        }}
      >
        {children}
      </EmailButton>
    </Section>
  );
}
