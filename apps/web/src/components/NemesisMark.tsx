import { NEMESIS_MARK_PATHS } from '../lib/nemesisMark';

/** Shared club mark, used on the event screens and main navigation. */
export function NemesisMark({ festive = false }: { festive?: boolean }) {
  return (
    <svg className="nemesis-mark" viewBox="0 0 100 100" fill="currentColor" aria-hidden="true">
      <path d={NEMESIS_MARK_PATHS[0]} />
      <path d={NEMESIS_MARK_PATHS[1]} opacity=".45" />
      {festive && (
        <g
          className="smashmas-hat"
          transform="rotate(-14 34 12)"
          stroke="#772036"
          strokeWidth="2.5"
        >
          <g className="smashmas-hat-tip">
            <path fill="#e72d49" d="M-2 10Q7-42 49-38Q70-36 82-9L56-18L66 12Z" />
            <path fill="#a51d3d" stroke="none" d="M45-30L56-18L66 9H38Z" />
            <circle fill="#fff7e7" cx="81" cy="-8" r="12" />
            <rect fill="#fff7e7" x="-8" y="1" width="80" height="21" rx="10" />
          </g>
        </g>
      )}
    </svg>
  );
}
