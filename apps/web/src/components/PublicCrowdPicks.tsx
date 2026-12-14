import { Link } from '@tanstack/react-router';
import { formatDate } from '../lib/format';
import type { PublicHistory, PublicMatch } from '../lib/publicCrowdPicks';
import './CrowdPicks.css';

export function CrowdMatchPicksLink({ planId, matchId }: { planId: string; matchId: string }) {
  return (
    <Link to="/crowd-picks/matches/$planId/$matchId" params={{ planId, matchId }}>
      View match picks
    </Link>
  );
}

export function CrowdMatchPickers({ sides }: { sides: PublicMatch['sides'] }) {
  return (
    <div className="crowd-supporters">
      {sides.map(({ name, pickers, legacyCount }, index) => (
        <div className="crowd-supporters-side" key={index}>
          <strong>{name}</strong>
          <p>
            {pickers.length + legacyCount} {pickers.length + legacyCount === 1 ? 'pick' : 'picks'}
          </p>
          {pickers.length > 0 && (
            <ul>
              {pickers.map((picker, index) => (
                <li key={index}>
                  {picker.kind === 'player' ? (
                    <Link
                      to="/players/$playerId"
                      params={{ playerId: picker.id }}
                      hash="profile-crowd-picks-heading"
                    >
                      {picker.name}
                    </Link>
                  ) : (
                    <Link
                      to="/crowd-picks/spectators/$spectatorId"
                      params={{ spectatorId: picker.id }}
                    >
                      {picker.name}
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          )}
          {legacyCount > 0 && (
            <p className="muted">
              {legacyCount} earlier {legacyCount === 1 ? 'pick' : 'picks'}
            </p>
          )}
        </div>
      ))}
    </div>
  );
}

const outcomeLabel = {
  correct: 'Correct',
  missed: 'Missed',
  pending: 'Awaiting result',
  void: 'Voided',
} as const;

export function CrowdPickHistory({ picks }: { picks: PublicHistory['picks'] }) {
  return (
    <ul className="crowd-picks-history">
      {picks.map(({ planId, matchId, eventName, eventDate, player1, player2, choice, outcome }) => (
        <li key={`${planId}:${matchId}`}>
          <Link to="/crowd-picks/matches/$planId/$matchId" params={{ planId, matchId }}>
            {player1} vs {player2}
          </Link>
          <span>
            Picked {choice} · <strong data-outcome={outcome}>{outcomeLabel[outcome]}</strong>
          </span>
          <span className="muted">
            {eventName} · {formatDate(eventDate)}
          </span>
        </li>
      ))}
    </ul>
  );
}
