import { DecemberSky } from './SmashmasExtras';
import { useContext, useRef, useState } from 'react';
import { seasonalMode, Smashmas, type SeasonalMode } from '../lib/smashmas';
import { Button } from './ui/Button';
import { Dialog } from './ui/Dialog';
import { Select, SelectItem } from './ui/Select';
import './Smashmas.css';

type PreferenceProps = { mode: SeasonalMode; change: (mode: SeasonalMode) => void };

export function SeasonSelect({ mode, change, label }: PreferenceProps & { label: string }) {
  return (
    <label className="ui-field">
      {label}
      <Select
        aria-label={label}
        value={mode}
        onValueChange={(value) => change(seasonalMode(value))}
      >
        <SelectItem value="auto">Automatic</SelectItem>
        <SelectItem value="off">Off</SelectItem>
        <SelectItem value="on">Always on</SelectItem>
      </Select>
    </label>
  );
}

export function SmashmasSettings(props: PreferenceProps) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog
      title="Smashmas"
      description="Automatic puts the decorations up every December on this device."
      open={open}
      onOpenChange={setOpen}
      trigger={
        <Button variant="plain" className="link-button">
          Smashmas
        </Button>
      }
    >
      <SeasonSelect {...props} label="Seasonal decorations" />
    </Dialog>
  );
}

export function Holly() {
  if (!useContext(Smashmas)) return null;
  return (
    <svg className="smashmas-holly" aria-hidden="true" viewBox="0 0 48 30">
      <path fill="#16866a" d="M23 21Q15 23 10 28Q9 20 0 20Q7 15 3 6Q11 10 17 5Q17 14 23 21" />
      <path fill="#31ba89" d="M24 19Q24 10 30 2Q36 6 47 0Q42 8 48 13Q39 14 38 22Z" />
      <path stroke="#94ebba" fill="none" d="M8 12L23 21L40 7" />
      <g fill="#ed3755" stroke="#96263b">
        <circle cx="20" cy="20" r="5" />
        <circle cx="29" cy="18" r="5" />
        <circle cx="26" cy="25" r="4.5" />
      </g>
    </svg>
  );
}

const crackers = [
  ['Why was the snowman scared of pools?', 'That’s where his dad ended up.'],
  ['How do you know it’s Smashmas on a Joy-Con?', 'The stick gets a little snow drift.'],
  [
    'What’s the difference between Santa and my doubles partner?',
    'Santa only has to carry this much once a year.',
  ],
  ['What am I getting for Smashmas?', 'Grabbed, probably. I keep holding shield.'],
  ['What did I get my little brother for Smashmas?', 'The controller I swore was fine.'],
  ['Santa asked, “Have you been good this year?”', '“Does online count?”'],
  ['What do Smash players hang above the fireplace?', 'Three stockings.'],
  ['What’s Captain Falcon’s favourite Smashmas drink?', 'Falcon Punch.'],
  ['Why did the Smash player return their Smashmas presents?', 'They’d agreed on no items.'],
  ['How do Melee players get to the North Pole?', 'Wavedashing through the snow.'],
  ['Why did Ganondorf press B on Smashmas Eve?', 'So his punch would land on Boxing Day.'],
  [
    'Why does the winner of the Smashmas tournament make the gravy?',
    'They’re the only one with any stock left.',
  ],
  [
    'Why did everyone panic when Kirby turned up wearing a Santa hat?',
    'They remembered how he gets his hats.',
  ],
  [
    'How many Fire Emblem characters does it take to carve a Smashmas turkey?',
    'One, but Sakurai brought eight just in case.',
  ],
  ['Why does nobody remember the second verse of Silent Night?', 'Jigglypuff sang the first.'],
  ['Why were the Three Wise Men disqualified from the Smash tournament?', 'They brought items.'],
  ['Why was there no room at the inn in the Smash Bros. nativity?', 'EVERYONE IS HERE!'],
  [
    'Why did Cloud’s credit card get declined during Smashmas shopping?',
    'He’d already broken his Limit.',
  ],
  [
    'What’s the difference between an off-stage Little Mac and a dodgy prawn at Smashmas lunch?',
    'The prawn’s coming back up.',
  ],
];

