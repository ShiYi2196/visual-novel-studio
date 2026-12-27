const order = [
  'player', 'ui-events', 'quick-save', 'motion', 'composition', 'transitions', 'flow-transitions',
  'stage-blueprints', 'audio', 'settings', 'components', 'story-objects', 'line-performance',
  'dialogue', 'text-effects', 'ui-layout', 'ui-reflow', 'ui-local-inputs', 'ui-waits', 'ui-triggers',
  'ui-button-events', 'game-pages', 'page-story', 'story-page', 'ui-properties', 'dialog-branches',
  'record-pages', 'screen-text', 'text-motion', 'text-exit', 'history', 'interaction', 'aihong',
  'editor', 'embedded',
] as const;

export type GodotPreviewSuite = typeof order[number] | 'headless';
const requiresHeadless: readonly GodotPreviewSuite[] = ['composition', 'dialogue', 'flow-transitions', 'audio'];

export function godotPreviewPlan(args: string[], platform = process.platform): GodotPreviewSuite[] | 'help' | 'invalid' {
  if (!args.length) return order.filter(name => name !== 'embedded' || platform === 'win32');
  const options = args[0] === '--' ? args.slice(1) : args;
  if (!options.length) return 'invalid';
  if (options.length === 1 && ['--list', '--help', '-h'].includes(options[0])) return 'help';
  const requested = new Set(options.map(option => option.replace(/^--/, '')));
  const headless = requested.delete('headless');
  const selected = order.filter(name => requested.has(name));
  if (selected.length !== requested.size) return 'invalid';
  if (!requested.has('player') && (headless || selected.some(name => requiresHeadless.includes(name)))) return ['headless', ...selected];
  return selected;
}

export const godotPreviewHelp = [
  '用法：corepack pnpm test:godot-preview [名称 ...]，不填运行整套试玩验收。',
  '可用空格分隔多个专项，按下列顺序运行，重复项和无窗口前置只执行一次。',
  '无窗口用例：headless。专项名称（也可加 -- 前缀）：',
  order.join(' '),
].join('\n');
