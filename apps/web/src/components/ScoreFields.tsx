import { useId } from 'react';
import { Field } from './ui/Field';
import { Button } from './ui/Button';
import {
  attendeeGameCounts,
  outsideButtonScoreRange,
  type ScoreInputValue,
} from '../lib/scoreReportScores';

export type { ScoreInputValue } from '../lib/scoreReportScores';

/** Shared presentation only: revision, request ID and reporting rules stay with callers. */
export function ScoreFields({
  player1Name,
  player2Name,
  score1,
  score2,
  onScore1,
  onScore2,
  disabled = false,
  requireDecisive = true,
  controls = 'inputs',
}: {
  player1Name: string | null;
  player2Name: string | null;
  score1: ScoreInputValue;
  score2: ScoreInputValue;
  onScore1: (value: ScoreInputValue) => void;
  onScore2: (value: ScoreInputValue) => void;
  disabled?: boolean;
  requireDecisive?: boolean;
  controls?: 'inputs' | 'buttons';
}) {
  const hintId = useId();
  if (controls === 'buttons') {
    return (
      <div className="ui-score-fields">
        {[
          { name: player1Name || 'Player 1', value: score1, update: onScore1 },
          { name: player2Name || 'Player 2', value: score2, update: onScore2 },
        ].map(({ name, value, update }, side) => (
          <div className="ui-field" key={side}>
            <strong id={`${hintId}-player-${side}`}>{name}</strong>
            <div
              className="ui-score-button-grid"
              role="group"
              aria-labelledby={`${hintId}-player-${side}`}
              aria-describedby={hintId}
            >
              {attendeeGameCounts.map((count) => (
                <Button
                  key={count}
                  aria-label={`${name}: ${count} ${count === 1 ? 'game' : 'games'}`}
                  aria-pressed={count === value}
                  variant={count === value ? 'primary' : 'default'}
                  disabled={disabled}
                  onClick={() => update(count)}
                >
                  {count}
                </Button>
              ))}
            </div>
          </div>
        ))}
        <p className="ui-field-hint" id={hintId}>
          {outsideButtonScoreRange(score1) || outsideButtonScoreRange(score2)
            ? 'Your draft includes a score outside 0–3. Check the score or ask a TO.'
            : requireDecisive && score1 !== '' && score1 === score2
              ? 'Enter a final score with a winner. For scores above 3, ask a TO.'
              : 'Games won by each player. For scores above 3, ask a TO.'}
        </p>
      </div>
    );
  }
  return (
    <div className="ui-score-fields">
      <div className="ops-score-inputs">
        <Field
          label={player1Name || 'Player 1'}
          type="number"
          inputMode="numeric"
          min={0}
          max={5}
          step={1}
          required
          value={score1}
          disabled={disabled}
          aria-describedby={hintId}
          onChange={(event) =>
            onScore1(event.target.value === '' ? '' : Number(event.target.value))
          }
        />
        <Field
          label={player2Name || 'Player 2'}
          type="number"
          inputMode="numeric"
          min={0}
          max={5}
          step={1}
          required
          value={score2}
          disabled={disabled}
          aria-describedby={hintId}
          onChange={(event) =>
            onScore2(event.target.value === '' ? '' : Number(event.target.value))
          }
        />
      </div>
      <p className="ui-field-hint" id={hintId}>
        {requireDecisive && score1 !== '' && score1 === score2
          ? 'Enter a final score with a winner.'
          : 'Games won by each player.'}
      </p>
    </div>
  );
}
