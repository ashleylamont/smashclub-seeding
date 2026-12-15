import './PipelineFields.css';
import { useId } from 'react';
import { adaptiveQualifier, defaultPipeline, type TournamentPipeline } from '@smashclub/shared';
import { Button } from '../../../components/ui/Button';
import { Checkbox } from '../../../components/ui/Checkbox';
import { Input } from '../../../components/ui/Input';
import { Select, SelectItem } from '../../../components/ui/Select';

type Props = {
  pipeline: TournamentPipeline;
  onChange: (value: TournamentPipeline) => void;
  disabled?: boolean;
};
export function PipelineFields({ pipeline, onChange, disabled }: Props) {
  const adaptive = adaptiveQualifier(pipeline);
  const responseHintId = useId();
  const scheduleHintId = useId();
  const stages = pipeline.finals;
  const last = stages.at(-1)!;
  const changeStage = (index: number, input: Partial<TournamentPipeline['finals'][number]>) =>
    onChange({
      ...pipeline,
      finals: stages.map((stage, i) => (i === index ? { ...stage, ...input } : stage)),
      repeatLast: input.entrants === 'remaining' ? false : pipeline.repeatLast,
    });
  return (
    <div className="section">
      <h4>Qualification</h4>
      <div className="form-field">
        <span className="form-label">Field</span>
        <Select
          value={String(pipeline.divisions)}
          aria-label="Field"
          disabled={disabled}
          onValueChange={(value) => onChange({ ...pipeline, divisions: value === '2' ? 2 : 1 })}
        >
          <SelectItem value="1">One open field</SelectItem>
          <SelectItem value="2">Upper and Lower</SelectItem>
        </Select>
      </div>
      <div className="form-field">
        <span className="form-label">Pairing format</span>
        <Select
          value={pipeline.qualification.kind}
          aria-label="Pairing format"
          disabled={disabled}
          onValueChange={(value) => {
            const kind = value as TournamentPipeline['qualification']['kind'];
            onChange({
              ...pipeline,
              qualification:
                kind === 'ladder'
                  ? {
                      kind,
                      rounds: adaptive?.rounds ?? 3,
                      startingGapPercent: 50,
                      ratingResponse: 'flat',
                      ratingStep: 150,
                    }
                  : kind === 'swiss'
                    ? { kind, rounds: adaptive?.rounds ?? 3 }
                    : { kind },
            });
          }}
        >
          <SelectItem value="pools">Round-robin pools</SelectItem>
          <SelectItem value="round_robin">One round robin per field</SelectItem>
          <SelectItem value="swiss">Swiss</SelectItem>
          <SelectItem value="ladder">Live rating ladder</SelectItem>
        </Select>
      </div>
      {adaptive && (
        <label className="form-field">
          <span className="form-label">Qualifying rounds</span>
          <Input
            type="number"
            min={1}
            max={12}
            value={adaptive.rounds}
            disabled={disabled}
            onChange={(e) => {
              const rounds = Number(e.target.value);
              if (Number.isInteger(rounds) && rounds >= 1 && rounds <= 12)
                onChange({ ...pipeline, qualification: { ...adaptive, rounds } });
            }}
          />
          <span className="form-hint">
            {adaptive.kind === 'swiss'
              ? 'Pair by record and prefer fresh opponents.'
              : 'Pair by event skill estimate and prefer fresh opponents.'}{' '}
            {adaptive.kind === 'swiss' && 'Finish each round before drawing the next.'}
          </span>
        </label>
      )}
      {adaptive?.kind === 'ladder' && (
        <div className="form-field">
          <label className="form-field">
            <span className="form-label">Starting gap retained</span>
            <Select
              aria-label="Starting gap retained"
              disabled={disabled}
              value={String(adaptive.startingGapPercent ?? 100)}
              onValueChange={(value) =>
                onChange({
                  ...pipeline,
                  qualification: { ...adaptive, startingGapPercent: Number(value) },
                })
              }
            >
              {[...new Set([0, 25, 50, 75, 100, adaptive.startingGapPercent ?? 100])]
                .sort((a, b) => a - b)
                .map((percent) => (
                  <SelectItem key={percent} value={String(percent)}>
                    {percent}%
                    {percent === 0 ? ' · Equal starts' : percent === 100 ? ' · Full gaps' : ''}
                  </SelectItem>
                ))}
            </Select>
            <span className="form-hint">
              At 50%, a 200-point lead starts at 100. Unrated players start at 1300. Club ratings
              stay unchanged.
            </span>
          </label>
          <span className="form-label">Ladder rating updates</span>
          <Select
            value={adaptive.ratingResponse ?? 'history'}
            aria-label="Ladder rating updates"
            aria-describedby={responseHintId}
            disabled={disabled}
            onValueChange={(value) =>
              onChange({
                ...pipeline,
                qualification: {
                  ...adaptive,
                  ratingResponse: value === 'flat' ? 'flat' : 'history',
                },
              })
            }
          >
            <SelectItem value="history">Faster for unrated players</SelectItem>
            <SelectItem value="flat">Same pace for everyone</SelectItem>
          </Select>
          <span className="form-hint" id={responseHintId}>
            {adaptive.ratingResponse === 'flat'
              ? 'Everyone uses the same update rate for played sets.'
              : 'Estimates for unrated entrants respond faster to played sets.'}
          </span>
        </div>
      )}
      {adaptive?.kind === 'ladder' && adaptive.ratingResponse === 'flat' && (
        <div className="form-field">
          <span className="form-label">Rating step</span>
          <Select
            aria-label="Rating step"
            value={String(adaptive.ratingStep ?? 150)}
            disabled={disabled}
            onValueChange={(value) =>
              onChange({ ...pipeline, qualification: { ...adaptive, ratingStep: Number(value) } })
            }
          >
            {[...new Set([65, 100, 150, 200, 240, adaptive.ratingStep ?? 150])]
              .sort((a, b) => a - b)
              .map((step) => (
                <SelectItem key={step} value={String(step)}>
                  {step}
                </SelectItem>
              ))}
          </Select>
          <span className="form-hint">
            Larger steps give tonight’s results more weight. A 2–0 win between equals moves each
            rating by {(adaptive.ratingStep ?? 150) / 2} points.
          </span>
        </div>
      )}
      {adaptive?.kind === 'ladder' && (
        <div className="form-field">
          <span className="form-label">Ladder round scheduling</span>
          <Select
            aria-label="Ladder round scheduling"
            aria-describedby={scheduleHintId}
            disabled={disabled}
            value={adaptive.roundScheduling ?? 'together'}
            onValueChange={(value) =>
              onChange({
                ...pipeline,
                qualification: {
                  ...adaptive,
                  roundScheduling: value === 'rolling' ? 'rolling' : 'together',
                },
              })
            }
          >
            <SelectItem value="together">Finish each round together</SelectItem>
            <SelectItem value="rolling">Let rounds overlap</SelectItem>
          </Select>
          <span className="form-hint" id={scheduleHintId}>
            {adaptive.roundScheduling === 'rolling'
              ? 'A free station can take a close, fresh pairing once both entrants finish the previous round. Time estimates assume rounds finish together.'
              : 'The next round is drawn after all results in the current round are confirmed.'}
          </span>
        </div>
      )}
      <h4>Finals {pipeline.divisions === 2 && 'in each division'}</h4>
      <p className="muted">Brackets take consecutive places from the qualification standings.</p>
      {stages.map((stage, index) => (
        <fieldset className="section pipeline-bracket-fields" key={index} disabled={disabled}>
          <legend>Bracket {index + 1}</legend>
          <label className="form-field">
            <span className="form-label">Name</span>
            <Input
              defaultValue={stage.name}
              key={stage.name}
              maxLength={60}
              onBlur={(e) => {
                const name = e.currentTarget.value.trim();
                if (name && name !== stage.name) changeStage(index, { name });
                else e.currentTarget.value = stage.name;
              }}
            />
          </label>
          <div className="form-field">
            <span className="form-label">Bracket type</span>
            <Select
              value={stage.kind}
              aria-label={`Bracket ${index + 1} type`}
              disabled={disabled}
              onValueChange={(kind) => changeStage(index, { kind: kind as typeof stage.kind })}
            >
              <SelectItem value="single_elimination">Single elimination</SelectItem>
              <SelectItem value="double_elimination">Double elimination</SelectItem>
              <SelectItem value="placement">Single elimination + placement</SelectItem>
            </Select>
          </div>
          <label className="form-field">
            <span className="form-label">Entrants</span>
            <Input
              type="number"
              aria-label={`Bracket ${index + 1} entrants`}
              min={2}
              max={128}
              value={stage.entrants === 'remaining' ? '' : stage.entrants}
              placeholder={index === stages.length - 1 ? 'All remaining' : undefined}
              onChange={(e) => {
                const count = Number(e.target.value);
                if (!e.target.value && index === stages.length - 1)
                  changeStage(index, { entrants: 'remaining' });
                else if (Number.isInteger(count) && count >= 2 && count <= 128)
                  changeStage(index, { entrants: count });
              }}
            />
          </label>
          {stages.length > 1 && (
            <Button
              type="button"
              onClick={() =>
                onChange({
                  ...pipeline,
                  finals: stages.filter((_, i) => i !== index),
                })
              }
            >
              Remove bracket {index + 1}
            </Button>
          )}
        </fieldset>
      ))}
      <Button
        type="button"
        disabled={disabled || stages.length >= 16}
        onClick={() =>
          onChange({
            ...pipeline,
            finals: [
              ...stages.map((stage) =>
                stage.entrants === 'remaining' ? { ...stage, entrants: 8 as const } : stage,
              ),
              { ...defaultPipeline.finals[1]! },
            ],
          })
        }
      >
        Add bracket
      </Button>
      {last.entrants !== 'remaining' && (
        <label className="form-field">
          <span>
            <Checkbox
              disabled={disabled}
              checked={pipeline.repeatLast}
              onCheckedChange={(repeatLast) => onChange({ ...pipeline, repeatLast })}
            />{' '}
            Repeat the last bracket until every entrant is assigned
          </span>
        </label>
      )}
    </div>
  );
}
