import type { ReactNode } from 'react';
import './ConfirmedScore.css';

/** The stamp belongs to a confirmed result, never an in-flight request or a review. */
export function ConfirmedScore({ children }: { children: ReactNode }) {
  return (
    <span className="confirmed-score">
      <svg
        width="32"
        height="32"
        viewBox="0 0 32 32"
        aria-hidden="true"
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
      >
        <path
          className="confirmed-score-rays"
          d="M16 2v-4 M16 30v4 M2 16h-4 M30 16h4 M6 6l-3-3 M26 26l3 3 M6 26l-3 3 M26 6l3-3"
          strokeWidth="2"
        />
        <circle cx="16" cy="16" r="12" strokeWidth="2" />
        <path
          className="confirmed-score-tick"
          d="m10 16 4 4 8-8"
          strokeWidth="3"
          strokeLinejoin="round"
          pathLength="1"
        />
      </svg>
      <span>{children}</span>
    </span>
  );
}
