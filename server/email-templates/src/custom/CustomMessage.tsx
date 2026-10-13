/** @jsxRuntime automatic */
import { render } from '@react-email/render';
import { Section } from '@react-email/components';

import { Layout } from '../components';
import type { RenderedBody } from '../registry';

export interface CustomMessageProps {
  /** Inbox preview line (the rendered subject). */
  preheader: string;
  /**
   * Body HTML from the email engine's custom-template renderer (Phase 10 M1): only `p, br,
   * strong, em, a, ul, li`, every variable already escaped. Never pass anything else here.
   */
  bodyHtml: string;
  bodyText: string;
  /** Reminders only (List-Unsubscribe target, repeated in the footer). */
  unsubscribeUrl?: string | undefined;
}

const bodyStyle = { fontSize: '16px', lineHeight: '24px' } as const;

/** An owner-worded email in the same frame (header, card, footer) as the built-in templates. */
export function CustomMessage({ preheader, bodyHtml, unsubscribeUrl }: CustomMessageProps) {
  return (
    <Layout preheader={preheader} unsubscribeUrl={unsubscribeUrl}>
      <Section className="email-text" style={bodyStyle}>
        {/* Safe by construction: the renderer emits only its own tags and escapes every value. */}
        <div dangerouslySetInnerHTML={{ __html: bodyHtml }} />
      </Section>
    </Layout>
  );
}

const footerText = (unsubscribeUrl: string | undefined) =>
  [
    '--',
    'Sent by Scheduler.',
    ...(unsubscribeUrl === undefined ? [] : [`Unsubscribe from reminders: ${unsubscribeUrl}`]),
  ].join('\n');

/**
 * HTML through React Email (the shared layout); plain text is the renderer's own text, which
 * reads better than an HTML-to-text conversion (links as `text (url)`), plus the footer.
 */
export async function renderCustomMessage(props: CustomMessageProps): Promise<RenderedBody> {
  const html = await render(<CustomMessage {...props} />);
  return { html, text: `${props.bodyText}\n\n${footerText(props.unsubscribeUrl)}` };
}
