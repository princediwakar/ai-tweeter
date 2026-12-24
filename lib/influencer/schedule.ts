import { fromZonedTime, toZonedTime } from 'date-fns-tz';
import type { Influencer } from './types';

function parseTime(t: string): { hour: number; minute: number } {
  const [h, m] = (t || '09:00').split(':').map((n) => parseInt(n, 10));
  return {
    hour: Number.isFinite(h) ? Math.min(23, Math.max(0, h)) : 9,
    minute: Number.isFinite(m) ? Math.min(59, Math.max(0, m)) : 0,
  };
}

/**
 * Computes the next scheduled UTC timestamp matching the influencer's
 * posting_times, days_of_week, and timezone.
 */
export function getNextScheduledFor(
  postingTimes: string[],
  daysOfWeek: number[],
  timezone: string = 'Asia/Kolkata',
  afterDate: Date = new Date()
): Date {
  const tz = timezone || 'Asia/Kolkata';
  const times = postingTimes.length > 0 ? postingTimes : ['09:00'];
  const days = new Set(daysOfWeek.length > 0 ? daysOfWeek : [1, 2, 3, 4, 5]);
  const sortedTimes = times.map(parseTime).sort((a, b) => a.hour * 60 + a.minute - (b.hour * 60 + b.minute));

  const zonedNow = toZonedTime(afterDate, tz);
  // Look up to 14 days ahead
  for (let offsetDays = 0; offsetDays < 14; offsetDays++) {
    const candidateDay = new Date(
      zonedNow.getFullYear(),
      zonedNow.getMonth(),
      zonedNow.getDate() + offsetDays,
      0,
      0,
      0,
      0
    );
    if (!days.has(candidateDay.getDay())) continue;

    for (const tm of sortedTimes) {
      const localCandidate = new Date(
        candidateDay.getFullYear(),
        candidateDay.getMonth(),
        candidateDay.getDate(),
        tm.hour,
        tm.minute,
        0,
        0
      );
      const utcCandidate = fromZonedTime(localCandidate, tz);
      // Require at least 5 minutes in the future
      if (utcCandidate.getTime() > afterDate.getTime() + 5 * 60 * 1000) {
        return utcCandidate;
      }
    }
  }

  return new Date(afterDate.getTime() + 24 * 60 * 60 * 1000);
}

/**
 * Returns true if the influencer has a posting slot within the next `windowMinutes`
 * (default 180 min = 3 hours), so the hourly fetch-and-draft job prepares drafts ahead of time.
 */
export function isWithinDraftWindow(
  influencer: Pick<Influencer, 'posting_times' | 'days_of_week' | 'timezone'>,
  now: Date = new Date(),
  windowMinutes: number = 180
): { due: boolean; nextSlot: Date } {
  const nextSlot = getNextScheduledFor(
    influencer.posting_times,
    influencer.days_of_week,
    influencer.timezone,
    now
  );
  const diffMin = (nextSlot.getTime() - now.getTime()) / (60 * 1000);
  return {
    due: diffMin >= 0 && diffMin <= windowMinutes,
    nextSlot,
  };
}
