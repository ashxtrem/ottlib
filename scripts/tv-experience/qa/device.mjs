import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { promisify } from 'node:util';

export async function browse({ root, origin, requests, save, mediaStarts, unmatch }, mode, serial, avd) {
  assert.match(serial ?? '', /^emulator-\d+$/, 'Specify a disposable emulator serial');
  assert(avd, 'Specify the expected disposable AVD name');
  const adb = async (...args) => (await promisify(execFile)(process.env.ADB || 'adb', ['-s', serial, ...args],
    { encoding: 'buffer', windowsHide: true, timeout: 30000, maxBuffer: 20000000 })).stdout;
  const shell = async (...args) => (await adb('shell', ...args)).toString().trim();
  assert.equal((await adb('emu', 'avd', 'name')).toString().split(/[\r\n]/)[0], avd);
  assert.equal(await shell('getprop', 'sys.boot_completed'), '1');
  const pkg = 'dev.ottlib.' + mode;
  assert.equal(await shell('pm', 'list', 'packages', '-u', pkg), '', 'Use a clean clone with no prior app data');
  const apk = join('apps', 'android', mode, 'build', 'outputs', 'apk', 'debug', mode + '-debug.apk');
  assert.match((await adb('install', apk)).toString(), /Success/);
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  const endpoint = 'tcp:' + new URL(origin).port;
  const trace = [];
  const record = value => { trace.push({ time: Date.now(), value }); console.log(value); };
  const shot = async name => writeFileSync(join(root, name + '.png'), await adb('exec-out', 'screencap', '-p'));
  const input = (...args) => shell('input', ...args.map(String));
  const key = (...args) => input('keyevent', ...args);
  const tap = node => input('tap', node.x, node.y);
  let snapshot = 0;
  async function dump() {
    // During a cold launch Android can return success with no active accessibility root.
    // Never act on XML left over from an earlier snapshot.
    const tree = '/sdcard/ottlib-qa-' + process.pid + '-' + (++snapshot) + '.xml';
    const result = await shell('uiautomator', 'dump', tree);
    if (!result.includes(tree)) {
      record('No fresh UI tree: ' + result);
      return [];
    }
    const xml = await shell('cat', tree);
    const nodes = [...xml.matchAll(/<node [^>]+>/g)].flatMap(([tag]) => {
      const attrs = Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map(m => [m[1], m[2]]));
      if (attrs.package !== pkg) return [];
      const [l,t,r,b] = attrs.bounds.match(/\d+/g).map(Number);
      return [{ label: [attrs.text, attrs['content-desc']].filter(Boolean).join(' '),
        bounds: [l,t,r,b], description: attrs['content-desc'], field: attrs.class.endsWith('EditText'), focused: attrs.focused === 'true', x: (l+r)>>1, y: (t+b)>>1 }];
    });
    record(nodes.filter(n => n.label || n.focused || n.field).slice(0, 40));
    return nodes;
  }
  // Compose may put focus on a parent button and its label on a child Text node.
  function focused(nodes, target) {
    return nodes.some(({ focused, bounds: [l,t,r,b] }) =>
      focused && target.x >= l && target.x < r && target.y >= t && target.y < b);
  }
  async function find(test) {
    for (let i = 0; i < 4; i++) {
      const node = (await dump()).find(test);
      if (node) return node;
      await wait(500);
    }
    throw new Error('Missing control ' + test);
  }
  const title = n => /Atlas QA/i.test(n.label);
  const play = n => /^(Play|Resume)(\s|$)/i.test(n.label);
  const tv = mode === 'tv';
  const start = requests.length;
  const priorStarts = mediaStarts.length;
  await adb('reverse', '--no-rebind', endpoint, endpoint);
  try {
    record(await shell('am', 'start', '-W', '-n', pkg + '/.MainActivity'));
    const address = await find(n => n.field);
    await shot('connect');
    await tap(address);
    await wait(600);
    await key('MOVE_END', ...Array(30).fill('DEL'));
    await input('text', origin);
    if (/mInputShown=true/.test(await shell('dumpsys', 'input_method'))) await key('BACK');
    // Discovery can steal focus or move the manual controls. Never submit via Enter.
    async function manualTarget(requireFocus = false) {
      const nodes = await dump();
      assert(nodes.some(n => n.label === 'Searching…'), 'Discovery populated or obscured the server list');
      const fields = nodes.filter(n => n.field);
      assert.equal(fields.length, 1);
      assert.equal(fields[0].label, origin);
      const buttons = nodes.filter(n => n.label === 'Connect');
      assert.equal(buttons.length, 1);
      assert(buttons[0].y > fields[0].y, 'Unexpected manual Connect position');
      if (requireFocus) assert(focused(nodes, buttons[0]), 'Manual Connect is not focused');
      return buttons[0];
    }
    const target = await manualTarget();
    assert.deepEqual(await manualTarget(), target, 'Connect target changed');
    if (tv) {
      await key('DPAD_DOWN');
      const { label, x, y } = await manualTarget(true);
      assert.deepEqual({ label, x, y }, { label: target.label, x: target.x, y: target.y }, 'Manual Connect moved after focus');
      await key('DPAD_CENTER');
    } else await tap(target);
    let nodes;
    const movie = /Atlas QA|Beacon QA|Copper QA/;
    const series = /Delta Show|Echo Show|Foxtrot Show/;
    let selected;
    async function focusedCard(pattern) {
      const card = await find((node, _, tree) => {
        if (!pattern.test(node.label) || !focused(tree, node)) return false;
        assert(!tree.some(n => ['Row options', 'Customize Home', 'All files'].includes(n.label)),
          'Unexpected Home control');
        return true;
      });
      return card.label.match(pattern)[0];
    }
    const card = await find(tv ? n => movie.test(n.label) : title);
    await shot('home');
    if (tv) {
      const first = await focusedCard(movie);
      for (let i = 0; i < 2; i++) {
        await key('DPAD_RIGHT');
        const second = await focusedCard(movie);
        assert.notEqual(second, first);
        if (!i) await shot('right');
        await key('DPAD_RIGHT');
        assert.equal(new Set([first, second, await focusedCard(movie)]).size, 3);
        await key('DPAD_LEFT');
        assert.equal(await focusedCard(movie), second);
        await key('DPAD_LEFT');
        assert.equal(await focusedCard(movie), first);
        await key('DPAD_DOWN');
        await focusedCard(series);
        if (!i) await shot('down');
        await key('DPAD_UP');
        assert.equal(await focusedCard(movie), first);
      }
      assert.equal(mediaStarts.length, priorStarts, 'Browsing started playback');
      selected = first;
      await key('DPAD_CENTER');
    } else {
      nodes = await dump();
      assert(!nodes.some(n => ['Options', 'Customize Home', 'Preview'].includes(n.label)), 'Unexpected Home controls');
      await tap(await find(n => n.label === 'Library'));
      const movies = await find(n => n.label === 'Movies');
      const display = await shell('dumpsys', 'window', 'displays');
      const status = display.match(/type=statusBars frame=\[0,0\]\[\d+,(\d+)\] visible=true/);
      assert(status, 'Expected a visible status bar on the phone emulator');
      assert(movies.bounds[1] >= Number(status[1]), 'Library controls overlap the status bar');
      await find(title);
      await shot('library');
      await tap(await find(n => n.label === 'Home'));
      // Compose exposes the title and year on the poster and plain text on its caption.
      const poster = await find(n => title(n) && n.description);
      await tap(poster);
    }
    await wait(900);
    const streaming = () => requests.slice(start).some(r => /\/api\/(stream|hls)\//.test(r.route) && [200,206].includes(r.status));
    if (!streaming()) {
      nodes = await dump();
      if (!streaming()) {
        await shot('details');
        if (tv) {
          await find((node, _, tree) => play(node) && focused(tree, node) && tree.some(n => n.label.includes(selected)));
          await key('DPAD_CENTER');
        } else await tap(nodes.find(play) ?? await find(play));
      }
    }
    for (let i = 0; i < 20 && !streaming(); i++) await wait(400);
    // Give the mobile emulator time to rotate and render its first decoded frame.
    await wait(tv ? 1400 : 4500);
    await shot('playing');
    assert(streaming(), 'No successful media response');
    await key('BACK');
    await wait(900);
    if (tv) {
      await find((node, _, tree) => node.label.includes(selected) &&
        tree.some(n => (play(n) || n.label.includes(selected)) && focused(tree, n)));
    } else await find((node, _, snapshot) => title(node) &&
      snapshot.some(n => ['All files', '+ My List', 'Remove from My List', 'File details &amp; more', 'File details & more'].includes(n.label)));
    await shot('back');
    record(await shell('dumpsys', 'meminfo', pkg).then(out => out.match(/TOTAL PSS:.*|TOTAL\s+\d+.*/g)));
    await shell('am', 'force-stop', pkg);
    unmatch();
    const restart = mediaStarts.length;
    await shell('am', 'start', '-W', '-n', pkg + '/.MainActivity');
    await find(n => n.label.includes('Nothing on Home yet'));
    await shot('unmatched-home');
    nodes = await dump();
    const files = nodes.find(n => n.label === 'All files');
    assert(files, 'Missing All files action');
    if (tv) {
      assert(focused(nodes, files), 'Empty Home did not focus All files');
      await key('DPAD_CENTER');
    } else await tap(files);
    await find(title);
    await shot('unmatched-files');
    assert.equal(mediaStarts.length, restart, 'Unexpected playback');
  } catch (error) {
    record(error.message);
    await shot('failure').catch(() => {});
    throw error;
  } finally {
    try { save('device', trace); }
    finally { await adb('reverse', '--remove', endpoint); }
  }
}
