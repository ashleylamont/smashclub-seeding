import type { ObsSocket } from './obsSocket';

interface Options {
  game: string;
  reaction?: string;
  replay: boolean;
  highlights?: boolean;
  initialMoment?: string;
  requested?: () => void;
}

// Lifecycle is scoped to one explicitly started source. Scene changes from
// outside the desk cancel the pending shot, including its automatic return.
export class ObsDirector {
  private lastHighlight?: string;
  private lastReplay = -Infinity;
  private lastWin?: string;
  private pendingUntil = 0;
  private cue?: ReturnType<typeof setTimeout>;
  private timer?: ReturnType<typeof setTimeout>;
  private shot?: string;
  private revision = 0;
  private sceneRevision = 0;
  private closed = false;
  private cutting?: Promise<void>;
  private returning?: Promise<void>;
  private readonly failed: (message: string) => void;
  private readonly options: Options;
  private readonly obs: Pick<ObsSocket, 'request' | 'onSceneChange'>;
  private readonly sceneChanged = (scene: string) => {
    if (scene === this.shot) return;
    this.pendingUntil = 0;
    this.revision++;
    this.sceneRevision++;
    this.shot = undefined;
    clearTimeout(this.timer);
  };

  constructor(
    obs: Pick<ObsSocket, 'request' | 'onSceneChange'>,
    options: Options,
    winId: string | undefined,
    failed: (message: string) => void,
  ) {
    this.obs = obs;
    this.options = options;
    this.lastHighlight = options.initialMoment;
    this.lastWin = winId;
    this.failed = failed;
    obs.onSceneChange = this.sceneChanged;
  }

  showReaction() {
    if (this.closed || !this.options.reaction || this.shot) return;
    this.pendingUntil = 0;
    this.revision++;
    this.cutting = this.cut(this.options.reaction, true);
  }

  endReaction() {
    this.pendingUntil = 0;
    this.revision++;
    if (this.shot) this.returning = this.restore();
  }

  observe(winId?: string, phase?: string, highlightId?: string) {
    const fresh = highlightId && highlightId !== this.lastHighlight;
    this.lastHighlight = highlightId;
    if (this.closed) return;
    if (phase === 'intermission') {
      this.lastWin = winId;
      this.endReaction();
      return;
    }
    // Finishing the set on another desk releases the pairing before the
    // victory screen clears. Let an already detected reaction finish.
    if (phase === 'between') return;
    if (phase === 'intro' || phase === 'playing' || !winId || winId !== this.lastWin) {
      // Invalidate a scene check still in flight when a new game starts.
      this.revision++;
      this.pendingUntil = 0;
      if (this.shot) this.returning = this.restore();
    }
    // Coalesce nearby hits and stock changes. Never suppress a win.
    if (
      this.options.replay &&
      this.options.highlights &&
      fresh &&
      phase === 'playing' &&
      performance.now() - this.lastReplay >= 10000
    )
      void this.replay();
    if (winId && winId !== this.lastWin && phase === 'finished') {
      this.lastWin = winId;
      if (this.options.replay) void this.replay();
      if (this.options.reaction) {
        clearTimeout(this.cue);
        this.pendingUntil = performance.now() + 11000;
        // Give the game-winner graphic a beat even if the results HUD stays up.
        this.cue = setTimeout(() => this.react(), 3200);
      }
    }
    if (phase === 'waiting') this.react();
  }

  private react() {
    if (
      !this.closed &&
      this.pendingUntil > performance.now() &&
      this.options.reaction &&
      !this.shot
    ) {
      this.pendingUntil = 0;
      this.cutting = this.cut(this.options.reaction);
    }
  }

  async replay() {
    if (this.closed || !this.options.replay) return;
    this.lastReplay = performance.now();
    const rev = this.revision;
    try {
      const status = await this.obs.request('GetReplayBufferStatus');
      if (!status.outputActive) {
        this.failed('Start the Replay Buffer in OBS to save the next win.');
        return;
      }
      if (await this.ownsGame(rev)) {
        await this.obs.request('SaveReplayBuffer');
        if (!this.closed) this.options.requested?.();
      } else if (!this.closed && this.revision === rev)
        this.failed('Replay skipped. The gameplay scene is not on air.');
    } catch {
      this.failed('Could not save the OBS replay. Check the Replay Buffer in OBS.');
    }
  }

  private async ownsGame(rev: number) {
    const current = await this.obs.request('GetCurrentProgramScene');
    return (
      !this.closed && rev === this.revision && current.currentProgramSceneName === this.options.game
    );
  }

  private async cut(reaction: string, manual = false) {
    const rev = this.revision;
    try {
      if (!(await this.ownsGame(rev))) {
        if (manual && !this.closed && rev === this.revision)
          this.failed('Switch OBS to the selected gameplay scene first.');
        return;
      }
      this.shot = reaction;
      await this.obs.request('SetCurrentProgramScene', { sceneName: reaction });
      if (this.shot && !this.closed)
        this.timer = setTimeout(() => {
          this.returning = this.restore();
        }, 4000);
    } catch {
      this.shot = undefined;
      this.failed('Could not switch to the reaction scene. Check the scene on air.');
    }
  }

  private async restore() {
    const shot = this.shot;
    if (!shot) return;
    clearTimeout(this.timer);
    this.shot = undefined;
    // A new game must not cancel the return to gameplay. Only a scene
    // change by the operator can supersede a return that's already begun.
    const rev = this.sceneRevision;
    try {
      const current = await this.obs.request('GetCurrentProgramScene');
      if (current.currentProgramSceneName === shot && rev === this.sceneRevision)
        await this.obs.request('SetCurrentProgramScene', { sceneName: this.options.game });
    } catch {
      this.failed('Check OBS and return to gameplay manually.');
    }
  }

  async stop() {
    this.closed = true;
    clearTimeout(this.cue);
    clearTimeout(this.timer);
    await this.cutting;
    if (this.returning) await this.returning;
    if (this.shot) await this.restore();
    if (this.obs.onSceneChange === this.sceneChanged) this.obs.onSceneChange = undefined;
  }
}
