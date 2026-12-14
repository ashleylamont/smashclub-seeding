import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { parse } from 'yaml';
import { verifyBundles } from '../../scripts/verify-sentry-assets.mjs';

it('restricts the release credential to the final step after both publication paths', () => {
  const job = parse(readFileSync('.github/workflows/publish.yml', 'utf8')).jobs.sentry;
  expect(job.permissions).toEqual({ contents: 'read' });
  expect(job.needs).toEqual(['release', 'release-snapshot', 'publish', 'publish-snapshot']);
  expect(job.if).toContain(
    "needs.release.result == 'success' || needs.release-snapshot.result == 'success'",
  );
  expect(job.steps[0].with).toMatchObject({
    ref: '${{ env.VERIFIED_SHA }}',
    'fetch-depth': 0,
    'persist-credentials': false,
  });
  expect(job.steps[1].with.name).toContain(
    "'numbered-verified-production-image' || 'verified-production-image'",
  );
  expect(JSON.stringify([job.env, ...job.steps.slice(0, -1)])).not.toContain('SENTRY_AUTH_TOKEN');
  expect(job.steps.at(-2).run).toContain('node scripts/verify-sentry-assets.mjs');
  const upload = job.steps.at(-1);
  expect(upload.env.SENTRY_AUTH_TOKEN).toBe('${{ secrets.SENTRY_AUTH_TOKEN }}');
  expect(upload.run).toContain('release="nemesis@$VERSION"');
  expect(upload.run).toContain('releases set-commits');
  expect(upload.run).toContain('sourcemaps upload -p nemesis-web');
  expect(upload.run).toContain('sourcemaps upload -p nemesis-server');
  expect(upload.run).not.toContain('deploy');
});

it('rebinds only the injected ID and fails closed on a different image or mismatched map', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nemesis-sentry-'));
  try {
    const local = join(dir, 'local');
    const image = join(dir, 'image');
    mkdirSync(local);
    mkdirSync(image);
    const original = '11111111-1234-1234-1234-123456789abc';
    const shipped = '22222222-1234-1234-1234-123456789abc';
    const script = (id: string) => `run("${id}");\n//# debugId=${id}\n`;
    const map = join(local, 'app.js.map');
    writeFileSync(join(local, 'app.js'), script(original));
    writeFileSync(join(image, 'app.js'), script(shipped));
    writeFileSync(map, JSON.stringify({ debugId: original, sourcesContent: [original] }));
    expect(verifyBundles(local, image)).toBe(1);
    expect(JSON.parse(readFileSync(map, 'utf8'))).toEqual({
      debugId: shipped,
      sourcesContent: [original],
    });
    expect(readFileSync(join(local, 'app.js'), 'utf8')).toBe(script(shipped));
    writeFileSync(join(image, 'app.js'), `different();${script(shipped)}`);
    expect(() => verifyBundles(local, image)).toThrow('Different release script');
    writeFileSync(map, JSON.stringify({ debugId: original }));
    expect(() => verifyBundles(local, image)).toThrow('Mismatched source map');
    writeFileSync(join(image, 'another.js'), 'different();');
    expect(() => verifyBundles(local, image)).toThrow('inventory');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
