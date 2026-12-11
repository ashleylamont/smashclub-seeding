/** A cleared field stays empty until the reporter enters its replacement. */
export type ScoreInputValue = number | '';

export const attendeeGameCounts = [0, 1, 2, 3] as const;

/** Attendee buttons cover ordinary set scores only; other scoring controls keep their full range. */
export function outsideButtonScoreRange(value: ScoreInputValue) {
  return value !== '' && !attendeeGameCounts.some((count) => count === value);
}
