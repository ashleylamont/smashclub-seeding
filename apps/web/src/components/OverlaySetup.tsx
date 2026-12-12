import { Dialog } from './ui/Dialog';
import { Button } from './ui/Button';
import { Select, SelectItem } from './ui/Select';
import { Switch } from './ui/Switch';
import { Disclosure } from './ui/Disclosure';
import { Notice } from './ui/Feedback';
import { Textarea } from './ui/Input';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { captureError, LocalCapture } from '../lib/localCapture';
import { progressContent } from '../lib/broadcastProgress';
import {
  cameraAspects,
  readCaptureLayout,
  readOverlaySidebar,
  defaultCaptureAspect,
  gameAspects,
  writeCaptureLayout,
  writeOverlaySidebar,
  type CaptureLayout,
} from '../lib/obsCaptureLayout';

/** Capture stays on this device: no upload, audio request, or automatic permission prompt. */
export function OverlaySetup({
  stations,
  focus,
  onFocus,
  presentationControls,
  sidebarControls,
  captureLayout,
  customGameGeometry,
  onCaptureLayout,
}: {
  stations: { id: string; name: string }[];
  focus: string;
  onFocus: (id: string) => void;
  presentationControls?: ReactNode;
  sidebarControls: ReactNode;
  captureLayout: CaptureLayout;
  customGameGeometry: boolean;
  onCaptureLayout: (layout: CaptureLayout) => void;
}) {
  const [open, setOpen] = useState(() => new URLSearchParams(location.search).get('setup') === '1');
  const [showButton, setShowButton] = useState(
    () => new URLSearchParams(location.search).get('controls') !== '0',
  );
  const editablePreview = new URLSearchParams(location.search).get('controls') === 'preview';
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [device, setDevice] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [label, setLabel] = useState('');
  const video = useRef<HTMLVideoElement>(null);
  const alive = useRef(true);
  const attempt = useRef(0);
  const [capture] = useState(() => new LocalCapture(setStream));
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      capture.dispose();
    };
  }, [capture]);
  useEffect(() => {
    if (video.current) video.current.srcObject = stream;
  }, [stream]);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (
        event.ctrlKey ||
        event.altKey ||
        event.metaKey ||
        (event.target instanceof HTMLElement &&
          event.target.closest('input,select,textarea,button,[contenteditable="true"]'))
      )
        return;
      if (event.key.toLowerCase() === 's') {
        setOpen((value) => !value);
        event.preventDefault();
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);
  const refreshDevices = async () => {
    if (!navigator.mediaDevices?.enumerateDevices) {
      setError('Device selection needs a supported browser on HTTPS or localhost.');
      return;
    }
    try {
      const found = await navigator.mediaDevices.enumerateDevices();
      if (alive.current) setDevices(found.filter((item) => item.kind === 'videoinput'));
    } catch (cause) {
      if (alive.current) setError(captureError(cause));
    }
  };
  const start = async (kind: 'screen' | 'camera') => {
    const version = ++attempt.current;
    setError('');
    setPending(true);
    try {
      if (
        !navigator.mediaDevices ||
        (kind === 'screen' && !navigator.mediaDevices.getDisplayMedia) ||
        (kind === 'camera' && !navigator.mediaDevices.getUserMedia)
      )
        throw new Error(
          'This browser cannot open that source. Use a supported desktop browser on HTTPS or localhost, or add this page as an OBS browser source.',
        );
      const started = await capture.start(() =>
        kind === 'screen'
          ? navigator.mediaDevices.getDisplayMedia({ video: true, audio: false })
          : navigator.mediaDevices.getUserMedia({
              video: device ? { deviceId: { exact: device } } : true,
              audio: false,
            }),
      );
      if (alive.current && version === attempt.current && started) {
        setLabel(kind === 'screen' ? 'Shared window / screen' : 'Camera / capture card');
        if (kind === 'camera') void refreshDevices();
      }
    } catch (cause) {
      if (alive.current && version === attempt.current) setError(captureError(cause));
    } finally {
      if (alive.current && version === attempt.current) setPending(false);
    }
  };
  const stop = () => {
    ++attempt.current;
    capture.stop();
    setPending(false);
    setLabel('');
  };
  const fullscreen = async () => {
    try {
      if (!document.documentElement.requestFullscreen)
        throw new Error('Fullscreen is unavailable here. Open this overlay in a desktop browser.');
      await document.documentElement.requestFullscreen();
      setOpen(false);
    } catch (cause) {
      setError(captureError(cause));
    }
  };
  return (
    <>
      <div
        className={`event-capture${stream ? ' has-local-video' : ''}`}
        role="region"
        aria-label={stream ? 'Local game capture video' : 'Transparent game capture area'}
      >
        {stream && (
          <video
            ref={video}
            muted
            autoPlay
            playsInline
            aria-label="Selected local video source"
            onError={() => {
              stop();
              setError('The selected video could not be displayed. Choose another source.');
            }}
          />
        )}
        <span className="capture-corner capture-corner-tl" />
        <span className="capture-corner capture-corner-br" />
      </div>
      {showButton && (
        <Button
          type="submit"
          variant={editablePreview ? 'default' : 'plain'}
          className="overlay-setup-toggle"
          hidden={open}
          onClick={() => setOpen(true)}
          title="Display setup (S)"
          data-preview={editablePreview || undefined}
        >
          Display setup
        </Button>
      )}
      {open && (
        <Dialog title="Display setup" className="overlay-setup" open onOpenChange={setOpen}>
          <div className="overlay-setup-heading">
            <Button type="submit" onClick={() => setOpen(false)}>
              Hide controls
            </Button>
          </div>
          <label>
            Current match station
            <Select value={focus} onValueChange={onFocus}>
              <SelectItem value="">Automatic · Stage first</SelectItem>
              {stations.map((station) => (
                <SelectItem key={station.id} value={station.id}>
                  {station.name}
                </SelectItem>
              ))}
            </Select>
          </label>
          <Disclosure title="Use with OBS" defaultOpen>
            <CaptureLayoutControls
              layout={captureLayout}
              customGameGeometry={customGameGeometry}
              onChange={onCaptureLayout}
            />
            {sidebarControls}
            <ObsSourceCopy />
            <ol>
              <li>
                Paste the URL into a Browser Source sized to your OBS canvas, usually 1920 × 1080.
              </li>
              <li>
                Place the browser source <strong>above</strong> your gameplay and any camera source
                in OBS.
              </li>
              <li>Fit each video to its transparent opening.</li>
            </ol>
          </Disclosure>
          {presentationControls}
          <Disclosure title="Show video directly in this browser">
            <p>
              For a standalone event screen, choose a window or a capture card that appears as a
              camera. This preview stays on this device and has no audio. Browser and device support
              varies; OBS handles capture separately.
            </p>
            <div className="overlay-setup-actions">
              <Button type="submit" disabled={pending} onClick={() => void start('screen')}>
                Choose window / screen
              </Button>
              <Button type="submit" disabled={pending} onClick={() => void refreshDevices()}>
                Find cameras / capture cards
              </Button>
            </div>
            <label>
              Video input
              <Select value={device} onValueChange={setDevice}>
                <SelectItem value="">Default camera / capture card</SelectItem>
                {devices.map((item, index) => (
                  <SelectItem key={item.deviceId || index} value={item.deviceId}>
                    {item.label || `Video input ${index + 1}`}
                  </SelectItem>
                ))}
              </Select>
            </label>
            <div className="overlay-setup-actions">
              <Button type="submit" disabled={pending} onClick={() => void start('camera')}>
                Open selected video input
              </Button>
              <Button type="submit" disabled={!stream && !pending} onClick={stop}>
                {pending ? 'Cancel capture request' : 'Stop and close capture'}
              </Button>
            </div>
            <p role="status">
              {pending
                ? 'Choose a source in your browser’s permission prompt…'
                : stream
                  ? `${label} is showing. Stop capture here or with your browser’s sharing control.`
                  : 'No local capture is running.'}
            </p>
          </Disclosure>
          <div className="overlay-setup-actions">
            <Button type="submit" onClick={() => void fullscreen()}>
              Fullscreen display
            </Button>
            <Button
              type="submit"
              onClick={() => {
                setShowButton(false);
                setOpen(false);
              }}
            >
              Hide setup button
            </Button>
          </div>
          <p className="overlay-setup-hint">
            Press S to reopen setup. Add <code>controls=0</code> to the URL to hide its button on
            load.
          </p>
          {error && (
            <p role="alert" className="overlay-setup-error">
              {error}
            </p>
          )}
        </Dialog>
      )}
    </>
  );
}

