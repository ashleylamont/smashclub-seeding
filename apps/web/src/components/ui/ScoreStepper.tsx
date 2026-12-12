import { useId } from 'react';
import { Input } from './Input';
import { Button } from './Button';

export function ScoreStepper({
  label,
  value,
  onChange,
  disabled,
  hintId,
  max,
}: {
  label: string;
  value: number | '';
  onChange: (next: number | '') => void;
  disabled: boolean;
  hintId: string;
  max: number;
}) {
  const id = useId();
  const score = value === '' ? 0 : value;
  return (
    <div className="ui-field">
      <label htmlFor={id}>{label}</label>
      <div className="ui-score-stepper">
        <Input
          id={id}
          type="number"
          inputMode="numeric"
          min={0}
          max={max}
          step={1}
          required
          value={value}
          disabled={disabled}
          aria-describedby={hintId}
          onChange={(event) =>
            onChange(event.target.value === '' ? '' : Number(event.target.value))
          }
        />
        <Button
          className="ui-score-decrement"
          aria-label={`Subtract a game from ${label}`}
          disabled={disabled || score <= 0}
          onClick={() => onChange(score - 1)}
        >
          −
        </Button>
        <Button
          aria-label={`Add a game to ${label}`}
          disabled={disabled || score >= max}
          onClick={() => onChange(score + 1)}
        >
          +
        </Button>
      </div>
    </div>
  );
}
