import type { Highlight } from '../lib/capture/types';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ObsDirector } from '../lib/capture/obsDirector';
import { sampleObs } from '../lib/capture/obsFeed';
import { connectionHelp, ObsSocket } from '../lib/capture/obsSocket';
import { Button } from './ui/Button';
import { Field } from './ui/Field';
import { Notice } from './ui/Feedback';
import { Select, SelectItem } from './ui/Select';
import { Switch } from './ui/Switch';
import './ObsInput.css';

interface Props {
  // Omit when a local capture track owns the video and OBS only directs scenes.
  onStream?: (stream: MediaStream | null) => void;
  winId?: string;
  highlight?: Highlight;
  mark: (text: string) => void;
  phase?: string;
}
interface Setup {
  obs: ObsSocket;
  sources: string[];
  scenes: string[];
  game: string;
  source: string;
  reaction: string;
  split: string;
}
const choicesKey = 'nemesis.obs.sources';
function savedChoices() {
  try {
    return JSON.parse(localStorage.getItem(choicesKey) ?? '{}') ?? {};
  } catch {
    return {};
  }
}

function Choice({
  label,
  choices,
  selected,
  change,
}: {
  label: string;
  choices: string[];
  selected: string;
  change: (name: string) => void;
}) {
  return (
    <label className="ui-field">
      {label}
      <Select value={selected} onValueChange={change}>
        {choices.map((name) => (
          <SelectItem key={name} value={name}>
            {name}
          </SelectItem>
        ))}
      </Select>
    </label>
  );
}

