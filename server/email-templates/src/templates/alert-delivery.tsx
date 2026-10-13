/** @jsxRuntime automatic */
import { Button, Heading, Layout, Muted, Paragraph } from '../components';
import { fixtures } from '../fixtures';
import { alertDeliverySchema } from '../schemas';
import type { AlertDeliveryData } from '../schemas';

/** Phase 10 M7: deliverability is degrading (bounce rate, backlog, blocklist …). */
export function AlertDelivery(data: AlertDeliveryData) {
  return (
    <Layout preheader={data.summary}>
      <Heading>{data.title}</Heading>
      <Paragraph>{data.summary}</Paragraph>
      <Paragraph>
        {data.severity === 'CRITICAL'
          ? 'Act soon: the longer this lasts, the more providers distrust your mail.'
          : 'Keep an eye on it; it may clear on its own.'}
      </Paragraph>
      <Button href={data.overviewUrl}>Open the email overview</Button>
      {data.runbookUrl === undefined ? null : <Muted>What to do: {data.runbookUrl}</Muted>}
      <Muted>
        You get this email because you run this scheduler. It is sent at most every 6 hours per
        problem.
      </Muted>
    </Layout>
  );
}

AlertDelivery.PreviewProps = alertDeliverySchema.parse(fixtures['alert.delivery']);

export default AlertDelivery;
