import { useContext, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import type { TournamentEventGroup } from '../lib/eventGrouping';
import { Smashmas } from '../lib/smashmas';
import { useNow } from '../lib/useNow';
import { Button } from './ui/Button';
import './SmashmasExtras.css';

/** Keep the real term available on touchscreens as well as on hover. */
export function SmashmasTerm({ children, festive }: { children: string; festive: string }) {
  const [original, setOriginal] = useState(false);
  if (!useContext(Smashmas)) return children;
  const alternate = original ? festive : children;
  return (
    <Button
      variant="plain"
      className="link-button smashmas-term"
      title={`Show “${alternate}”`}
      onClick={() => setOriginal(!original)}
    >
      {original ? children : festive}
    </Button>
  );
}

const stockings = [
  { colour: '#dc385a', label: 'red', gift: 'A lump of coal. No items.' },
  { colour: '#167e71', label: 'green', gift: 'A paper crown. King of friendlies.' },
  { colour: '#5967c1', label: 'blue', gift: 'An HDMI cable. Just what the TO wanted.' },
];

export function Mantel() {
  const [picked, setPicked] = useState<number | null>(null);
  if (!useContext(Smashmas)) return null;
  return (
    <section className="smashmas-mantel" aria-label="Smashmas stockings">
      <div className="mantel-shelf">
        <svg aria-hidden="true" viewBox="0 0 190 114">
          <path fill="#914344" d="M13 12h164v98H13z" />
          <path
            fill="none"
            stroke="#bf7161"
            strokeWidth="2"
            d="M13 33h164M13 53h164M13 73h164M13 93h164M29 12v21m-7 20v20m7 20v17m132-98v21m7 20v20m-7 20v17"
          />
          <path fill="#291d2b" d="M41 110V60q54-39 108 0v50Z" />
          <ellipse fill="#71342e" cx="95" cy="88" rx="45" ry="19" />
          <g className="mantel-flame">
            <path
              fill="#ef5939"
              d="M71 98Q52 86 74 67l7 11q14-11 8-25 20 8 21 28l10-14q14 23-3 31Z"
            />
            <path fill="#ffd071" d="M81 100q-10-5 2-20l6 6 8-14q21 28 4 28Z" />
          </g>
          <path
            stroke="#99522e"
            strokeWidth="8"
            strokeLinecap="round"
            d="M65 94l57 9m-54 1 55-12"
          />
          <path fill="#5d3030" d="M5 9h180v12H5zM4 105h182v9H4z" />
          <path fill="#fff3dd" stroke="#badadf" d="M5 4h180v8H5z" />
        </svg>
        {stockings.map(({ colour, label }, i) => (
          <Button
            key={label}
            variant="plain"
            className="link-button stocking"
            aria-label={`Look inside the ${label} stocking`}
            aria-pressed={picked === i}
            onClick={() => setPicked(picked === i ? null : i)}
          >
            <svg aria-hidden="true" viewBox="0 0 44 56">
              <path
                fill={colour}
                stroke="#60223b"
                d="M14 8h22v30q0 5-5 7l-17 8C1 56-3 38 8 34l6-3Z"
              />
              <path
                fill="#fff5df"
                d="M11 5h28v11H11zM7 35q12 4 8 17C1 56-3 38 7 35M36 33v5q0 5-8 8-3-12 8-13"
              />
              <path fill="#ffce66" d="M25 18l2 5 6 1-5 3 2 6-5-3-5 3 2-6-5-3 6-1z" />
            </svg>
          </Button>
        ))}
      </div>
      <p aria-live="polite">
        {picked === null ? 'Three stockings. Pick one.' : stockings[picked]?.gift}
      </p>
    </section>
  );
}

export function DecemberSky() {
  const now = useNow();
  const today = new Date(now);
  if (today.getMonth() !== 11) return null;
  const day = today.getDate();
  if (day === 26)
    return (
      <span
        className="december-sky boxing-day"
        role="img"
        aria-label="POW! The punch from Smashmas Eve finally landed"
      >
        POW!
      </span>
    );
  if (day === 31)
    return (
      <span role="img" className="december-sky midnight" aria-label="Happy New Year">
        ✷ ✴ ✷
      </span>
    );
  if (day === 24 || day === 25) return <span className="december-sky">Merry Smashmas!</span>;
  return null;
}

export function RecapGlobe({ events }: { events: TournamentEventGroup[] }) {
  const navigate = useNavigate();
  if (!useContext(Smashmas) || events.length < 2) return null;
  return (
    <Button
      variant="plain"
      className="link-button recap-globe"
      onClick={() => {
        const event = events[Math.floor(Math.random() * events.length)]!;
        void navigate({ to: '/recaps/$slug', params: { slug: event.slug } });
      }}
    >
      <svg aria-hidden="true" viewBox="0 0 56 60">
        <circle cx="28" cy="26" r="24" fill="#174353" stroke="#76bfc7" strokeWidth="2" />
        <path fill="#ffdc84" d="M30 10a9 9 0 1 0 10 13A12 12 0 0 1 30 10" />
        <path fill="#5cc19d" d="M17 14l-9 16h5L7 40h21l-6-10h4Z" />
        <path
          stroke="#fff6ce"
          strokeWidth="3"
          strokeLinecap="round"
          d="M13 13h0m11 6h0m16 12h0m-8 5h0m-20-2h0"
        />
        <path fill="#d6f6f8" d="M9 38q20-4 37 2-17 19-37-2" />
        <path fill="#ad3a4c" d="M13 45h30l5 11H8Z" />
        <path stroke="#ffc357" strokeWidth="3" d="M11 52h34" />
      </svg>
      Random recap
    </Button>
  );
}

export function NorthPolePost() {
  return (
    <svg
      className="pole-post"
      viewBox="0 0 142 74"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
    >
      <path d="M3 29q15-8 29 0t28 0 32 0M3 37q15-8 29 0t28 0 32 0M3 45q15-8 29 0t28 0 32 0" />
      <circle cx="101" cy="37" r="34" />
      <circle cx="101" cy="37" r="29" strokeDasharray="2 3" />
      <path d="M102 15v17m-8-9h16m-14-6 12 12m0-12-12 12M95 54h13" />
      <text
        x="101"
        y="46"
        textAnchor="middle"
        fill="currentColor"
        stroke="none"
        fontSize="12"
        fontWeight="bold"
      >
        NORTH POLE
      </text>
    </svg>
  );
}

export function PodiumPopper() {
  const [burst, setBurst] = useState(0);
  return (
    <Button
      variant="plain"
      className="link-button podium-popper"
      aria-label="Celebrate first place"
      onClick={() => setBurst((n) => n + 1)}
    >
      <svg viewBox="0 0 44 44" aria-hidden="true">
        <path fill="#dc3552" d="M4 40l10-29 19 19Z" />
        <path fill="#ffdb70" d="M8 30l3-9 13 12-9 3Z" />
        <g key={burst} className={burst ? 'popper-stars' : undefined}>
          <path
            stroke="var(--highlight)"
            fill="none"
            strokeWidth="3"
            d="M23 14l4-10m4 17 10-6M20 7l-3-4m20 24h5"
          />
          <path fill="#e34d69" d="M33 2l2 4 5 1-5 2-2 4-2-4-4-2 4-1Z" />
        </g>
      </svg>
      {burst > 0 && (
        <span key={burst} aria-hidden="true" className="popper-trail">
          ✦ ✧ ✦
        </span>
      )}
    </Button>
  );
}
