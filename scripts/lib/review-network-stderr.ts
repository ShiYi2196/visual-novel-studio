import { channel } from 'node:diagnostics_channel';
import type { ChildProcess } from 'node:child_process';
import { appendFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export function captureReviewLaunch(profile: string, hook: string) {
  const file = path.join(path.dirname(profile), 'electron-stderr.log');
  writeFileSync(file, `[${new Date().toISOString()}] 等待隔离 Electron 子进程 stderr\n`, { flag: 'wx' });
  let observed: ChildProcess | undefined, total = 0, omitted = 0;
  const attach = (child: ChildProcess, stage: string) => {
    if (observed === child) return;
    if (observed || !child.stderr) throw new Error('隔离 Electron 的 stderr 不可唯一访问。');
    observed = child;
    appendFileSync(file, `[${new Date().toISOString()}] pid=${child.pid} ${stage}\n`);
    child.stderr.on('data', (data: Buffer | string) => {
      const buffer = Buffer.isBuffer(data) ? data : Buffer.from(data);
      const accepted = Math.min(buffer.length, 1024 * 1024 - total);
      if (accepted) appendFileSync(file, buffer.subarray(0, accepted));
      total += accepted; omitted += buffer.length - accepted;
    });
    child.once('close', (code, signal) => appendFileSync(file, `\n[${new Date().toISOString()}] exit=${code} signal=${signal} stderrBytes=${total} truncatedBytes=${omitted}\n`));
  };
  const launches = channel('tracing:child_process.spawn:start');
  const subscriber = (message: unknown) => {
    const { process, options } = message as { process: ChildProcess; options: { envPairs?: string[] } };
    if (options.envPairs?.includes(`VNS_USER_DATA=${profile}`) && process.spawnargs.some(arg => arg.includes(hook))) {
      process.once('spawn', () => attach(process, 'spawn；从子进程首个 stderr 事件开始记录'));
    }
  };
  launches.subscribe(subscriber);
  return { launched: (child: ChildProcess) => attach(child, 'Playwright launch 返回后挂接；更早的 stderr 不可用'), stop: () => launches.unsubscribe(subscriber) };
}
