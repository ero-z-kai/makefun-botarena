import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, readGameTree } from '../vendor/makefun-game.ts';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const caps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

function walkFiles(directory, base = directory) {
  const files = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...walkFiles(path, base));
    else files.push(relative(base, path).split(sep).join('/'));
  }
  return files.sort();
}

function readPngSize(path) {
  const bytes = readFileSync(path);
  assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), bytes: bytes.byteLength };
}

test('normal and boundary: all four app screenshots meet the gate size and dimension caps', () => {
  const shotsDir = join(repo, 'screenshots');
  const names = readdirSync(shotsDir).filter((name) => !name.startsWith('.')).sort();
  assert.equal(names.length, 4);
  assert.deepEqual(names, ['1-arena.png', '2-replay.png', '3-leaderboard.png', '4-versions.png']);
  for (const name of names) {
    assert.match(name, /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/);
    const shot = readPngSize(join(shotsDir, name));
    assert.ok(shot.bytes <= 262144, `${name} exceeds 256 KiB`);
    assert.equal(Math.max(shot.width, shot.height), 1280);
    assert.ok(Math.min(shot.width, shot.height) >= 480);
  }
});

test('normal and boundary: the local app has only resolvable static references', () => {
  const gameDir = join(repo, 'game');
  const html = readFileSync(join(gameDir, 'index.html'), 'utf8');
  const htmlRefs = [...html.matchAll(/<(?:script|link|img|source|video|audio|iframe)\b[^>]*(?:src|href)=["']([^"']+)["'][^>]*>/gi)].map((match) => match[1]);
  assert.ok(htmlRefs.length >= 2);
  for (const ref of htmlRefs) {
    assert.doesNotMatch(ref, /^(?:https?:|\/\/|[a-z]+:)/i);
    assert.ok(ref.startsWith('./') || ref.startsWith('data:'), `unexpected non-local reference ${ref}`);
    if (ref.startsWith('./')) assert.ok(statSync(join(gameDir, ref.slice(2))).isFile(), `${ref} is missing`);
  }
  const sourceNames = walkFiles(gameDir).filter((name) => /\.(?:js|mjs)$/i.test(name));
  for (const name of sourceNames) {
    const source = readFileSync(join(gameDir, name), 'utf8');
    assert.doesNotMatch(source, /(?:fetch\s*\(|XMLHttpRequest|https?:\/\/)/i, `${name} contains a network call or external URL`);
    for (const match of source.matchAll(/\b(?:import|export)\s+(?:[^'";]*?\s+from\s*)?["']([^"']+)["']/g)) {
      const specifier = match[1];
      assert.match(specifier, /^\.{1,2}\//, `${name} has a non-relative import ${specifier}`);
      assert.ok(statSync(resolve(dirname(join(gameDir, name)), specifier)).isFile(), `${name} imports missing ${specifier}`);
    }
  }
  const css = readFileSync(join(gameDir, 'styles.css'), 'utf8');
  assert.doesNotMatch(css, /@import|url\(\s*["']?https?:/i);
});

test('normal and boundary: output tree stays inside the official file, byte, path and dossier caps', () => {
  const tree = readGameTree(join(repo, 'game'), caps);
  assert.ok(tree.count <= 993);
  assert.ok(tree.totalBytes <= 50331648);
  assert.ok(tree.files.some((file) => file.path === 'index.html'));
  assert.throws(() => readGameTree(join(repo, 'game'), { game_max_files: 0 }), /files and directories/);
  assert.throws(() => readGameTree(join(repo, 'game'), { game_max_bytes: 0 }), /bytes/);
  assert.throws(() => readGameTree(join(repo, 'game'), { game_path_max_bytes: 2 }), /path/);
});

test('normal and boundary: main.ts writes byte-matching, repeatable official dossiers', () => {
  const temp = join(tmpdir(), `botarena-dossier-${process.pid}-${Date.now()}`);
  const main = join(repo, 'main.ts');
  const dossierBytes = [];
  try {
    for (let index = 1; index <= 2; index++) {
      const output = join(temp, `run-${index}`);
      const result = spawnSync(process.execPath, [main], {
        cwd: repo,
        encoding: 'utf8',
        env: { ...process.env, MAKEFUN_OUTPUT_DIR: output },
      });
      assert.equal(result.status, 0, result.stderr || result.stdout);
      assert.deepEqual(walkFiles(output), ['dossier.json', ...walkFiles(join(output, 'game')).map((name) => `game/${name}`), ...walkFiles(join(output, 'screenshots')).map((name) => `screenshots/${name}`)].sort());
      const actual = readFileSync(join(output, 'dossier.json'), 'utf8');
      const expected = buildDossier(output, caps);
      assert.equal(actual, Buffer.from(expected).toString('utf8'));
      assert.ok(Buffer.byteLength(actual, 'utf8') <= 1572864);
      dossierBytes.push(actual);
    }
    assert.equal(dossierBytes[0], dossierBytes[1]);
  } finally {
    // The temp tree is disposable test output, outside the deliverable.
    rmSync(temp, { recursive: true, force: true });
  }
});
