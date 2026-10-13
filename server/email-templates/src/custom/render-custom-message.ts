import { render } from '@react-email/render';
import { createElement } from 'react';

import type { RenderedBody } from '../registry';

import { CustomMessage } from './CustomMessage';
import type { CustomMessageProps } from './CustomMessage';

const footerText = (unsubscribeUrl: string | undefined) =>
  [
    '--',
    'Sent by Scheduler.',
    ...(unsubscribeUrl === undefined ? [] : [`Unsubscribe from reminders: ${unsubscribeUrl}`]),
  ].join('\n');

/**
 * HTML through React Email (the shared layout); plain text is the renderer's own text, which
 * reads better than an HTML-to-text conversion (links as `text (url)`), plus the footer. Kept out
 * of CustomMessage.tsx so that file only exports components (fast refresh in the preview server).
 */
export async function renderCustomMessage(props: CustomMessageProps): Promise<RenderedBody> {
  const html = await render(createElement(CustomMessage, props));
  return { html, text: `${props.bodyText}\n\n${footerText(props.unsubscribeUrl)}` };
}
