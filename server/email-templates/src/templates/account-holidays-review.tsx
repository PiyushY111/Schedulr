/** @jsxRuntime automatic */
import { Button, Heading, Layout, Muted, Paragraph } from '../components';
import { fixtures } from '../fixtures';
import { accountHolidaysReviewSchema } from '../schemas';
import type { AccountHolidaysReviewData } from '../schemas';

/** Phase 9 M6: next year's public holidays were imported; the owner checks the list. */
export function AccountHolidaysReview(data: AccountHolidaysReviewData) {
  const holidays =
    data.imported === 1 ? '1 public holiday' : `${String(data.imported)} public holidays`;
  const intro = `We closed ${holidays} in ${data.countryName} for ${String(data.year)} on your availability.`;
  return (
    <Layout preheader={intro}>
      <Heading>{`Review your ${String(data.year)} holidays`}</Heading>
      <Paragraph>Hi {data.name},</Paragraph>
      <Paragraph>{intro}</Paragraph>
      <Paragraph>
        Dates you had already changed yourself were left alone. Remove any holiday you want to work
        on, or close more days.
      </Paragraph>
      <Button href={data.reviewUrl}>Review holidays</Button>
      <Muted>You get this email because you imported public holidays for {data.countryName}.</Muted>
    </Layout>
  );
}

AccountHolidaysReview.PreviewProps = accountHolidaysReviewSchema.parse(
  fixtures['account.holidays-review'],
);

export default AccountHolidaysReview;
