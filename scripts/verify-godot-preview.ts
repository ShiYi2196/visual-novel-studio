import { godotPreviewHelp, godotPreviewPlan } from './lib/godot-preview-suites';

const args = process.argv.slice(2);
const plan = godotPreviewPlan(args);
if (Array.isArray(plan)) {
  const { runGodotPreview } = await import('./godot-preview-acceptance');
  await runGodotPreview(plan);
} else {
  if (plan === 'invalid') {
    console.error('Godot 验收参数无效，未启动任何专项：' + args.join(' '));
    process.exitCode = 1;
  }
  console.log(godotPreviewHelp);
}
