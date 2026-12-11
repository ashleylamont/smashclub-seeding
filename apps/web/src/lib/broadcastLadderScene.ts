import { broadcastLadderFields, type ProgressData } from './broadcastProgress';
import type { LiveMatch } from './eventDisplay';
import type { OverlaySidebar } from './obsCaptureLayout';

export function broadcastLadderScene({
  data,
  onStream,
  sidebar,
  closed,
  showCameraOpening,
  poolScope,
}: {
  data: Pick<ProgressData, 'qualification' | 'entrants'>;
  onStream: LiveMatch | undefined;
  sidebar: OverlaySidebar;
  closed: boolean;
  showCameraOpening: boolean;
  poolScope?: string;
}) {
  // Show the field actually playing, not an unrelated division. Full fields rotate in intermission.
  const activeQualification =
    onStream?.stage === 'group'
      ? data.qualification?.find(
          (field) => field.division === onStream.division && field.poolIndex === onStream.poolIndex,
        )
      : undefined;
  const roundLabel =
    activeQualification && onStream?.nativeRound
      ? `${activeQualification.kind.toUpperCase()} ROUND ${onStream.nativeRound}`
      : activeQualification?.kind.toUpperCase();
  const setLabel = closed
    ? 'NO ACTIVE SET'
    : onStream?.stage === 'group'
      ? (roundLabel ?? 'ROUND ROBIN')
      : onStream?.stage?.toUpperCase();
  const fields = broadcastLadderFields({ qualification: data.qualification, poolScope });
  const activeLadder = fields.find((field) => field === activeQualification && !field.complete);
  const ladder =
    sidebar.ladderStandings && !showCameraOpening && activeLadder
      ? { field: activeLadder, names: new Map(data.entrants.map(({ id, name }) => [id, name])) }
      : undefined;
  const recentResults =
    ladder && sidebar.recentResults === 'sidebar' ? 'ticker' : sidebar.recentResults;
  return { setLabel, ladder, recentResults, hasLadder: fields.length > 0 };
}
