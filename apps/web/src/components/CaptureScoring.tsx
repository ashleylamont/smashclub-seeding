import { gamePoint } from '../lib/capture/gamePoint';
import { useEffectEvent, useEffect, useRef, useState } from 'react';
import type { broadcastPlayers } from '../lib/broadcastPlayers';
import type { useAnalysis, Observation } from '../lib/capture/analysis';
import { trpc } from '../lib/trpc';
import type { Command, Overview } from '../pages/admin/dispatchTypes';
import { MatchScoring } from '../pages/admin/OpsMatchScoring';
import { Button } from './ui/Button';
import { Notice } from './ui/Feedback';
import { Select, SelectItem } from './ui/Select';
import { Switch } from './ui/Switch';

type Display = NonNullable<ReturnType<typeof broadcastPlayers>>;
type Match = Overview['matches'][number];

export function CaptureScoring({
  match,
  display,
  analysis,
  live,
  disabled,
  refresh,
}: {
  match: Match;
  display: Display;
  analysis: ReturnType<typeof useAnalysis>;
  live: boolean;
  disabled: boolean;
  refresh: () => Promise<unknown>;
}) {
  const [message, setMessage] = useState('');
  const [skipped, setSkipped] = useState<{
    message: string;
    point?: ReturnType<typeof gamePoint>;
    name?: string;
  }>();
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [automatic, setAutomatic] = useState(false);
  const [baseline, setBaseline] = useState<boolean>();
  const [confirmed, setConfirmed] = useState<{ round: number; side: number }>();
  const attempted = useRef<number>(undefined);
  const basis = useRef<{ round: number; revision: number; source?: string }>(undefined);
  const handled = useRef<string>(undefined);
  const retry = useRef<{ command: Command; requestId: string }>(undefined);
  const { frame, observers, calibrated, ready, roundId } = analysis;
  if (!frame && (automatic || confirmed || baseline != null)) {
    setAutomatic(false);
    setBaseline(undefined);
    setConfirmed(undefined);
  }
  const blocked = busy || disabled;
  const checked = confirmed?.round === roundId && confirmed?.side === display.revision;
  async function act(work: () => Promise<unknown>, message?: string) {
    setBusy(true);
    setFailure('');
    setMessage('');
    try {
      await work();
      if (editing) setSkipped(undefined);
      setMessage(message ?? '');
    } catch (error) {
      setFailure(error instanceof Error ? error.message : 'Check the score before trying again.');
    } finally {
      await refresh();
      setBusy(false);
    }
  }
  function send(command: Command, success: string) {
    if (JSON.stringify(command) !== JSON.stringify(retry.current?.command))
      retry.current = { command, requestId: crypto.randomUUID() };
    const request = retry.current!;
    void act(async () => {
      await trpc.eventOps.live.command.mutate({ ...request, planId: match.eventPlanId });
      if (command.kind === 'progress') setSkipped(undefined);
      retry.current = undefined;
    }, success);
  }
  function swap() {
    if (!match.player1Id || !match.player2Id || !match.stationId) return;
    if (frame) attempted.current = roundId;
    setConfirmed(undefined);
    send(
      {
        kind: 'broadcastSides',
        stationId: match.stationId,
        matchId: match.id,
        player1Id: match.player1Id,
        player2Id: match.player2Id,
        expectedMatchRevision: match.revision,
        expectedRevision: display.revision,
        swapped: !display.swapped,
      },
      'Sides swapped. Check left and right.',
    );
  }
  function confirm() {
    if (!frame || roundId == null) return;
    attempted.current = roundId;
    setConfirmed({ round: roundId, side: display.revision });
    if (ready && analysis.calibrate()) setBaseline(display.swapped);
    setMessage(`Player order confirmed for game ${frame.game}.`);
  }
  // Lock one decision per game. Never reverse an operator correction on a later sample.
  const onReading = useEffectEvent(
    ({ frame, winId, tagOrder, calibrated, roundId }: Observation) => {
      if (!frame || roundId == null) {
        basis.current = undefined;
        attempted.current = undefined;
        return;
      }
      if (!live) setAutomatic(false);
      if (
        frame.phase === 'playing' &&
        (basis.current?.round !== roundId || basis.current?.source !== analysis.sourceId)
      ) {
        basis.current = {
          round: roundId,
          revision: match.progressRevision,
          source: analysis.sourceId,
        };
        attempted.current = undefined;
        setMessage('');
      }
      if (
        frame.phase === 'playing' &&
        live &&
        !blocked &&
        !editing &&
        baseline != null &&
        calibrated &&
        tagOrder &&
        attempted.current !== roundId
      ) {
        attempted.current = roundId;
        const swapped = baseline !== (tagOrder === 'swapped');
        if (swapped !== display.swapped) swap();
        setConfirmed({
          round: roundId,
          side: display.revision + Number(swapped !== display.swapped),
        });
      }
      if (frame.phase !== 'finished' || frame.winner == null || !winId || handled.current === winId)
        return;
      handled.current = winId;
      if (!automatic || !live) return;
      const command = gamePoint(match, display, frame.winner);
      const unchanged =
        basis.current?.round === roundId &&
        basis.current.source === analysis.sourceId &&
        basis.current.revision === match.progressRevision;
      const reason = editing
        ? 'The score editor was open.'
        : blocked
          ? 'A desk update was in progress.'
          : !checked
            ? confirmed?.round === roundId
              ? 'The player order changed.'
              : calibrated
                ? 'Both player tags could not be verified.'
                : 'Player sides were not confirmed.'
            : basis.current?.round !== roundId
              ? 'The game start was missed.'
              : basis.current.revision !== match.progressRevision
                ? 'The live score changed during play.'
                : undefined;
      if (!command || reason) {
        const side = frame.winner === 0 ? 'Left' : 'Right';
        setAutomatic(false);
        // Freeze both revisions at detection. A second desk or a side swap
        // must never silently retarget a late confirmation.
        setSkipped({
          message: `Game ${frame.game} · ${side} side won. ${reason ?? 'The score limit was reached.'} No point added. Counting paused.`,
          point: unchanged && !editing && !blocked && !checked ? command : undefined,
          name: (frame.winner === 0 ? display.left : display.right).name ?? undefined,
        });
        return;
      }
      send(command, 'Live score updated. Finish the match when the set is over.');
    },
  );
  useEffect(() => {
    const read = (reading: Observation) => onReading(reading);
    observers.add(read);
    return () => {
      observers.delete(read);
    };
  }, [observers]);
  const phase = frame?.phase;
  const playing = phase === 'playing';
  const point = skipped?.point;
  const current =
    point &&
    point.expectedProgressRevision === match.progressRevision &&
    point.capture.sideRevision === display.revision;
  return (
    <>
      {skipped && (
        <Notice tone="warning">
          {skipped.message}
          {point && !current && ' The score or sides changed. Check the live score.'}
          {!editing && (
            <div className="ui-actions">
              {current && skipped.name && (
                <Button
                  variant="primary"
                  disabled={blocked}
                  onClick={() => send(point, 'Live score updated. Counting is still paused.')}
                >
                  Confirm win for {skipped.name}
                </Button>
              )}
              <Button size="small" disabled={busy} onClick={() => setSkipped(undefined)}>
                Score is correct
              </Button>
            </div>
          )}
        </Notice>
      )}
      {failure ? (
        <Notice tone="danger">{failure}</Notice>
      ) : (
        message && !skipped && !editing && <Notice tone="success">{message}</Notice>
      )}
      {(phase === 'waiting' || playing) && (
        <ManualStart
          key={phase}
          playing={playing}
          suggested={frame?.stocks ?? analysis.suggested}
          display={display}
          disabled={blocked || editing}
          swap={swap}
          start={(stocks) => {
            if (playing) return analysis.correctStocks(stocks);
            if (!analysis.startGame(stocks)) return false;
            setConfirmed(undefined);
            setBaseline(undefined);
            setFailure('');
            return true;
          }}
        />
      )}
      <MatchScoring
        match={match}
        capture={display}
        disabled={blocked}
        act={act}
        onEditingChange={setEditing}
      >
        {null}
      </MatchScoring>
      <div className="ui-actions">
        {phase !== 'waiting' && (
          <Button disabled={blocked || editing} onClick={swap}>
            Swap sides
          </Button>
        )}
        {playing && live && (
          <Button
            variant={checked ? 'default' : 'primary'}
            disabled={blocked || editing || (checked && (!ready || calibrated))}
            onClick={confirm}
          >
            {checked
              ? ready && !calibrated
                ? 'Remember tags'
                : 'Sides confirmed'
              : ready
                ? 'Confirm sides & remember tags'
                : 'Confirm sides'}
          </Button>
        )}
      </div>
      {live && (
        <>
          <label className="capture-check">
            <Switch
              checked={automatic}
              disabled={blocked || editing || (Boolean(skipped) && !automatic)}
              onCheckedChange={setAutomatic}
            />
            Count game wins
          </label>
          <p className="muted">
            {playing && !checked
              ? 'Check both names against the feed. Points pause until sides are confirmed.'
              : calibrated
                ? 'Matching both tags can switch sides next game.'
                : 'Confirm sides each game, or remember two distinct player tags.'}{' '}
            A TO finishes the set.
          </p>
        </>
      )}
    </>
  );
}

