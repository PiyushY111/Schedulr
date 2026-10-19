/** @jsxRuntime automatic */
import { Img, Link, Section, Text } from '@react-email/components';

import { formatMeetingTime } from '../format';
import type { MeetingData } from '../schemas';

import { colors } from './theme';

export interface MeetingCardProps {
  meeting: MeetingData;
  /** Reschedules: the old time, shown struck through above the new one. */
  previous?: { startUtc: string; endUtc: string } | undefined;
  /** Cancelled meetings have nowhere to go: the location is left out. */
  showLocation?: boolean;
}

const labelStyle = {
  color: colors.muted,
  fontSize: '12px',
  fontWeight: 600,
  letterSpacing: '0.04em',
  margin: '16px 0 2px',
  textTransform: 'uppercase' as const,
};
const valueStyle = { fontSize: '15px', lineHeight: '22px', margin: 0 };
const AVATAR_PX = 48;

const LINK_PENDING = 'The video link will follow in a separate email or calendar update.';

function Location({ meeting }: { meeting: MeetingData }) {
  if (meeting.location === null) {
    return (
      <Text className="email-text" style={valueStyle}>
        {meeting.linkPending ? LINK_PENDING : 'No location given.'}
      </Text>
    );
  }
  const { text, url } = meeting.location;
  return (
    <Text className="email-text" style={valueStyle}>
      {url === null ? (
        // e.g. "Google Meet" before Google has created the link.
        meeting.linkPending ? (
          `${text}. ${LINK_PENDING}`
        ) : (
          text
        )
      ) : (
        <>
          {text === url ? 'Video call' : text}:{' '}
          <Link href={url} style={{ color: colors.text, textDecoration: 'underline' }}>
            Join the call
          </Link>
        </>
      )}
    </Text>
  );
}

const FREQUENCY_LABEL = { WEEKLY: 'Weekly', BIWEEKLY: 'Every 2 weeks' } as const;

/** Phase 13 M5: a series' dates, each in the recipient's zone. */
function SeriesDates({ meeting }: { meeting: MeetingData }) {
  const { series } = meeting;
  if (series === undefined) return null;
  const options = { timeFormat: meeting.timeFormat, locale: meeting.locale };
  const count = series.occurrences.length;
  return (
    <>
      <Text className="email-muted" style={labelStyle}>
        {`${FREQUENCY_LABEL[series.frequency]} · ${String(count)} ${count === 1 ? 'meeting' : 'meetings'}`}
      </Text>
      {series.occurrences.map((occurrence) => (
        <Text key={occurrence.startUtc} className="email-text" style={valueStyle}>
          {formatMeetingTime(
            occurrence.startUtc,
            occurrence.endUtc,
            meeting.recipientTimeZone,
            options,
          )}
        </Text>
      ))}
    </>
  );
}

/** What, when (in the recipient's zone, with the zone name) and where. */
export function MeetingCard({ meeting, previous, showLocation = true }: MeetingCardProps) {
  const options = { timeFormat: meeting.timeFormat, locale: meeting.locale };
  const when = formatMeetingTime(
    meeting.startUtc,
    meeting.endUtc,
    meeting.recipientTimeZone,
    options,
  );
  return (
    <Section
      style={{
        border: `1px solid ${colors.border}`,
        borderRadius: '8px',
        margin: '16px 0',
        padding: '4px 20px 20px',
      }}
    >
      {meeting.hostAvatarUrl === undefined ? null : (
        <Img
          src={meeting.hostAvatarUrl}
          alt={meeting.hostName}
          width={AVATAR_PX}
          height={AVATAR_PX}
          style={{ borderRadius: '50%', marginTop: '16px' }}
        />
      )}
      <Text
        className="email-text"
        style={{ ...valueStyle, fontSize: '17px', fontWeight: 600, marginTop: '16px' }}
      >
        {meeting.eventTitle}
      </Text>
      <Text className="email-muted" style={labelStyle}>
        When
      </Text>
      {previous === undefined ? null : (
        <Text className="email-muted" style={{ ...valueStyle, color: colors.muted }}>
          <s>
            Previously:{' '}
            {formatMeetingTime(
              previous.startUtc,
              previous.endUtc,
              meeting.recipientTimeZone,
              options,
            )}
          </s>
        </Text>
      )}
      <Text className="email-text" style={valueStyle}>
        {when}
      </Text>
      {meeting.series === undefined ? null : <SeriesDates meeting={meeting} />}
      {showLocation ? (
        <>
          <Text className="email-muted" style={labelStyle}>
            Where
          </Text>
          <Location meeting={meeting} />
        </>
      ) : null}
      {meeting.description === undefined ? null : (
        <>
          <Text className="email-muted" style={labelStyle}>
            About
          </Text>
          <Text className="email-text" style={{ ...valueStyle, whiteSpace: 'pre-line' }}>
            {meeting.description}
          </Text>
        </>
      )}
    </Section>
  );
}
