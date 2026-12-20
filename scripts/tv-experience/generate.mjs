import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { catalog } from './catalog.mjs';

const root = mkdtempSync(join(tmpdir(), 'ottlib-tv-'));
console.log(root);
const manifest = catalog();
writeFileSync(join(root, 'catalog.json'), JSON.stringify(manifest, null, 2));

function run(...args) {
  const result = spawnSync(process.env.FFMPEG_PATH || 'ffmpeg', ['-nostdin', '-hide_banner', '-nostats', ...args],
    { windowsHide: true, encoding: 'utf8', timeout: 120000 });
  if (result.error || result.status !== 0) throw result.error || new Error(result.stderr);
  return result.stderr;
}

function libraries() {
  const sample = join(root, 'sample.mp4');
  run('-f', 'lavfi', '-i', 'color=s=160x90:r=10:d=1', '-c:v', 'libx264', sample);
  for (const [name, items] of Object.entries(manifest.libraries)) {
    if (name === 'large' && !process.argv.includes('--large')) continue;
    mkdirSync(join(root, name));
    for (const item of items) {
      if (item.missing || item.detached) continue;
      const path = join(root, name, item.path);
      mkdirSync(dirname(path), { recursive: true });
      if (item.longer) run('-stream_loop', '2', '-i', sample, '-c', 'copy', path);
      else copyFileSync(sample, path);
    }
  }
}

function playback() {
  const folder = join(root, 'playback');
  mkdirSync(folder);
  const source = join(folder, manifest.playback.file);
  const subtitle = join(folder, '音声.en.srt');
  writeFileSync(subtitle, '1\n00:00:02,000 --> 00:00:04,000\nAtlas 星\n');
  run('-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=25:d=16',
    '-f', 'lavfi', '-i', 'sine=f=440:d=16:sample_rate=48000',
    '-f', 'lavfi', '-i', 'sine=f=880:d=16:sample_rate=48000',
    '-map', '0:v', '-map', '1:a', '-map', '2:a', '-c:v', 'libx264', '-preset', 'ultrafast',
    '-bf', '2', '-g', '50', '-sc_threshold', '0', '-c:a', 'aac',
    '-metadata:s:a:0', 'language=eng', '-metadata:s:a:1', 'language=fra', source);
  run('-i', source, '-i', subtitle, '-map', '0', '-map', '1', '-c', 'copy', '-disposition:s:0', 'forced', join(folder, 'Embedded.mkv'));
  run('-i', source, '-map', '0', '-c', 'copy', '-movflags', '+frag_keyframe+empty_moov', join(folder, 'Fragmented.mp4'));
  run('-i', source, '-c:v', 'copy', '-c:a', 'ac3', join(folder, 'Surround.mkv'));
  if (process.argv.includes('--benchmark')) {
    for (const codec of ['libx264', 'copy']) {
      const log = run('-benchmark', '-i', source, '-map', '0:v:0', '-map', '0:2', '-c:v', codec,
        '-c:a', 'copy', '-movflags', '+frag_keyframe+empty_moov', '-f', 'mp4', join(root, codec + '.mp4'));
      console.log(codec, log.split(/\r?\n/).find(line => line.includes('utime=')) ?? 'CPU report unavailable');
    }
  }
}

if (process.argv.slice(2).some(flag => ['--media', '--large', '--benchmark'].includes(flag))) {
  libraries();
  playback();
}