function Cracker({ index, next }: { index: number; next: () => void }) {
  const [pulled, setPulled] = useState(false);
  const start = useRef<number | null>(null);
  const dragged = useRef(false);
  const [question, answer] = crackers[index]!;
  return (
    <>
      <div className="cracker-slip" data-pulled={pulled || undefined}>
        <strong aria-live="polite">{question}</strong>
        <Button
          variant="plain"
          className="link-button cracker-pull"
          aria-label={pulled ? 'Open the next cracker' : 'Pull the cracker'}
          onPointerDown={(event) => {
            if (!event.isPrimary || event.button !== 0) return;
            dragged.current = false;
            if (pulled) return;
            start.current = event.clientX;
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={(event) => {
            if (start.current === null || !event.currentTarget.hasPointerCapture(event.pointerId))
              return;
            const distance = Math.abs(event.clientX - start.current);
            event.currentTarget.style.setProperty(
              '--stretch',
              String(1 + Math.min(distance, 50) / 420),
            );
          }}
          onPointerUp={(event) => {
            // Touch browsers can suppress click after a swipe. Mouse drags
            // deliver both events, so consume that click exactly once.
            if (
              event.isPrimary &&
              start.current !== null &&
              Math.abs(event.clientX - start.current) >= 12
            ) {
              dragged.current = true;
              setPulled(true);
            }
          }}
          onLostPointerCapture={(event) => {
            start.current = null;
            event.currentTarget.style.removeProperty('--stretch');
          }}
          onClick={(event) => {
            if (dragged.current && event.detail > 0) return;
            if (pulled) next();
            setPulled(!pulled);
          }}
        >
          <svg key={index} data-wrap={index % 3} viewBox="-28 -10 296 90" aria-hidden="true">
            {[false, true].map((right) => (
              <g key={String(right)} transform={right ? 'translate(240 0) scale(-1 1)' : undefined}>
                <g className="cracker-half">
                  <path
                    fill="var(--cracker-shadow)"
                    d="M14 13l32 14 15-13H120l-4 7 8 7-8 7 8 7-8 7 4 7H61L46 43 14 57l6-22Z"
                  />
                  <path fill="var(--cracker-paper)" d="M61 14H120l-4 7 8 7-8 7 8 7-5 4H61z" />
                  <path fill="#ffcf68" d="M43 24h6v22h-6zM66 14h7v42h-7z" />
                  <path fill="#fff6dc" d="M95 18l5 11 12 1-9 8 3 12-11-6-11 6 3-12-9-8 12-1z" />
                </g>
              </g>
            ))}
            {!pulled && (
              <g>
                <path fill="var(--cracker-shadow)" d="M115 14h10v42h-10z" />
                <path fill="var(--cracker-paper)" d="M115 14h10v32h-10z" />
              </g>
            )}
            {pulled && (
              <g className="cracker-sparks">
                <path fill="#ffcd55" d="M120 8l5 19 15 5-15 5-5 20-5-20-15-5 15-5Z" />
                <path
                  stroke="var(--highlight)"
                  strokeWidth="3"
                  d="M99 17l-5-10m44 11 7-10M102 49l-6 10m42-9 5 9"
                />
                <path stroke="var(--action)" strokeWidth="4" d="M111 5l3 4m18 52 3 4" />
              </g>
            )}
          </svg>
        </Button>
        <p aria-live="polite">{pulled ? answer : 'Tap or drag the cracker to pull'}</p>
      </div>
      <div className="cracker-actions">
        <span className="num">
          {index + 1} / {crackers.length}
        </span>
        <Button
          size="small"
          variant={pulled ? 'primary' : 'default'}
          onClick={() => {
            setPulled(false);
            next();
          }}
        >
          {pulled ? 'Pull another cracker' : 'Skip this one'}
        </Button>
      </div>
    </>
  );
}

export function SmashmasTree() {
  const active = useContext(Smashmas);

  const [lit, setLit] = useState(false);
  if (!active) return null;

  return (
    <div className="smashmas-tree">
      <Button
        variant="plain"
        className="link-button"
        aria-label={lit ? 'Dim the Smashmas tree' : 'Fix the tree lights'}
        aria-pressed={lit}
        onClick={() => setLit(!lit)}
      >
        <svg viewBox="0 0 72 82" aria-hidden="true">
          <path fill="#aa6843" d="M32 61h9v17h-9z" />
          <path fill="#096050" d="M36 12L19 37h7L12 54h9L5 73h62L51 54h9L46 37h7z" />
          <path fill="#1c9973" d="M36 12L19 37h7L12 54h9L5 73l31-8z" />
          <path
            fill="#e1f5ef"
            d="M36 12L23 31l9-4 5 5 3-6 7 3zM21 43l8 2-13 5zM45 60l10-1 8 10zM9 68l13-4-6 6z"
          />
          <path
            fill="none"
            stroke="#edb35a"
            strokeWidth="1.6"
            d="M26 36Q34 42 49 40M53 47Q39 58 20 55M17 60Q33 70 56 62"
          />
          {lit && (
            <path
              className="tree-stars"
              fill="#ffc34c"
              d="M14 22l2 6 5 2-5 2-2 6-2-6-5-2 5-2ZM61 9l2 7 5 2-5 2-2 7-2-7-5-2 5-2ZM64 37l1 4 4 1-4 2-1 4-2-4-4-2 4-1Z"
            />
          )}
          <g className="tree-lights">
            <path fill="#ffce57" d="M36 0l3 7 8 1-6 5 2 8-7-4-7 4 2-8-6-5 8-1z" />
            <circle fill="#ff4658" cx="30" cy="39" r="4" />
            <circle fill="#ffdb62" cx="44" cy="52" r="4" />
            <circle fill="#8feaff" cx="24" cy="55" r="3" />
            <circle fill="#ff5369" cx="34" cy="66" r="4" />
            <circle fill="#ffdb62" cx="52" cy="64" r="3" />
          </g>
        </svg>
      </Button>
      <SmashmasGift />
      <DecemberSky />
    </div>
  );
}

export function SmashmasGift({ playerId }: { playerId?: string }) {
  const active = useContext(Smashmas);
  const [open, setOpen] = useState(false);
  const [index, setIndex] = useState(() =>
    playerId ? [...playerId].reduce((n, c) => n + c.charCodeAt(0), 0) % crackers.length : 0,
  );
  if (!active) return null;
  return (
    <Dialog
      title="Smashmas cracker"
      open={open}
      onOpenChange={(value) => {
        setOpen(value);
        if (!value) setIndex((index + 1) % crackers.length);
      }}
      trigger={
        <Button
          variant="plain"
          className="link-button smashmas-gift"
          aria-label="Unwrap a Smashmas present"
        >
          <Parcel />
        </Button>
      }
    >
      <Cracker index={index} next={() => setIndex((index + 1) % crackers.length)} />
    </Dialog>
  );
}

function Parcel() {
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true">
      <path
        stroke="#edac38"
        strokeWidth="4"
        fill="none"
        d="M24 16Q5 11 12 5Q18 0 24 16Q30 0 36 5Q43 11 24 16Z"
      />
      <path fill="#bf2143" d="M6 17h36v27H6z" />
      <path fill="#f53e56" d="M3 14h42v9H3zM6 25h24v19H6z" />
      <path fill="#ffdb72" d="M19 14h9v30h-9z" />
    </svg>
  );
}

export function LooseBulb() {
  const [fixed, setFixed] = useState(false);
  return (
    <Button
      variant="plain"
      className="link-button loose-bulb"
      aria-label={fixed ? 'Dim the fairy light' : 'Fix the fairy light'}
      aria-pressed={fixed}
      onClick={() => setFixed(!fixed)}
    >
      <svg viewBox="0 0 40 28" aria-hidden="true">
        <path stroke="#357460" strokeWidth="2" d="M20 2v8" />
        <path fill="#357460" d="M16 8h8v5h-8z" />
        <rect x="15" y="12" rx="5" width="10" height="14" fill={fixed ? '#ffc64e' : '#697580'} />
        <path stroke="#fff" strokeWidth="1.4" strokeLinecap="round" d="M18 16v3" />
        {fixed && (
          <path stroke="#f5b630" strokeWidth="2" d="M10 13l-4-3m4 11-5 2m25-10 4-3m-4 11 5 2" />
        )}
      </svg>
    </Button>
  );
}

export function Snow({ burst = false }: { burst?: boolean }) {
  return (
    <div aria-hidden="true" className={burst ? 'smashmas-snow blizzard' : 'smashmas-snow'}>
      {burst && (
        <svg viewBox="0 0 76 46" className="smashmas-sleigh">
          <path fill="#198565" d="M13 8h21v20H13z" />
          <path stroke="#ffc554" strokeWidth="4" d="M23 5v20M10 11h27M32 14l17-6 5 18H33z" />
          <path
            fill="#d62843"
            stroke="#ffebbc"
            strokeWidth="2"
            d="M3 16Q17 12 23 22Q46 28 64 17Q62 36 46 36H24Q12 36 9 21Z"
          />
          <path
            fill="none"
            stroke="#ffbe42"
            strokeWidth="3"
            d="M23 35v7M50 35v7M10 42h48Q76 42 70 29"
          />
          <path fill="#ffebbc" d="M34 22l2 5h6l-5 3 2 5-5-3-5 3 2-5-5-3h6z" />
        </svg>
      )}
      {burst && (
        <span className="sleigh-parcel">
          <Parcel />
        </span>
      )}
      {Array.from({ length: burst ? 84 : 40 }, (_, i) => (
        <i
          key={i}
          style={{
            left: `${burst ? (i * 37) % 100 : (i % 2 ? 80 : 0) + ((i * 7.31) % 20)}%`,
            animationDelay: `${-((i * 1.43) % (burst ? 2 : 11))}s`,
          }}
        />
      ))}
    </div>
  );
}

export function Snowman() {
  const [stocks, setStocks] = useState(3);
  const caption = ['Out in pools', 'Last stock', '2 stocks', '3 stocks'][stocks];
  return (
    <Button
      variant="plain"
      className="link-button smashmas-snowman"
      aria-label={
        stocks ? `Snowman, ${caption}. Take a stock` : 'Out in pools. Rebuild the snowman'
      }
      onClick={() => setStocks(stocks ? stocks - 1 : 3)}
    >
      <svg key={stocks} viewBox="0 0 80 76" aria-hidden="true">
        <ellipse cx="40" cy="69" rx="36" ry="5" fill="#78c9e4" />
        {stocks > 0 ? (
          <g stroke="#598593" strokeWidth="1.3" fill="#fffdf4">
            {stocks > 2 && <ellipse cx="40" cy="57" rx="24" ry="15" />}
            <g transform={`translate(0 ${stocks === 2 ? 15 : stocks === 1 ? 36 : 0})`}>
              {stocks > 1 && (
                <>
                  <path
                    stroke="#9f6431"
                    strokeWidth="3"
                    d="M29 43L9 29m7 4v-9m37 18 20-16m-6 5 8 2"
                  />
                  <ellipse cx="40" cy="40" rx="19" ry="15" />
                  <path
                    stroke="#20253c"
                    strokeLinecap="round"
                    strokeWidth="5"
                    d="M39 41h.1m0 7h.1"
                  />
                  <path
                    fill="#e1364a"
                    stroke="#922341"
                    d="M25 29q15 5 30 0v6l-5 1 5 11-7 1-4-11-19-2z"
                  />
                </>
              )}
              <circle cx="40" cy="21" r="14" />
              <path stroke="#20253c" strokeLinecap="round" strokeWidth="3.8" d="M31 21h.1m9 0h.1" />
              <path fill="#f98d29" stroke="none" d="M36 22l-17 3 17 2Z" />
              <path fill="#282f44" stroke="#67718d" d="M28 13V2h24v11h7v4H21v-4z" />
              <path stroke="#eb435d" strokeWidth="3.5" d="M29 10h22" />
            </g>
          </g>
        ) : (
          <>
            <path fill="#282f44" d="M42 65l4-13 19 5-4 13 6 2-1 3-31-8 1-4z" />
            <path fill="#f98d29" d="M27 62L9 68l20-1Z" />
            <circle fill="#282f44" cx="31" cy="71" r="2" />
          </>
        )}
      </svg>
      <span aria-live="polite">{caption}</span>
    </Button>
  );
}
