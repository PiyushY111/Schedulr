import { ArrowUpRight, Check, Clock3, Globe2, LockKeyhole, Video } from 'lucide-react';
import { useState } from 'react';

const WEEKDAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
// A fixed sample month, independent of the visitor's clock or real availability.
const DAYS = Array.from({ length: 35 }, (_, index) => index - 2);
const AVAILABLE = [19, 20, 21, 22, 23, 26, 27, 28, 29, 30];
const TIMES = ['9:00 AM', '10:30 AM', '1:00 PM', '2:30 PM'];

export function BookingPreview() {
  const [day, setDay] = useState(22);
  const [time, setTime] = useState('10:30 AM');

  return (
    <figure className="booking-scene" aria-label="Example booking page">
      <div className="booking-scene-orbit" aria-hidden="true" />
      <div className="booking-scene-label">
        <span /> YOUR TIME, WELL SPENT
      </div>
      <div className="booking-preview">
        <div className="preview-address">
          <LockKeyhole aria-hidden="true" />
          <span>
            schedulr / <strong>alex</strong>
          </span>
          <span className="preview-live">Booking page</span>
        </div>
        <div className="preview-profile">
          <span className="preview-avatar" aria-hidden="true">
            al<span>✳</span>
          </span>
          <p>Alex&apos;s calendar</p>
          <h2>Let&apos;s make time.</h2>
          <p className="preview-intro">A good conversation starts here.</p>
          <div className="preview-meta">
            <span>
              <Clock3 aria-hidden="true" /> 30 min
            </span>
            <span>
              <Video aria-hidden="true" /> Google Meet
            </span>
          </div>
        </div>
        <div className="preview-picker">
          <div className="preview-calendar">
            <h3>October 2026</h3>
            <div className="preview-calendar-grid">
              {WEEKDAYS.map((label, index) => (
                <span
                  key={`weekday-${String(index)}`}
                  className="preview-weekday"
                  aria-hidden="true"
                >
                  {label}
                </span>
              ))}
              {DAYS.map((date) =>
                date < 1 || date > 31 ? (
                  <span key={date} />
                ) : AVAILABLE.includes(date) ? (
                  <button
                    key={date}
                    type="button"
                    className="preview-day"
                    aria-label={`October ${String(date)}, 2026`}
                    aria-pressed={day === date}
                    onClick={() => {
                      setDay(date);
                    }}
                  >
                    {date}
                  </button>
                ) : (
                  <span key={date} className="preview-day-unavailable">
                    {date}
                  </span>
                ),
              )}
            </div>
          </div>
          <div className="preview-times" role="group" aria-label="Example available times">
            <h3>
              Oct {day}
              <span className="sr-only">: select a time</span>
            </h3>
            {TIMES.map((slot) => (
              <button
                key={slot}
                type="button"
                aria-pressed={time === slot}
                onClick={() => {
                  setTime(slot);
                }}
              >
                {slot}
                {time === slot && <Check aria-hidden="true" />}
              </button>
            ))}
          </div>
        </div>
        <div className="preview-timezone">
          <Globe2 aria-hidden="true" />
          <span>Sample times · America/New_York</span>
        </div>
      </div>
      <div className="preview-confirmation">
        <span className="preview-confirmation-icon">
          <Check aria-hidden="true" />
        </span>
        <div>
          <strong>That&apos;s one less email.</strong>
          <p aria-live="polite">
            October {day} at {time}
          </p>
        </div>
        <ArrowUpRight aria-hidden="true" />
      </div>
      <figcaption>Try a date and time. Just a preview, no booking created.</figcaption>
    </figure>
  );
}