export function ObsInput({ onStream, winId, phase, highlight, mark }: Props) {
  const controlsOnly = !onStream;
  const socket = useRef<ObsSocket | null>(null);
  const director = useRef<ObsDirector | null>(null);
  const stopFeed = useRef<(() => void) | null>(null);
  const notify = useRef(onStream);
  useEffect(() => {
    notify.current = onStream;
  }, [onStream]);

  const [setup, setSetup] = useState<Setup>();
  const [connecting, setConnecting] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [ready, setReady] = useState(false);
  const [shot, setShot] = useState<'off' | 'reaction' | 'split'>('off');
  const camera = shot !== 'off';
  const scene = setup && camera ? setup[shot] : '';
  const [highlights, setHighlights] = useState(false);
  const [requested, setRequested] = useState(0);
  const [replay, setReplay] = useState(false);
  const [error, setError] = useState('');

  function stop() {
    stopFeed.current?.();
    if (stopFeed.current) notify.current?.(null);
    stopFeed.current = null;
    const old = director.current;
    director.current = null;
    return old?.stop();
  }
  function close() {
    const old = socket.current;
    socket.current = null;
    const returning = stop();
    if (returning) void returning.finally(() => old?.close());
    else old?.close();
  }
  useEffect(() => () => close(), []);
  const moment = highlight?.kind === 'win' ? undefined : highlight?.id;
  useEffect(() => director.current?.observe(winId, phase, moment), [winId, phase, moment]);

  function disconnect(message = '') {
    close();
    setSetup(undefined);
    setConnecting(false);
    setCapturing(false);
    setShot('off');
    setReplay(false);
    setHighlights(false);
    setError(message);
  }

  async function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (socket.current) return;
    const field = event.currentTarget.querySelector('input')!;
    setError('');
    setConnecting(true);
    let obs: ObsSocket;
    try {
      obs = new ObsSocket(field.value, (message) => {
        if (socket.current === obs) disconnect(message);
      });
      socket.current = obs;
    } catch {
      disconnect(connectionHelp);
      return;
    } finally {
      field.value = '';
    }
    try {
      await obs.connected;
      const [inputs, sceneList] = await Promise.all([
        controlsOnly ? { inputs: [] } : obs.request('GetInputList'),
        obs.request('GetSceneList'),
      ]);
      if (socket.current !== obs) return;
      const sources = inputs.inputs.map((s) => s.inputName);
      const scenes = sceneList.scenes.map((s) => s.sceneName);
      if ((!controlsOnly && !sources.length) || !scenes.length) {
        disconnect('Add a game capture source and gameplay scene to OBS, then reconnect.');
        return;
      }
      const saved = savedChoices();
      const game = scenes.includes(saved.game) ? saved.game : sceneList.currentProgramSceneName;
      setSetup({
        obs,
        sources,
        scenes,
        game,
        source: sources.includes(saved.source) ? saved.source : '',
        reaction: scenes.includes(saved.reaction) && saved.reaction !== game ? saved.reaction : '',
        split: scenes.includes(saved.split) && saved.split !== game ? saved.split : '',
      });
      setConnecting(false);
    } catch (cause) {
      if (socket.current === obs)
        disconnect(cause instanceof Error ? cause.message : connectionHelp);
    }
  }

  function start() {
    const obs = socket.current;
    if (!obs || !setup || stopFeed.current || director.current) return;
    const { game, source, reaction, split } = setup;
    setError('');
    setReady(false);
    setRequested(0);
    setCapturing(true);
    const direct = () => {
      try {
        localStorage.setItem(
          choicesKey,
          JSON.stringify({
            game,
            source: controlsOnly ? savedChoices().source : source,
            reaction,
            split,
          }),
        );
      } catch {
        /* Private browsing may disable storage. */
      }
      const current = new ObsDirector(
        obs,
        {
          game,
          reaction: scene || undefined,
          replay,
          highlights,
          initialMoment: moment,
          requested: () => {
            if (director.current === current) {
              setRequested((n) => n + 1);
            }
          },
        },
        winId,
        (message) => {
          if (director.current === current) setError(message);
        },
      );
      director.current = current;
      setReady(true);
    };
    if (controlsOnly) {
      direct();
      return;
    }
    stopFeed.current = sampleObs(
      obs,
      source,
      (stream) => {
        direct();
        notify.current?.(stream);
      },
      (message) => {
        void stop();
        setCapturing(false);
        setError(message);
      },
    );
  }

  return (
    <div className="obs-input">
      {error && <Notice tone="warning">{error}</Notice>}
      {!setup ? (
        <ObsLogin connecting={connecting} connect={connect} cancel={() => disconnect()} />
      ) : (
        <>
          {capturing ? (
            <div role="status">
              {controlsOnly ? (
                <strong>OBS controls active · local video</strong>
              ) : (
                <>
                  <strong>{setup.source}</strong> · {ready ? '5 fps preview' : 'Waiting for video…'}
                </>
              )}
              {camera && <div>After each win, show {scene} for 4 seconds.</div>}
              {replay && (
                <div>
                  {highlights ? 'Wins and highlights' : 'Wins'} · {requested} replay requests
                  accepted
                </div>
              )}
            </div>
          ) : (
            <>
              {controlsOnly ? (
                <span className="ui-field-hint">
                  Video stays on your local input. OBS handles scenes and replays.
                </span>
              ) : (
                <>
                  <Choice
                    label="Game input"
                    choices={setup.sources}
                    selected={setup.source}
                    change={(source) => setSetup({ ...setup, source })}
                  />
                  <span className="ui-field-hint">
                    Choose the clean 16:9 feed. The local preview uses five frames per second
                    without audio.
                  </span>
                </>
              )}
              <label className="ui-actions">
                <Switch checked={replay} onCheckedChange={setReplay} /> Save wins with OBS Replay
                Buffer
              </label>
              {replay && (
                <label className="ui-actions">
                  <Switch checked={highlights} onCheckedChange={setHighlights} /> Include highlights
                </label>
              )}
              {setup.scenes.length > 1 && (
                <label className="ui-field">
                  After a win
                  <Select value={shot} onValueChange={(v) => setShot(v as typeof shot)}>
                    <SelectItem value="off">Stay on gameplay</SelectItem>
                    <SelectItem value="reaction">Player camera</SelectItem>
                    <SelectItem value="split">Game + camera · 50/50</SelectItem>
                  </Select>
                </label>
              )}
              {(camera || replay) && (
                <Choice
                  label="Gameplay scene"
                  choices={setup.scenes}
                  selected={setup.game}
                  change={(game) =>
                    setSetup({
                      ...setup,
                      game,
                      reaction: setup.reaction === game ? '' : setup.reaction,
                      split: setup.split === game ? '' : setup.split,
                    })
                  }
                />
              )}
              {camera && (
                <>
                  <Choice
                    label={shot === 'split' ? 'Split-screen scene' : 'Reaction scene'}
                    choices={setup.scenes.filter((s) => s !== setup.game)}
                    selected={scene}
                    change={(value) => setSetup({ ...setup, [shot]: value })}
                  />
                  <span className="ui-field-hint">
                    {shot === 'split'
                      ? 'Choose an OBS scene with gameplay on one half and the player camera on the other.'
                      : 'Choose the OBS scene with the player camera.'}{' '}
                    Once the game HUD clears, OBS shows it for 4 seconds. Switch scenes manually to
                    take over.
                  </span>
                </>
              )}
            </>
          )}
          {replay && <ReplayBuffer obs={setup.obs} />}
          {replay && capturing && ready && (
            <Button
              onClick={() => {
                mark('Manual OBS replay');
                void director.current?.replay();
              }}
            >
              Save OBS replay now
            </Button>
          )}
          {capturing && ready && scene && (
            <div className="ui-actions">
              <Button onClick={() => director.current?.showReaction()}>
                Show {shot === 'split' ? 'split screen' : 'players'} for 4s
              </Button>
              <Button onClick={() => director.current?.endReaction()}>End shot</Button>
            </div>
          )}
          <div className="ui-actions">
            {capturing ? (
              <Button
                onClick={() => {
                  void stop();
                  setCapturing(false);
                }}
              >
                {controlsOnly ? 'Stop OBS controls' : 'Stop capture'}
              </Button>
            ) : (
              <Button
                variant="primary"
                disabled={(controlsOnly ? !camera && !replay : !setup.source) || (camera && !scene)}
                onClick={start}
              >
                {controlsOnly ? 'Enable OBS controls' : 'Start OBS capture'}
              </Button>
            )}
            <Button onClick={() => disconnect()}>Disconnect OBS</Button>
          </div>
        </>
      )}
    </div>
  );
}

