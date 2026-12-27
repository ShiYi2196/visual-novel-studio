import path from 'node:path';
import { createGodotPlayer, godotExecutable, godotVersion, type GodotPlayer } from '../src/desktop/godot-player';
import { prepareGodotRuntimeCheck, runGodotCheck } from './lib/godot-runtime-check';

function failureDetails(error: unknown) {
  if (!(error instanceof Error)) return String(error);
  const output = ['stderr' in error ? error.stderr : '', 'stdout' in error ? error.stdout : ''].join('\n').trim();
  const status = 'signal' in error && error.signal ? `进程信号：${error.signal}。` : 'code' in error ? `退出码：${error.code}。` : '';
  return status + (output || error.message).split(/\r?\n/).slice(0, 24).join('\n');
}

async function checkExits(executable: string, session: GodotPlayer, count: number) {
  const command = ['--script', path.resolve('tests/godot/player_exit_probe.gd')];
  const finalized = /^VNS_PLAYER_EXIT_FINALIZED\r?$/m;
  for (let attempt = 1; attempt <= count; attempt++) {
    const label = `第 ${attempt}/${count} 次退出检查`;
    const output = await runGodotCheck(executable, session, command).catch((error: unknown) => {
      const completed = error instanceof Error && 'stdout' in error && finalized.test(String(error.stdout));
      throw new Error(`${label}失败（${completed ? '已收到' : '未收到'} _finalize 标记）。\n${failureDetails(error)}`);
    });
    if (!finalized.test(output)) throw new Error(`${label}失败：进程正常退出但未收到 _finalize 标记。`);
  }
}

async function checkRuntime(args: string[]) {
  const staticOnly = args.length === 1 && args[0] === '--static';
  const exits = args.length === 2 && args[0] === '--exit-probe' && /^(?:[1-9]\d?|100)$/.test(args[1]) ? Number(args[1]) : 0;
  if (args.length && !staticOnly && !exits) throw new Error('用法：corepack pnpm check:godot [--static | --exit-probe 次数（1–100）]');
  const resources = path.resolve('resources');
  const session = await createGodotPlayer();
  try {
    if (exits) {
      await session.preparePlayer(resources);
      await checkExits(await godotExecutable(resources, true), session, exits);
      return `主场景预载与退出检查通过，共 ${exits} 次`;
    }
    const scripts = await prepareGodotRuntimeCheck(session, resources);
    if (!staticOnly) await runGodotCheck(await godotExecutable(resources, true), session);
    return `${staticOnly ? '静态依赖检查' : '无头解析'}通过，覆盖 ${scripts.length} 个脚本（含打包工具）`;
  } finally {
    await session.dispose();
  }
}

try {
  const started = performance.now();
  const args = process.argv.slice(2);
  if (args[0] === '--') args.shift();
  const result = await checkRuntime(args);
  console.log(`Godot ${godotVersion} ${result}，耗时 ${((performance.now() - started) / 1000).toFixed(2)} 秒。`);
} catch (error) {
  console.error('Godot 脚本预检失败。\n' + failureDetails(error));
  process.exitCode = 1;
}
