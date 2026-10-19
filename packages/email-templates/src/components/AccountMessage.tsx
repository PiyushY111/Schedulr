/** @jsxRuntime automatic */
import { Button } from './Button';
import { Heading, Muted, Paragraph } from './Heading';
import { Layout } from './Layout';

export interface AccountMessageProps {
  heading: string;
  name: string;
  intro: string;
  action?: { label: string; href: string; expiresInMinutes: number } | undefined;
  outro: string;
}

const MINUTES_PER_HOUR = 60;
const HOURS_PER_DAY = 24;

/** Whole days only past one day (a 24-hour link still reads "24 hours"). */
function describeDuration(minutes: number): string {
  if (minutes % MINUTES_PER_HOUR !== 0) return `${String(minutes)} minutes`;
  const hours = minutes / MINUTES_PER_HOUR;
  if (hours > HOURS_PER_DAY && hours % HOURS_PER_DAY === 0) {
    return `${String(hours / HOURS_PER_DAY)} days`;
  }
  return hours === 1 ? '1 hour' : `${String(hours)} hours`;
}

/** The shape of every account email: greeting, one sentence, an optional button, a safety note. */
export function AccountMessage({ heading, name, intro, action, outro }: AccountMessageProps) {
  return (
    <Layout preheader={intro}>
      <Heading>{heading}</Heading>
      <Paragraph>Hi {name},</Paragraph>
      <Paragraph>{intro}</Paragraph>
      {action === undefined ? null : (
        <>
          <Button href={action.href}>{action.label}</Button>
          <Muted>
            This link expires in {describeDuration(action.expiresInMinutes)}. If the button
            doesn&apos;t work, open this address: {action.href}
          </Muted>
        </>
      )}
      <Muted>{outro}</Muted>
    </Layout>
  );
}
