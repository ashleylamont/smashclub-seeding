import { useState } from 'react';
import type { EventPicks } from '../lib/useEventPicks';
import { Button } from './ui/Button';
import { Switch } from './ui/Switch';

type SetView = EventPicks['featured'][number];

export function BoostPick({
  current,
  available,
  canPick,
  canEdit,
  disabled,
  pending,
  save,
  reset,
}: {
  current: SetView;
  available: number | null;
  canPick: boolean;
  canEdit: boolean;
  disabled: boolean;
  pending: boolean;
  save: (id: string, boost: boolean) => void;
  reset: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [selected, setSelected] = useState(current.ownPick);
  const [boost, setBoost] = useState(current.ownBoost);
  const players = [current.player1, current.player2];
  const values = current.values!;
  const out = available === 0 && !current.ownBoost;
  const blocked = disabled || pending;
  if (!canPick && !(canEdit && editing)) {
    const own = players.findIndex((p) => p.id === current.ownPick);
    return (
      <>
        <strong>
          {current.player1.name} vs {current.player2.name}
        </strong>
        {own >= 0 && current.status !== 'settled' && current.status !== 'void' && (
          <p>
            {current.ownBoost ? 'Boosted' : 'Standard'} · +
            {values[own]! * (current.ownBoost ? 2 : 1)} if correct
          </p>
        )}
        {canEdit && (
          <div className="ui-actions">
            <Button
              disabled={blocked}
              onClick={() => {
                reset();
                setEditing(true);
              }}
            >
              Change pick
            </Button>
          </div>
        )}
      </>
    );
  }
  return (
    <>
      <div className="crowd-points-summary crowd-pick-action">
        <strong>{editing ? 'Change your pick' : 'Pick the winner'}</strong>
        {available !== null && (
          <label className="crowd-boost-switch">
            <Switch
              disabled={blocked || (out && !boost)}
              checked={boost}
              onCheckedChange={(value) => {
                reset();
                setBoost(value);
              }}
            />
            Boost ×2
          </label>
        )}
      </div>
      <div className="crowd-picks-market">
        {players.map(({ id, name }, index) => {
          const value = values[index]!;
          return (
            <div key={id} className="crowd-picks-side">
              <Button
                variant={!editing || selected === id ? 'primary' : 'default'}
                aria-pressed={editing ? selected === id : undefined}
                disabled={blocked || (out && boost)}
                onClick={() => (editing ? setSelected(id) : save(id, boost))}
              >
                <span className="crowd-forecast-choice">
                  <strong>{name}</strong>
                  <span key={Number(boost)}>
                    {value === 2 ? 'Upset · ' : ''}+{value * (boost ? 2 : 1)}
                  </span>
                </span>
              </Button>
            </div>
          );
        })}
      </div>
      {out && boost && (
        <p role="status">No boosts left. Switch off Boost to make a standard pick.</p>
      )}
      {editing ? (
        <div className="ui-actions">
          <Button
            variant="primary"
            pending={pending}
            disabled={
              blocked ||
              (out && boost) ||
              (selected === current.ownPick && boost === current.ownBoost)
            }
            onClick={() => save(selected!, boost)}
          >
            Save changes
          </Button>
          <Button
            disabled={pending}
            onClick={() => {
              reset();
              setSelected(current.ownPick);
              setBoost(current.ownBoost);
              setEditing(false);
            }}
          >
            Cancel
          </Button>
        </div>
      ) : (
        <p className="muted">
          {available === null
            ? 'Your pick is public under a spectator alias.'
            : 'Picks are public. A miss scores zero.'}
        </p>
      )}
    </>
  );
}