function ReplayBuffer({ obs }: { obs: ObsSocket }) {
  const [active, setActive] = useState<boolean>();
  const [starting, setStarting] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let closed = false;
    async function check() {
      try {
        const status = await obs.request('GetReplayBufferStatus');
        if (!closed) setActive(status.outputActive);
      } catch {
        if (!closed) setActive(undefined);
      }
    }
    void check();
    const timer = setInterval(() => void check(), 5000);
    return () => {
      closed = true;
      clearInterval(timer);
    };
  }, [obs]);
  async function start() {
    setStarting(true);
    setFailed(false);
    try {
      await obs.request('StartReplayBuffer');
      setActive((await obs.request('GetReplayBufferStatus')).outputActive);
    } catch {
      setFailed(true);
    } finally {
      setStarting(false);
    }
  }
  return (
    <>
      {active ? (
        <span className="ui-field-hint">
          OBS Replay Buffer running. OBS saves the program feed to its own folder. Stop the buffer
          in OBS.
        </span>
      ) : (
        <>
          <Button pending={starting} onClick={() => void start()}>
            Start OBS Replay Buffer
          </Button>
          <span className="ui-field-hint">
            {failed ? 'Couldn’t start the buffer. ' : ''}Enable Replay Buffer in OBS output settings
            first. It stays on after disconnecting.
          </span>
        </>
      )}
    </>
  );
}

function ObsLogin({
  connecting,
  connect,
  cancel,
}: {
  connecting: boolean;
  connect: (event: FormEvent<HTMLFormElement>) => void;
  cancel: () => void;
}) {
  return (
    <form className="obs-input" onSubmit={connect} autoComplete="off">
      <Field
        type="password"
        autoComplete="off"
        label="OBS WebSocket password"
        required
        disabled={connecting}
        hint="In OBS, open Tools → WebSocket Server Settings and enable port 4455. Nemesis keeps your password on this computer only while connecting."
      />
      <div className="ui-actions">
        <Button type="submit" variant="primary" pending={connecting}>
          {connecting ? 'Connecting…' : 'Connect to OBS'}
        </Button>
        {connecting && <Button onClick={cancel}>Cancel</Button>}
      </div>
    </form>
  );
}