function ManualStart({
  playing,
  suggested,
  display,
  disabled,
  swap,
  start,
}: {
  display: Display;
  disabled: boolean;
  swap: () => void;
  playing: boolean;
  suggested?: [number, number];
  start: (stocks: [number, number]) => boolean;
}) {
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const [selection, setCounts] = useState<[number, number]>();
  const counts = selection ?? suggested ?? [0, 0];
  const show = () => {
    setFailed(false);
    setCounts(suggested);
    setOpen(true);
  };
  const submit = () => {
    if (start(counts)) setOpen(false);
    else setFailed(true);
  };
  if (!open && playing)
    return (
      <Button disabled={disabled} onClick={show}>
        Correct stocks
      </Button>
    );
  if (!open)
    return (
      <div className="ui-actions">
        <Button variant="primary" disabled={disabled} onClick={show}>
          Start game manually
        </Button>
        <Button disabled={disabled} onClick={swap}>
          Swap sides
        </Button>
      </div>
    );
  return (
    <>
      <p>
        {playing
          ? 'Set remaining stocks in screen order. This won’t change the game score.'
          : 'Check the stocks against the game. Game tags can differ.'}
      </p>
      <div className="capture-start">
        {([0, 1] as const).map((side) => (
          <label key={side} className="ui-field">
            {side === 0 ? 'Left' : 'Right'} · {side === 0 ? display.left.name : display.right.name}
            <Select
              disabled={disabled}
              value={String(counts[side])}
              onValueChange={(value) => {
                const next: [number, number] = [...counts];
                next[side] = Number(value);
                setCounts(next);
              }}
            >
              {!counts[side] && <SelectItem value="0">Choose stocks</SelectItem>}
              {[3, 2, 1].map((n) => (
                <SelectItem key={n} value={String(n)}>
                  {n === 1 ? '1 stock' : `${n} stocks`}
                </SelectItem>
              ))}
            </Select>
          </label>
        ))}
      </div>
      {failed && (
        <Notice tone="warning">
          Can’t read both stock icons. Check the clean game feed and try again with both icons
          visible.
        </Notice>
      )}
      <div className="ui-actions">
        <Button variant="primary" disabled={disabled || counts.includes(0)} onClick={submit}>
          {playing ? 'Save stocks' : 'Start tracking'}
        </Button>
        {!playing && (
          <Button disabled={disabled} onClick={swap}>
            Swap sides
          </Button>
        )}
        <Button onClick={() => setOpen(false)}>Cancel</Button>
      </div>
    </>
  );
}