function CaptureLayoutControls({
  layout,
  customGameGeometry,
  onChange,
}: {
  layout: CaptureLayout;
  customGameGeometry: boolean;
  onChange: (layout: CaptureLayout) => void;
}) {
  const heading = useId();
  return (
    <section className="obs-capture-settings" aria-labelledby={heading}>
      <h3 id={heading}>Capture layout</h3>
      <label>
        Gameplay aspect ratio
        <Select
          value={layout.gameAspect ?? (customGameGeometry ? '' : defaultCaptureAspect)}
          onValueChange={(value) =>
            onChange({
              ...layout,
              gameAspect: value ? (value as NonNullable<CaptureLayout['gameAspect']>) : null,
            })
          }
        >
          {customGameGeometry && <SelectItem value="">Existing custom dimensions</SelectItem>}
          {Object.keys(gameAspects).map((aspect) => (
            <SelectItem key={aspect} value={aspect}>
              {aspect}
            </SelectItem>
          ))}
        </Select>
      </label>
      <label className="ui-actions overlay-source-switch">
        <Switch
          checked={layout.camera}
          onCheckedChange={(camera) => onChange({ ...layout, camera })}
        />
        Camera opening
      </label>
      {layout.camera && customGameGeometry && !layout.gameAspect && (
        <p className="muted">
          Camera layouts use 16:9 gameplay until you choose a gameplay aspect ratio.
        </p>
      )}
      {layout.camera && (
        <label>
          Camera aspect ratio
          <Select
            value={layout.cameraAspect}
            onValueChange={(value) =>
              onChange({ ...layout, cameraAspect: value as CaptureLayout['cameraAspect'] })
            }
          >
            {Object.keys(cameraAspects).map((aspect) => (
              <SelectItem key={aspect} value={aspect}>
                {aspect}
              </SelectItem>
            ))}
          </Select>
        </label>
      )}
      {layout.camera && (
        <label>
          Camera size
          <Select
            value={layout.cameraSize}
            onValueChange={(cameraSize) =>
              onChange({ ...layout, cameraSize: cameraSize === 'large' ? 'large' : 'standard' })
            }
          >
            <SelectItem value="standard">Standard</SelectItem>
            <SelectItem value="large">Large on landscape sources</SelectItem>
          </Select>
        </label>
      )}
    </section>
  );
}

