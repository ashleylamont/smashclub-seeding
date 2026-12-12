import { useContext, useState } from 'react';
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
  ['Why does Santa panic on his last stock?', 'He only respawns once a year.'],
  ['How do you know it’s Christmas on a Joy-Con?', 'The stick gets a little snow drift.'],
  ['Why did the TO hang mistletoe over the setup?', 'So someone would finally approach.'],
  ['Why was the snowman scared of pools?', 'That’s where his dad ended up.'],
  [
    'What’s the difference between Santa and my doubles partner?',
    'Santa only carries me once a year.',
  ],
  ['What am I getting for Christmas?', 'Grabbed, probably. I keep holding shield.'],
  ['What’s a TO’s favourite carol?', 'Silent Night. Everyone reported their own scores.'],
  ['Why did the gingerbread man miss his tech?', 'He crumbled under pressure.'],
  ['What did Santa say when I asked for a better recovery?', '“Have you tried saving your jump?”'],
  ['Why did the elf ask for a receipt?', 'He wanted to return to neutral.'],
  ['Why does Santa check his list twice?', 'Someone always enters under two different tags.'],
  ['What’s a Smashmas miracle?', 'Eight setups. Eight HDMI cables.'],
];

export function SmashmasTree() {
  const active = useContext(Smashmas);
  const [open, setOpen] = useState(false);
  const [index, setIndex] = useState(0);
  const [lit, setLit] = useState(false);
  if (!active) return null;
  const [question, answer] = crackers[index]!;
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
      <Dialog
        title="Smashmas cracker"
        open={open}
        onOpenChange={(value) => {
          setOpen(value);
          if (!value) setIndex((index + 1) % crackers.length);
        }}
        trigger={
          <Button variant="plain" className="link-button" aria-label="Unwrap a Smashmas present">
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
          </Button>
        }
      >
        <div className="cracker-slip" aria-live="polite">
          <svg key={index} data-wrap={index % 3} viewBox="0 0 240 70" aria-hidden="true">
            <path
              fill="var(--cracker-shadow)"
              d="M14 13l32 14 15-13h118l15 13 32-14-6 22 6 22-32-14-15 13H61L46 43 14 57l6-22Z"
            />
            <path fill="var(--cracker-paper)" d="M61 14h118v32H61z" />
            <path
              fill="#ffcf68"
              d="M43 24h6v22h-6zM191 24h6v22h-6zM66 14h7v42h-7zM167 14h7v42h-7z"
            />
            <path
              fill="#fff6dc"
              d="M120 18l5 11 12 1-9 8 3 12-11-6-11 6 3-12-9-8 12-1zM88 26l2 7 7 2-7 2-2 7-2-7-7-2 7-2zM152 26l2 7 7 2-7 2-2 7-2-7-7-2 7-2z"
            />
            <g className="cracker-sparks">
              <path
                stroke="var(--highlight)"
                strokeWidth="3"
                d="M47 14l-4-9m10 9 5-8M6 29l-4-6m4 17-4 7m191 9 4 9m-10-9-5 8m52-35 4-6m-4 17 4 7"
              />
              <path
                stroke="var(--action)"
                strokeWidth="4"
                d="M78 5l7 2m-48 51-6 5m167-49 5-7m-48 55 6 3"
              />
            </g>
          </svg>
          <strong>{question}</strong>
          <p>{answer}</p>
        </div>
        <div className="cracker-actions">
          <span className="num">
            {index + 1} / {crackers.length}
          </span>
          <Button variant="primary" onClick={() => setIndex((index + 1) % crackers.length)}>
            Pull another cracker
          </Button>
        </div>
      </Dialog>
    </div>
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
