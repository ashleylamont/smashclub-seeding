import { useId } from 'react';
import { Disclosure } from './ui/Disclosure';
import { ScoreStepper } from './ui/ScoreStepper';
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
  onResult,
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
  onResult?: (first: ScoreInputValue, second: ScoreInputValue) => void;
  onScore1: (value: ScoreInputValue) => void;
  onScore2: (value: ScoreInputValue) => void;
  disabled?: boolean;
  requireDecisive?: boolean;
  controls?: 'inputs' | 'buttons';
}) {
  const hintId = useId();
  if (onResult) {
    const names = [player1Name || 'Player 1', player2Name || 'Player 2'];
    // An empty game count marks the chosen side until a score is picked.
    // Changing the winner invalidates both counts in the same draft edit.
    const winner =
      score1 === score2
        ? undefined
        : score1 === ''
          ? 0
          : score2 === ''
            ? 1
            : score1 > score2
              ? 0
              : 1;
    const name = winner === undefined ? undefined : names[winner];
    const max = controls === 'buttons' ? 3 : 5;
    const exceptional = (score1 !== '' && score1 > max) || (score2 !== '' && score2 > max);
    const choices = (wins: number) =>
      Array.from({ length: wins }, (_, losses) => {
        const first = winner === 0 ? wins : losses;
        const second = winner === 0 ? losses : wins;
        const pressed = score1 === first && score2 === second;
        return (
          <Button
            key={`${wins}-${losses}`}
            disabled={disabled}
            aria-pressed={pressed}
            variant={pressed ? 'primary' : 'default'}
            onClick={() => onResult(first, second)}
          >
            {wins}–{losses}
          </Button>
        );
      });
    return (
      <div className="ui-score-fields ui-result-choice">
        <div role="group" aria-labelledby={hintId}>
          <strong id={hintId}>Who won?</strong>
          <div className="ui-result-options">
            {names.map((player, index) => (
              <Button
                key={index}
                disabled={disabled}
                aria-pressed={winner === index}
                variant={winner === index ? 'primary' : 'default'}
                onClick={() => {
                  if (index !== winner) onResult(index === 0 ? '' : 0, index === 1 ? '' : 0);
                }}
              >
                {player}
              </Button>
            ))}
          </div>
        </div>
        {winner !== undefined && (
          <div role="group" aria-labelledby={`${hintId}-score`}>
            <strong id={`${hintId}-score`}>{name}’s winning score</strong>
            <div className="ui-result-options">{choices(2)}</div>
            <Disclosure
              title="Other scores"
              defaultOpen={
                Boolean(score1 || score2) && Math.max(Number(score1), Number(score2)) !== 2
              }
            >
              <div className="ui-result-options ui-result-scores">
                {choices(3)}
                {choices(1)}
                {max > 3 && (
                  <>
                    {choices(4)}
                    {choices(5)}
                  </>
                )}
              </div>
            </Disclosure>
          </div>
        )}
        {exceptional && (
          <p className="ui-field-hint">
            Your draft includes a score outside 0–{max}. Check the score or ask a TO.
          </p>
        )}
      </div>
    );
  }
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
        <ScoreStepper
          label={player1Name || 'Player 1'}
          value={score1}
          max={5}
          onChange={onScore1}
          disabled={disabled}
          hintId={hintId}
        />
        <ScoreStepper
          label={player2Name || 'Player 2'}
          value={score2}
          max={5}
          onChange={onScore2}
          disabled={disabled}
          hintId={hintId}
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
