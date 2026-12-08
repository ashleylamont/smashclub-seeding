import { useId, useRef } from 'react';
import { Link } from '@tanstack/react-router';
import { Switch } from '../../components/ui/Switch';
import { trpc } from '../../lib/trpc';
import '../../components/CrowdPicks.css';

export function AutomaticCrowdPicks({
  planId,
  enabled,
  disabled,
  act,
}: {
  planId: string;
  enabled: boolean;
  disabled: boolean;
  act: (work: () => Promise<unknown>, message: string) => Promise<void>;
}) {
  const id = useId();
  const attempt = useRef<{ enabled: boolean; requestId: string } | null>(null);
  return (
    <section className="card crowd-picks" aria-labelledby={`${id}-heading`}>
      <h3 id={`${id}-heading`}>Crowd Picks</h3>
      <p id={`${id}-help`}>
        Open picks for one ready set at a time. Picks close when play starts, then the next eligible
        set opens.
      </p>
      <div className="ui-actions">
        <Switch
          id={id}
          checked={enabled}
          disabled={disabled}
          aria-describedby={`${id}-help`}
          onCheckedChange={(enabled) => {
            if (attempt.current?.enabled !== enabled)
              attempt.current = { enabled, requestId: crypto.randomUUID() };
            const intent = attempt.current;
            void act(
              async () => {
                await trpc.eventOps.crowdPicks.configure.mutate({ planId, ...intent });
                attempt.current = null;
              },
              enabled ? 'Automatic Crowd Picks on' : 'Automatic Crowd Picks off',
            );
          }}
        />
        <label htmlFor={id}>Open Crowd Picks automatically</label>
      </div>
      <Link to="/play/$planId" params={{ planId }} hash="crowd-picks">
        View Crowd Picks
      </Link>
    </section>
  );
}
