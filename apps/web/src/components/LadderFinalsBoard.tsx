import { SmashmasTerm } from './SmashmasExtras';
import { useState } from 'react';
import type { TournamentPipeline } from '@smashclub/shared';
import type { PublicEventSnapshot } from '../lib/usePlayerEventHub';
import { ladderFinalGroups, ladderGroupTitle, previewLadderBracket } from '../lib/ladderProgress';
import { liveBracketLanes } from '../lib/eventBracket';
import { formatDate } from '../lib/format';
import { EventBrackets } from './EventNightBoard';
import { EventBracketLane, EventPlacementMatches } from './EventBracketLane';
import { Select, SelectItem } from './ui/Select';
import type { MatchPlayerPreview } from '../lib/playerHubView';
import './LadderRoundBoard.css';

export function LadderFinalsBoard({
  data,
  pipeline,
  identities,
  player,
  recordedOnly,
  canPreviewMatchPlayer,
  profileMemberNames,
}: {
  data: PublicEventSnapshot;
  pipeline: TournamentPipeline;
  identities: ReadonlySet<string>;
  player: string;
  recordedOnly: boolean;
  canPreviewMatchPlayer?: MatchPlayerPreview;
  profileMemberNames?: Readonly<Record<string, string>>;
}) {
  const [chosen, setChosen] = useState<{ key: string; player: string }>();
  const fields = data.qualification ?? [];
  const divisions = [
    ...new Set([
      ...fields.map(({ division }) => division),
      ...data.nativeBrackets.map(({ division }) => division),
    ]),
  ];
  if (divisions.length === 0 && pipeline.divisions === 1) divisions.push('upper');
  const groups = divisions.flatMap((division) => {
    const field = fields.find((item) => item.division === division);
    const published = data.nativeBrackets.filter((bracket) => bracket.division === division);
    const count =
      field?.standings.length ??
      (published.length > 0
        ? published.reduce((total, bracket) => total + bracket.entrantIds.length, 0)
        : pipeline.divisions === 1
          ? data.entrants.length
          : 0);
    return ladderFinalGroups(pipeline, division, count, published).filter(
      (group) => !recordedOnly || group.published,
    );
  });
  const assigned = groups.find(
    (group) =>
      group.bracketId &&
      data.nativeBrackets
        .find(({ id }) => id === group.bracketId)
        ?.entrantIds.some((id) => identities.has(id)),
  );
  const selected =
    (chosen?.player === player && groups.find(({ key }) => key === chosen.key)) ||
    assigned ||
    groups[0];
  const published = selected?.bracketId
    ? data.nativeBrackets.find(({ id }) => id === selected.bracketId)
    : undefined;
  const preview = selected && !published ? previewLadderBracket(selected) : undefined;
  const picker = selected && (
    <label className="ui-field ladder-finals-picker">
      <Select
        aria-label="Choose a finals bracket"
        value={selected.key}
        onValueChange={(key) => setChosen({ key, player })}
      >
        {groups.map((group) => (
          <SelectItem key={group.key} value={group.key}>
            {ladderGroupTitle(group)}
          </SelectItem>
        ))}
      </Select>
    </label>
  );
  return (
    <div className="ladder-finals-board">
      {!published && (
        <h2>
          <SmashmasTerm festive="The final sleigh ride">Finals brackets</SmashmasTerm>
        </h2>
      )}
      {!published && picker}
      {!selected ? (
        <p>
          {recordedOnly
            ? 'No finals draw was published.'
            : 'Finals groups will appear when the qualification field is published.'}
        </p>
      ) : (
        <>
          {published ? (
            <EventBrackets
              title={null}
              singleBracketTitle={ladderGroupTitle(selected)}
              bracketPicker={picker}
              brackets={[published]}
              matches={data.matches}
              entrants={data.entrants}
              linked={[]}
              recordedOnly={recordedOnly}
              canPreviewMatchPlayer={canPreviewMatchPlayer}
              profileMemberNames={profileMemberNames}
              showSeeds
              highlightEntrants={identities}
              graphicContext={{
                eventName: data.plan.name,
                eventDate: formatDate(data.plan.eventDate),
                format: data.plan.competitionFormat ?? 'singles',
                structure: data.plan.structure,
                state: recordedOnly ? 'closed' : data.plan.drawPaused ? 'paused' : 'published',
              }}
            />
          ) : (
            preview && (
              <section className="ladder-preview-bracket">
                <p className="event-live-note">
                  Projected bracket · slots use final ladder places. Entrants and opponents are not
                  assigned until the draw is published. Scroll sideways to follow later rounds.
                </p>
                {selected.start === selected.end && (
                  <p>
                    One projected entrant; the organiser's published draw determines advancement.
                  </p>
                )}
                {liveBracketLanes(preview.matches.filter((match) => !match.placement)).map(
                  (lane) => (
                    <EventBracketLane
                      key={`${selected.key}:${lane.key}`}
                      matches={lane.matches}
                      lane={lane.key}
                      title={lane.title}
                      label={`${ladderGroupTitle(selected)} ${lane.title || 'bracket rounds'}`}
                      labels={preview.labels}
                      sideLabels={preview.sideLabels}
                      roundTitles={
                        !lane.title &&
                        new Set(lane.matches.map((match) => match.nativeRound)).size === 3
                          ? ['Quarter-finals', 'Semi-finals', 'Final']
                          : undefined
                      }
                    />
                  ),
                )}
                <EventPlacementMatches
                  entrants={selected.end - selected.start + 1}
                  rankStart={selected.start}
                  matches={preview.matches.filter((match) => match.placement)}
                  labels={preview.labels}
                  sideLabels={preview.sideLabels}
                />
              </section>
            )
          )}
        </>
      )}
    </div>
  );
}
