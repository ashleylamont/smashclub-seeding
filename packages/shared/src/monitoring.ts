import type { ErrorEvent, Log, StreamedSpanJSON } from '@sentry/core';

// Treat paths, messages and SDK enrichment as untrusted. In particular a tRPC URL
// can contain its entire input and an invitation may be in a fragment.
export function monitoringRoute(path: string) {
  const first = path.split(/[/?#]/)[1];
  if (!first) return '/';
  if (first === 'api') return /^\/api\/trpc(?:[/?#]|$)/.test(path) ? '/api/trpc' : '/api';
  return /^(play|players|tournaments|events|recaps|head-to-head|crowd-picks|changelog|overlay|operate|capture|admin|healthz|login|me|privacy|live|guest|event-operations)$/.test(
    first,
  )
    ? `/${first}`
    : '/other';
}

// An inline or extension frame may use the current page (including a player
// or invitation ID) as its filename. Only retain bundle and source paths.
function scriptPath(value: string) {
  const path = value.split(/[?#]/, 1)[0]!;
  if (/^https?:\/\/[^/@]+\/assets\/[\w.-]+\.js$/.test(path)) return path;
  if (/^(?:file:\/\/)?\/(?:app|repo)\/[\w@./+-]+\.[cm]?[jt]sx?$/.test(path)) return path;
  if (/^node:[\w/.-]+$/.test(path)) return path;
  return '<unknown>';
}

const safeErrorTypes = new Set([
  'Error',
  'TypeError',
  'SyntaxError',
  'RangeError',
  'ReferenceError',
  'TRPCError',
  'URIError',
  'AbortError',
  'ChunkLoadError',
  'InvalidSignInCallback',
]);

type DiagnosticSource =
  | {
      runtime: 'web';
      build?: string | null;
      browserState: () => { width: number; online: boolean; hidden: boolean };
    }
  | {
      runtime: 'server';
      build?: string;
      procedures: ReadonlySet<string>;
    };

// Read transient conditions at the time of the exception. Never forward the
// whole SDK scope, even when another integration adds its own tags.
function diagnosticTags(source: DiagnosticSource, tags: ErrorEvent['tags']) {
  const result: Record<string, string> = {
    runtime: source.runtime,
    surface: monitoringRoute(String(tags?.surface ?? '/')),
  };
  if (source.build && /^[0-9a-f]{40}$/.test(source.build)) result.build = source.build;
  if (source.runtime === 'web') {
    const { width, online, hidden } = source.browserState();
    result.viewport = width < 600 ? 'small' : width < 1024 ? 'medium' : 'large';
    result.connection = online ? 'online' : 'offline';
    result.tab = hidden ? 'hidden' : 'visible';
  } else {
    const { procedure, method, status } = tags ?? {};
    if (typeof procedure === 'string' && source.procedures.has(procedure))
      result.procedure = procedure;
    if (typeof method === 'string' && /^(GET|POST|PUT|DELETE|PATCH|HEAD|OPTIONS)$/.test(method))
      result.method = method;
    if (typeof status === 'number' && Number.isInteger(status) && status >= 500 && status < 600)
      result.status = String(status);
  }
  return result;
}

export function monitoringOptions(environment: string, version: string, source: DiagnosticSource) {
  const release = `nemesis@${version}`;
  return {
    environment,
    release,
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      databaseQueryData: false,
      stackFrameVariables: false,
      frameContextLines: 0,
      genAI: { inputs: false, outputs: false },
    },
    tracesSampleRate: environment === 'production' ? 0.5 : 1,
    beforeBreadcrumb: () => null,
    beforeSend(event: ErrorEvent): ErrorEvent {
      const trace = event.contexts?.trace;
      return {
        type: event.type,
        event_id: event.event_id,
        timestamp: event.timestamp,
        platform: event.platform,
        level: event.level,
        environment,
        release,
        sdk: event.sdk,
        debug_meta: event.debug_meta && {
          images: event.debug_meta.images
            ?.filter((image) => image.type === 'sourcemap')
            .map((image) => ({
              type: image.type,
              debug_id: image.debug_id,
              code_file: scriptPath(image.code_file),
            })),
        },
        contexts: {
          ...(trace && {
            trace: {
              trace_id: trace.trace_id,
              span_id: trace.span_id,
              parent_span_id: trace.parent_span_id,
            },
          }),
        },
        tags: diagnosticTags(source, event.tags),
        exception: {
          values: event.exception?.values?.map(({ type, mechanism, stacktrace }) => ({
            type: type && safeErrorTypes.has(type) ? type : 'Error',
            value: 'Unexpected application error',
            mechanism: mechanism && { type: mechanism.type, handled: mechanism.handled },
            stacktrace: stacktrace && {
              frames: stacktrace.frames?.map((frame) => ({
                filename: frame.filename && scriptPath(frame.filename),
                function: frame.function,
                in_app: frame.in_app,
                lineno: frame.lineno,
                colno: frame.colno,
              })),
            },
          })),
        },
      };
    },
    beforeSendSpan(span: StreamedSpanJSON) {
      const attributes = Object.fromEntries(
        Object.entries(span.attributes).filter(
          ([key, value]) =>
            typeof value === 'number' ||
            [
              'sentry.op',
              'sentry.origin',
              'sentry.release',
              'sentry.environment',
              'http.request.method',
            ].includes(key),
        ),
      );
      const name = span.name.startsWith('/')
        ? monitoringRoute(span.name)
        : typeof attributes['sentry.op'] === 'string'
          ? attributes['sentry.op']
          : 'operation';
      return { ...span, name, attributes, links: undefined };
    },
    beforeSendLog(log: Log): Log | null {
      if (
        ![
          'Server ready',
          'Server request failed',
          'Live updates interrupted',
          'Live updates restored',
          'Guest pass rejected',
        ].includes(String(log.message))
      )
        return null;
      return {
        ...log,
        attributes: {
          'sentry.release': release,
          'sentry.environment': environment,
          runtime: source.runtime,
          surface: monitoringRoute(String(log.attributes?.surface ?? '/')),
        },
      };
    },
  };
}
