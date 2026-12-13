import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const debugId = /\/\/# debugId=([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\s*$/;
const scripts = (dir) =>
  readdirSync(dir, { recursive: true })
    .filter((name) => name.endsWith('.js'))
    .sort();

// The injector can choose different IDs in a different build directory.
// Only rebind a map when substituting its own ID makes the JS byte-identical.
export function verifyBundles(rebuilt, shipped) {
  const files = scripts(shipped);
  if (!files.length || JSON.stringify(files) !== JSON.stringify(scripts(rebuilt)))
    throw new Error('Release bundle inventory differs from image');
  let mapped = 0;
  for (const file of files) {
    const path = join(rebuilt, file);
    const local = readFileSync(path);
    const image = readFileSync(join(shipped, file));
    const id = debugId.exec(local.toString())?.[1];
    const target = debugId.exec(image.toString())?.[1];
    const mapPath = `${path}.map`;
    if (!existsSync(mapPath)) {
      // Generated runtime and re-export shims can get an ID but no map.
      if (!local.equals(image)) throw new Error(`Different release script: ${file}`);
      continue;
    }
    if (!id || !target) throw new Error(`Missing debug ID: ${file}`);
    const map = JSON.parse(readFileSync(mapPath, 'utf8'));
    if ((map.debugId ?? map.debug_id) !== id) throw new Error(`Mismatched source map: ${file}`);
    if (!Buffer.from(local.toString().replaceAll(id, target)).equals(image))
      throw new Error(`Different release script: ${file}`);
    if (id !== target) {
      writeFileSync(path, image);
      if (map.debugId) map.debugId = target;
      if (map.debug_id) map.debug_id = target;
      writeFileSync(mapPath, JSON.stringify(map));
    }
    mapped++;
  }
  if (!mapped) throw new Error('No source maps matched the image');
  return mapped;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const image = process.argv[2];
  console.log('Verified browser maps', verifyBundles('apps/web/dist/assets', join(image, 'web')));
  console.log('Verified API maps', verifyBundles('apps/server/dist', join(image, 'server')));
}
