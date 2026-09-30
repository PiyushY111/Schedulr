import { describe, expect, it } from 'vitest';

import { googleEventSchema } from '../../google-calendar/schemas';
import { googleMeet } from '../conferencing-provider';

const event = (conferenceData: unknown, hangoutLink?: string) =>
  googleEventSchema.parse({ id: 'e', conferenceData, ...(hangoutLink ? { hangoutLink } : {}) });

describe('googleMeet', () => {
  it('uses a request id that is stable per booking version', () => {
    expect(googleMeet.createRequest('b-1', 2)).toEqual({
      createRequest: { requestId: 'b-1-v2', conferenceSolutionKey: { type: 'hangoutsMeet' } },
    });
  });

  it.each([
    [undefined, 'none'],
    [{}, 'none'],
    [{ createRequest: { status: { statusCode: 'pending' } } }, 'pending'],
    [{ createRequest: { status: { statusCode: 'failure' } } }, 'failure'],
    [{ createRequest: { status: { statusCode: 'success' } } }, 'success'],
    [{ entryPoints: [{ entryPointType: 'video', uri: 'https://meet.google.com/x' }] }, 'success'],
  ])('status of %j is %s', (data, status) => {
    expect(googleMeet.status(event(data))).toBe(status);
  });

  it('prefers the video entry point, then hangoutLink', () => {
    expect(
      googleMeet.extractJoinUrl(
        event({
          entryPoints: [
            { entryPointType: 'phone', uri: 'tel:1' },
            { entryPointType: 'video', uri: 'https://meet.google.com/a' },
          ],
        }),
      ),
    ).toBe('https://meet.google.com/a');
    expect(googleMeet.extractJoinUrl(event({}, 'https://meet.google.com/b'))).toBe(
      'https://meet.google.com/b',
    );
    expect(googleMeet.extractJoinUrl(event(undefined))).toBeNull();
  });
});