function ObsSourceCopy() {
  const [feedback, setFeedback] = useState<{
    url: string;
    state: 'copying' | 'copied' | 'failed';
  }>();
  const pending = useRef(false);
  const current = new URLSearchParams(location.search);
  const source = new URL(location.origin);
  source.pathname = location.pathname;
  for (const key of [
    'station',
    'presentation',
    'smashmas',
    'cycleSeconds',
    'twitch',
    'recent',
    'pool',
    'captureWidth',
    'captureHeight',
  ]) {
    const value = current.get(key);
    if (value !== null) source.searchParams.set(key, value);
  }
  writeOverlaySidebar(source.searchParams, readOverlaySidebar(current.toString()));
  const content = progressContent(current.toString());
  if (content !== 'all') source.searchParams.set('progressContent', content);
  if (current.get('twitchMode') === 'event') source.searchParams.set('twitchMode', 'event');
  writeCaptureLayout(source.searchParams, readCaptureLayout(current.toString()));
  source.searchParams.set('controls', '0');
  const url = source.href;
  const copying = feedback?.state === 'copying';
  const state = feedback?.url === url ? feedback.state : undefined;

  async function copy() {
    if (pending.current) return;
    pending.current = true;
    setFeedback({ url, state: 'copying' });
    try {
      await navigator.clipboard.writeText(url);
      setFeedback({ url, state: 'copied' });
    } catch {
      setFeedback({ url, state: 'failed' });
    } finally {
      pending.current = false;
    }
  }

  return (
    <div className="ui-field">
      <div className="ui-actions">
        <Button aria-disabled={copying || undefined} onClick={() => void copy()}>
          Copy OBS source URL
        </Button>
        <span role="status">
          {copying ? 'Copying…' : state === 'copied' ? 'OBS source URL copied.' : ''}
        </span>
      </div>
      {state === 'failed' && (
        <div className="ui-field">
          <Notice tone="warning">Clipboard unavailable. Select and copy the OBS source URL.</Notice>
          <Textarea aria-label="OBS source URL" readOnly rows={6} value={url} spellCheck={false} />
        </div>
      )}
    </div>
  );
}
