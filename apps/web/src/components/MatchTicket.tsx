import type { ReactNode } from 'react';
import './MatchTicket.css';

/** Keep the call and the opponent together as play advances. */
export function MatchTicket({
  live,
  status,
  caption,
  player,
  opponent,
  action,
  stub,
}: {
  live: boolean;
  status: ReactNode;
  caption?: string;
  player?: string | null;
  opponent?: string | null;
  action?: ReactNode;
  stub?: ReactNode;
}) {
  return (
    <div className="match-ticket" data-live={live || undefined}>
      <div className="ticket-call">
        <div className="ticket-meta">
          <strong>{status}</strong>
          {caption && <small>{caption}</small>}
        </div>
        {player && (
          <h3>
            {player}{' '}
            {opponent ? (
              <>
                <span>vs</span> {opponent}
              </>
            ) : (
              '· Awaiting opponent'
            )}
          </h3>
        )}
        {action}
      </div>
      {stub}
    </div>
  );
}
