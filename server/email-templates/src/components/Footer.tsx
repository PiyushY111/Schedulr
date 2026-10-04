/** @jsxRuntime automatic */
import { Container, Link, Text } from '@react-email/components';

import { colors, MAX_WIDTH_PX } from './theme';

export interface FooterProps {
  /** Rendered for REMINDER mail only; transactional and account mail cannot be opted out of. */
  unsubscribeUrl?: string | undefined;
}

const textStyle = { color: colors.muted, fontSize: '12px', lineHeight: '18px', margin: '8px 0' };

export function Footer({ unsubscribeUrl }: FooterProps) {
  return (
    <Container style={{ maxWidth: `${String(MAX_WIDTH_PX)}px`, padding: '0 32px' }}>
      <Text className="email-muted" style={textStyle}>
        Sent by Scheduler.
      </Text>
      {unsubscribeUrl === undefined ? null : (
        <Text className="email-muted" style={textStyle}>
          Don&apos;t want meeting reminders?{' '}
          <Link href={unsubscribeUrl} style={{ color: colors.muted, textDecoration: 'underline' }}>
            Unsubscribe from reminders
          </Link>
        </Text>
      )}
    </Container>
  );
}
