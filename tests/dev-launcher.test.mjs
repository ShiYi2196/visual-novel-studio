import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { DEV_EVENT_PREFIX, devExitMessage, isDevWindowReady } from '../scripts/lib/dev-lifecycle.mjs';

const readyLine = pid => DEV_EVENT_PREFIX + JSON.stringify({ event: 'main-window-ready', pid });

test('ready requires the main-window event and the launched Electron PID', () => {
  assert.equal(isDevWindowReady(readyLine(1234), 1234), true);
  for (const line of [readyLine(5678), '编辑器窗口已打开', DEV_EVENT_PREFIX + '{', DEV_EVENT_PREFIX + 'null',
    DEV_EVENT_PREFIX + JSON.stringify({ event: 'main-window-unresponsive', pid: 1234 }),
    DEV_EVENT_PREFIX + JSON.stringify({ event: 'main-window-ready', pid: '1234' })]) {
    assert.equal(isDevWindowReady(line, 1234), false);
  }
  assert.equal(isDevWindowReady(readyLine(1234), undefined), false);
});

test('readiness survives split Windows pipe chunks and CRLF without accepting ordinary output', async () => {
  const stdout = new PassThrough();
  const reader = createInterface({ input: stdout });
  const lines = [];
  reader.on('line', line => lines.push(line));
  const finished = once(reader, 'close');
  const data = Buffer.from(`普通日志\r\n${readyLine(1234)}\r\n${readyLine(5678)}\n`);
  for (const byte of data) stdout.write(Buffer.from([byte]));
  stdout.end();
  await finished;
  assert.deepEqual(lines.map(line => isDevWindowReady(line, 1234)), [false, true, false]);
});

test('nonzero and signal exits distinguish startup from a session whose window was ready', () => {
  assert.match(devExitMessage(false, 3221225477, null), /启动失败.*3221225477/);
  assert.match(devExitMessage(true, 3221225477, null), /运行中异常退出.*3221225477/);
  assert.match(devExitMessage(true, -1073741819, null), /运行中异常退出.*-1073741819/);
  assert.match(devExitMessage(false, null, 'SIGTERM'), /启动失败.*SIGTERM/);
  assert.match(devExitMessage(true, null, 'SIGTERM'), /运行中异常退出.*SIGTERM/);
});

test('normal exit never reports failure and early close never claims the window was ready', () => {
  assert.equal(devExitMessage(true, 0, null), '编辑器已关闭。');
  assert.equal(devExitMessage(false, 0, null), '编辑器在主窗口就绪前关闭。');
});
