// OBS WebSocket v5, RPC v1. The browser source never opens this connection.
// Keep the endpoint fixed to loopback, even if a link supplies query parameters.
const endpoint = 'ws://127.0.0.1:4455';
export const connectionHelp =
  'Open OBS on this computer and enable WebSocket Server in Tools → WebSocket Server Settings on port 4455. If the browser blocks local connections, use browser capture.';

type Replies = {
  GetInputList: { inputs: { inputName: string }[] };
  GetSceneList: { scenes: { sceneName: string }[]; currentProgramSceneName: string };
  GetCurrentProgramScene: { currentProgramSceneName: string };
  GetSourceScreenshot: { imageData: string };
  GetReplayBufferStatus: { outputActive: boolean };
  StartReplayBuffer: void;
  SaveReplayBuffer: void;
  SetCurrentProgramScene: void;
};

async function digest(text: string) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return btoa(String.fromCharCode(...new Uint8Array(hash)));
}

// https://github.com/obsproject/obs-websocket/blob/master/docs/generated/protocol.md
async function proof(password: string, salt: string, challenge: string) {
  return digest((await digest(password + salt)) + challenge);
}

type Reply = { requestId: string; requestStatus: { result: boolean }; responseData?: unknown };
type Packet =
  | { op: 0; d: { authentication?: { salt: string; challenge: string } } }
  | { op: 2 }
  | { op: 5; d: { eventType: string; eventData: { sceneName: string } } }
  | { op: 7; d: Reply };

export class ObsSocket {
  private socket = new WebSocket(endpoint);
  private requests = new Map<string, (reply?: Reply) => void>();
  private serial = 0;
  private ended = false;
  readonly connected: Promise<void>;
  onSceneChange?: (name: string) => void;

  constructor(password: string, disconnected: (error: string) => void) {
    this.connected = new Promise((resolve, reject) => {
      let stage: 'hello' | 'challenge' | 'identify' | 'ready' = 'hello';
      const timeout = setTimeout(() => fail(connectionHelp), 6500);
      const fail = (message: string) => {
        clearTimeout(timeout);
        password = '';
        const notify = stage === 'ready' && !this.ended;
        if (!notify) reject(new Error(message));
        this.close();
        if (notify) disconnected(message);
      };
      this.socket.addEventListener('close', (event) => {
        fail(
          event.code === 4009
            ? 'Check the password in OBS WebSocket Server Settings and try again.'
            : stage === 'ready'
              ? 'OBS disconnected. Check the scene on air before reconnecting.'
              : connectionHelp,
        );
      });
      this.socket.addEventListener('message', async (event) => {
        if (this.ended) return;
        try {
          const message: Packet = JSON.parse(event.data);
          if (message.op === 0 && stage === 'hello') {
            const auth = message.d.authentication;
            if (!auth?.salt || !auth.challenge) {
              fail('Enable password authentication in OBS WebSocket Server Settings.');
              return;
            }
            stage = 'challenge';
            const response = proof(password, auth.salt, auth.challenge);
            password = '';
            const authentication = await response;
            if (this.ended) return;
            stage = 'identify';
            // Only subscribe to scene changes, so manual cuts take priority.
            this.socket.send(
              JSON.stringify({
                op: 1,
                d: { rpcVersion: 1, eventSubscriptions: 4, authentication },
              }),
            );
          } else if (message.op === 2 && stage === 'identify') {
            clearTimeout(timeout);
            stage = 'ready';
            resolve();
          } else if (message.op === 7 && stage === 'ready') {
            this.requests.get(message.d.requestId)?.(message.d);
          } else if (
            message.op === 5 &&
            stage === 'ready' &&
            message.d.eventType === 'CurrentProgramSceneChanged'
          ) {
            this.onSceneChange?.(message.d.eventData.sceneName);
          }
        } catch {
          fail('Could not read the OBS response. Check that OBS Studio 28 or newer is running.');
        }
      });
    });
  }

  request<K extends keyof Replies>(
    requestType: K,
    requestData: Record<string, string | number> = {},
  ) {
    return new Promise<Replies[K]>((resolve, reject) => {
      if (this.ended || this.socket.readyState !== WebSocket.OPEN) {
        reject(new Error('OBS disconnected.'));
        return;
      }
      const requestId = String(++this.serial);
      const timeout = setTimeout(() => this.requests.get(requestId)?.(), 3500);
      this.requests.set(requestId, (reply) => {
        clearTimeout(timeout);
        this.requests.delete(requestId);
        if (reply?.requestStatus.result) resolve(reply.responseData as Replies[K]);
        else reject(new Error(reply ? 'OBS rejected the request.' : 'OBS stopped responding.'));
      });
      this.socket.send(JSON.stringify({ op: 6, d: { requestId, requestType, requestData } }));
    });
  }

  close() {
    if (this.ended) return;
    this.ended = true;
    this.socket.close();
    for (const finish of this.requests.values()) finish();
  }
}
