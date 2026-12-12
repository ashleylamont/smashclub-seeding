import { Input } from '../../components/ui/Input';
import { Select, SelectItem } from '../../components/ui/Select';
import { Button } from '../../components/ui/Button';
import { useState } from 'react';
import { trpc } from '../../lib/trpc';
type Overview = Awaited<ReturnType<typeof trpc.eventOps.overview.query>>;
export function OpsPrizes({
  data,
  pending,
  closed,
  act,
}: {
  data: Overview;
  pending: boolean;
  closed: boolean;
  act: (work: () => Promise<unknown>, message?: string) => Promise<void>;
}) {
  const planId = data.plan.id;
  const [prizeTitle, setPrizeTitle] = useState('');
  const [prizePlayer, setPrizePlayer] = useState('');
  const entrants = new Map<string, string>();
  for (const match of data.matches) {
    if (match.player1Id) entrants.set(match.player1Id, match.player1Name);
    if (match.player2Id) entrants.set(match.player2Id, match.player2Name);
  }
  return (
    <section className="card ops-prizes">
      <h3>Prizes</h3>
      <p className="muted">Publish confirmed awards. You choose the recipient.</p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void act(async () => {
            await trpc.eventOps.savePrize.mutate({
              requestId: crypto.randomUUID(),
              planId,
              title: prizeTitle,
              ...(prizePlayer ? { playerId: prizePlayer } : {}),
            });
            setPrizeTitle('');
          });
        }}
      >
        <label className="ui-field">
          Award
          <Input
            value={prizeTitle}
            onChange={(e) => setPrizeTitle(e.target.value)}
            placeholder="Upper champion / Best comeback"
            maxLength={100}
            required
          />
        </label>
        <label className="ui-field">
          Recipient
          <Select value={prizePlayer} onValueChange={setPrizePlayer}>
            <SelectItem value="">To be announced</SelectItem>
            {[...entrants].map(([id, name]) => (
              <SelectItem value={id} key={id}>
                {name}
              </SelectItem>
            ))}
          </Select>
        </label>
        <div className="ui-actions">
          <Button type="submit" disabled={pending || closed}>
            Save prize
          </Button>
        </div>
      </form>
      {data.prizes.map((prize) => (
        <p key={prize.id}>
          <strong>{prize.title}</strong> — {prize.playerName ?? 'To be announced'}
        </p>
      ))}
    </section>
  );
}
