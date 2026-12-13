import { describe, expect, it } from 'vitest';
import { monitoringOptions, monitoringRoute } from '@smashclub/shared';

describe('diagnostic privacy', () => {
  const options = monitoringOptions('production', '1.2.3');
  it('keeps the failing line and trace without the raw message, tRPC input or request context', () => {
    const event = options.beforeSend({
      type: undefined,
      message: 'private-error',
      debug_meta: {
        images: [
          {
            type: 'sourcemap',
            debug_id: 'abc',
            code_file: 'https://example.org/assets/app.js?private-query',
          },
        ],
      },
      request: {
        url: '/api/trpc/eventOps.guests.matches?input=private-payload',
        headers: { authorization: 'private-secret' },
      },
      user: { email: 'private-email' },
      breadcrumbs: [{ message: 'private-click' }],
      tags: { surface: '/play/private-id?player=private-player', other: 'private' },
      exception: {
        values: [
          {
            type: 'TypeError',
            value: 'private-name',
            stacktrace: {
              frames: [
                {
                  filename: 'https://example.org/assets/app.js?private-query#private-hash',
                  lineno: 3,
                  colno: 5,
                  vars: { score: 'private-score' },
                  context_line: 'private-line',
                },
              ],
            },
          },
        ],
      },
    });
    expect(event.tags).toEqual({ surface: '/play' });
    expect(event.exception?.values?.[0]?.stacktrace?.frames?.[0]).toMatchObject({
      lineno: 3,
      colno: 5,
    });
    expect(event.debug_meta?.images?.[0]?.code_file).toBe('https://example.org/assets/app.js');
    expect(JSON.stringify(event)).not.toContain('private');
    expect(options.beforeSendLog({ message: 'private-console', level: 'warn' })).toBeNull();
    expect(monitoringRoute('/api/trpc/eventOps.guests.matches?input=private')).toBe('/api/trpc');
  });
  it('removes dynamic span names, query strings and unapproved attributes', () => {
    const span = options.beforeSendSpan({
      trace_id: 'trace',
      span_id: 'id',
      name: 'GET /api/trpc?input=private',
      start_timestamp: 1,
      status: 'ok',
      is_segment: true,
      attributes: {
        'sentry.op': 'http.client',
        'http.response.status_code': 200,
        'url.full': 'private',
      },
    });
    expect(span.name).toBe('http.client');
    expect(span.attributes['http.response.status_code']).toBe(200);
    expect(JSON.stringify(span)).not.toContain('private');
  });
});
