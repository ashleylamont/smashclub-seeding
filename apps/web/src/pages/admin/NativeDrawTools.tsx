import { isKnockout } from '@smashclub/shared';
import { EventBrackets } from '../../components/EventNightBoard';
import { Notice } from '../../components/ui/Feedback';
import { BracketBackupSheets } from './BracketBackupSheets';
import type { Overview } from './dispatchTypes';
import { canSoftLockDraw } from './opsEventStatus';
import '../../styles/event-board.css';

/** Read-only tools remain available after finalization and while a draw is paused. */
export function NativeDrawTools({ data }: { data: Overview }) {
  if (data.plan.structure === 'round_robin')
    return (
      <Notice>
        Round-robin events use the pool standings above; there is no elimination bracket.
      </Notice>
    );
  const generated = data.nativeBrackets.length > 0;
  const ended = data.plan.status === 'complete' || data.plan.status === 'cancelled';
  return (
    <section className="app-event-board" aria-label="Tournament draw">
      {generated ? (
        <EventBrackets
          brackets={data.nativeBrackets}
          matches={data.matches}
          entrants={data.entrants}
          linked={[]}
        />
      ) : (
        <>
          <h2>Tournament draw</h2>
          <p>
            {ended
              ? 'No elimination bracket was generated for this event.'
              : isKnockout(data.plan.structure)
                ? canSoftLockDraw(data.plan)
                  ? 'Soft-lock the draw above to view the bracket and print its match order.'
                  : 'The knockout bracket is unavailable.'
                : data.plan.structure === 'pipeline'
                  ? 'Preview and create the configured finals after qualification. Printable draws appear here once created.'
                  : 'Finals are not created yet. Preview finals above to review the proposed pairings; paper templates are available below.'}
          </p>
        </>
      )}
      {(generated || (!isKnockout(data.plan.structure) && data.plan.structure !== 'pipeline')) && (
        <BracketBackupSheets data={data} />
      )}
    </section>
  );
}
