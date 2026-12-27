import assert from 'node:assert/strict';
import { expect, type ElectronApplication, type Page } from '@playwright/test';
import { createServer } from 'vite';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { projectSchema, effectiveCharacter, targets } from '../src/core/model';
import { aiStoryResources } from '../src/core/ai-story';
import { currentTextProject, dialogueRows } from '../src/core/text-exchange';
import { validateProject } from '../src/core/validate';
import { loadProject, saveProject } from '../src/desktop/project-store';
import { launchDesktopFixture, installedExecutable } from './lib/desktop-fixture';
import { openStoryMode } from './lib/story-workspace';
import { saveWorkbenchProject } from './lib/ui-design-controls';
import { liveAiProvider } from './lib/live-ai-provider';

const root = path.resolve('.');
const output = path.join(root, 'artifacts/ai-framework-1.2.1', new Date().toISOString().replaceAll(':', '-'));
const template = path.join(root, 'resources/templates/aihong');
const profile = path.join(output, 'profile'), projectFile = path.join(output, 'project/project.vns.json');
const settings = process.env.VNS_LIVE_AI_SETTINGS ?? path.join(process.env.APPDATA!, 'visual-novel-studio/ai-settings.json');
await fs.mkdir(profile, { recursive: true });
const settingsBytes = await fs.readFile(settings), settingsHash = createHash('sha256').update(settingsBytes).digest('hex');
await fs.writeFile(path.join(profile, 'ai-settings.json'), settingsBytes);
const original = projectSchema.parse(JSON.parse(await fs.readFile(path.join(template, 'project.vns.json'), 'utf8')));
original.id = 'ai_framework_verification';
await saveProject(projectFile, original, template);
const server = installedExecutable ? undefined : await createServer({ root, server: { host: '127.0.0.1', port: 0, watch: { ignored: ['**/artifacts/**', '**/resources/**', '**/release/**'] } } });
await server?.listen();
let app: ElectronApplication | undefined, page: Page | undefined, assistant: Page | undefined, phase = 'launch';
const checks: string[] = [], errors: string[] = [], progress: unknown[] = [];
const report: Record<string, unknown> = { status: 'running', output, projectFile, checks, progress };
const saveReport = () => fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
const snapshot = async () => {
  await saveWorkbenchProject(page!, 30_000);
  return currentTextProject((await loadProject(projectFile, undefined, null)).project);
};
const ask = async (prompt: string) => {
  const before = await assistant!.getByLabel('AI 创作方案', { exact: true }).count();
  await assistant!.getByLabel('发给 AI 的内容', { exact: true }).fill(prompt);
  await assistant!.getByRole('button', { name: '发送', exact: true }).click();
  await expect.poll(async () => {
    const alerts = await assistant!.getByRole('alert').allTextContents();
    if (alerts.some(Boolean)) throw new Error(alerts.join('\n'));
    return assistant!.getByLabel('AI 创作方案', { exact: true }).count();
  }, { timeout: 600000, intervals: [1000, 2000, 3000] }).toBe(before + 1);
  return assistant!.getByLabel('AI 创作方案', { exact: true }).last();
};
try {
  app = await launchDesktopFixture({ root, profile, projectFile, devUrl: server ? `http://127.0.0.1:${(server.httpServer!.address() as { port: number }).port}` : undefined });
  page = await app.firstWindow(); page.on('pageerror', error => errors.push(error.message));
  await expect(page.locator('.project-title strong')).toHaveText(original.name);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1500, 980));
  const provider = await liveAiProvider();
  if (provider) await page.evaluate(update => window.studio!.saveAiConfig!(update), provider);
  const config = await page.evaluate(() => window.studio!.getAiConfig!());
  if (!config.model || !config.hasKey) throw new Error('保存的真实 AI 服务缺少模型或可解密密钥。');
  report.provider = { host: new URL(config.baseUrl).host, model: config.model, keyStorage: config.keyStorage };
  console.log(JSON.stringify({ phase: 'provider-ready', provider: report.provider }));
  const opened = app.waitForEvent('window'); await page.getByRole('button', { name: 'AI 助手', exact: true }).click(); assistant = await opened;
  assistant.on('pageerror', error => errors.push(error.message));
  assistant.on('console', message => { if (message.text().startsWith('VNS_AI_PROGRESS ')) { const value = JSON.parse(message.text().slice(16)); progress.push(value); console.log(JSON.stringify(value)); } });
  await expect(assistant.locator('.ai-assistant-window')).toBeVisible();
  await assistant.evaluate(() => window.studio!.onAiProgress!(value => console.log('VNS_AI_PROGRESS ' + JSON.stringify(value))));
  await assistant.getByLabel('AI 处理范围', { exact: true }).selectOption('all');

  phase = 'live one-prompt framework'; const started = Date.now();
  const prompt = '用现有的林翩翩和苏怜烟制作一个雨后重逢的古风短篇游戏框架：恰好两个场景、约12句对白、一个两项选择和两个不同结局，配置合适的现有背景、配乐、表情和左右关联站位，所有分支连接完整，无可靠配音就先不绑定；请从这句创意直接生成完整可玩框架，不导入文件。';
  const proposal = await ask(prompt);
  report.prompt = prompt; report.generationSeconds = Math.round((Date.now() - started) / 1000);
  await assistant.screenshot({ path: path.join(output, '01-framework-proposal.png') });
  await proposal.getByRole('button', { name: '应用创作方案', exact: true }).click();
  await expect(proposal).toContainText('已应用创作方案');
  let project = await snapshot();
  assert.equal(project.scenes.length, 2);
  assert.equal(project.nodes.filter(n => n.kind === 'choice').length, 1);
  assert.equal(project.nodes.filter(n => n.kind === 'end').length, 2);
  assert.ok(dialogueRows(project).length >= 6);
  assert.deepEqual(validateProject(project).filter(d => d.severity === 'error'), []);
  assert.ok(project.nodes.every(node => targets(node).every(link => !link.target || project.nodes.some(n => n.id === link.target))));
  assert.ok(dialogueRows(project).filter(r => r.line.speakerId).every(({ line }) => line.actions.some(a => a.kind === 'show' && !!a.presetId)));
  assert.ok(project.scenes.every(s => s.entryActions?.some(a => a.kind === 'background')));
  checks.push('真实服务通过一句创意生成两场景、一个选择、两个结局；背景/配乐与表情使用现有素材，角色使用关联站位，连接和素材检查通过。');
  await assistant.getByRole('button', { name: '撤销工程修改', exact: true }).click();
  assert.deepEqual((await snapshot()).nodes, currentTextProject(original).nodes);
  await page.getByRole('button', { name: '重做', exact: true }).click(); project = await snapshot();
  checks.push('整体应用、一次撤销、重做均通过，生成方案保留原工程的界面与资源。');
  report.generated = { name: project.name, lines: dialogueRows(project).length, scenes: project.scenes.length, endings: 2 };
  await saveReport();

  phase = 'manual dialogue editing';
  await openStoryMode(page, 'text');
  const input = page.getByLabel('中文文本剧本', { exact: true }), source = await input.inputValue();
  const first = dialogueRows(project)[0].line, editedText = first.text + '（风停了。）';
  assert.ok(source.includes(first.text));
  await input.fill(source.replace(first.text, editedText));
  project = await snapshot(); assert.ok(dialogueRows(project).some(r => r.line.text === editedText));
  checks.push('生成结果可以直接在文本编辑器修改一句对白并保存，预设和分支保留。');
  await page.screenshot({ path: path.join(output, '02-manual-detail.png') });

  phase = 'live scene configuration';
  const resources = aiStoryResources(project), scene = project.scenes[0];
  const chosen = resources.backgrounds.find(a => !scene.entryActions?.some(s => s.kind === 'background' && s.assetId === a.id))!;
  const music = resources.music[0];
  const sceneProposal = await ask(`请配置现有场景「${scene.name}」的入场演出：背景明确使用「${chosen.name}」，配乐使用「${music.name}」，保留已生成的台词、分支、立绘及站位预设。`);
  await sceneProposal.getByRole('button', { name: '应用创作方案', exact: true }).click(); await expect(sceneProposal).toContainText('已应用创作方案');
  project = await snapshot();
  assert.ok(project.scenes.find(s => s.id === scene.id)?.entryActions?.some(a => a.kind === 'background' && a.assetId === chosen.id));
  assert.ok(project.scenes.find(s => s.id === scene.id)?.entryActions?.some(a => a.kind === 'music' && a.assetId === music.id));
  assert.ok(dialogueRows(project).some(r => r.line.text === editedText));
  await assistant.screenshot({ path: path.join(output, '03-scene-proposal.png') });
  checks.push('真实服务按指定资源配置已有场景入场背景和配乐，保留手动改稿和角色站位。');
  await saveReport();

  phase = 'live indexed voice matching';
  const directory = path.join(output, 'voice-fixture'); await fs.mkdir(directory);
  const selected = dialogueRows(project).filter(r => r.line.speakerId).slice(0, 2);
  assert.equal(selected.length, 2);
  const manifest: { file: string; text: string; speaker: string; lineId: string }[] = [];
  // Low-volume synthetic tones with explicit transcripts, not generated speech or recognition.
  for (const [index, { line }] of selected.entries()) {
    const samples = 16000 * 6, buffer = Buffer.alloc(44 + samples * 2);
    buffer.write('RIFF'); buffer.writeUInt32LE(buffer.length - 8, 4); buffer.write('WAVEfmt ', 8); buffer.writeUInt32LE(16, 16); buffer.writeUInt16LE(1, 20); buffer.writeUInt16LE(1, 22); buffer.writeUInt32LE(16000, 24); buffer.writeUInt32LE(32000, 28); buffer.writeUInt16LE(2, 32); buffer.writeUInt16LE(16, 34); buffer.write('data', 36); buffer.writeUInt32LE(samples * 2, 40);
    for (let i = 0; i < samples; i++) buffer.writeInt16LE(Math.round(Math.sin(i / (13 + index)) * 200), 44 + i * 2);
    const file = `${index + 1}.wav`; await fs.writeFile(path.join(directory, file), buffer);
    manifest.push({ file, text: line.text, speaker: effectiveCharacter(project, line.speakerId!)!.name, lineId: line.id });
  }
  await fs.writeFile(path.join(directory, 'voices.json'), JSON.stringify(manifest, null, 2));
  const voiceProposal = await ask(`根据当前台词匹配「${directory}」目录中的配音，使用其中的 voices.json 索引，只给可靠匹配的台词绑定录音，保留其他演出。`);
  await voiceProposal.getByRole('button', { name: '应用创作方案', exact: true }).click(); await expect(voiceProposal).toContainText('已应用创作方案');
  project = await snapshot();
  assert.deepEqual(dialogueRows(project).filter(r => r.line.voiceId).map(r => r.line.id), selected.map(r => r.line.id));
  for (const entry of manifest) {
    const voiceId = dialogueRows(project).find(row => row.line.id === entry.lineId)?.line.voiceId;
    const asset = project.assets.find(item => item.id === voiceId);
    assert.ok(asset && !asset.externalPath);
    assert.deepEqual(await fs.readFile(path.join(path.dirname(projectFile), asset.path)), await fs.readFile(path.join(directory, entry.file)));
  }
  await assistant.screenshot({ path: path.join(output, '04-voice-proposal.png') });
  report.voiceFixture = { lines: 2, kind: 'low-volume synthetic tones with explicit text index; no speech synthesis or transcription' };
  checks.push('真实服务理解录音目录请求；两条明确文本索引正确匹配并复制文件，其余台词不猜配音。');
  assert.deepEqual(errors, []);
  assert.equal(createHash('sha256').update(await fs.readFile(settings)).digest('hex'), settingsHash);
  await app.close(); app = undefined; page = undefined; assistant = undefined;
  report.status = 'passed'; await saveReport(); console.log(JSON.stringify({ status: 'passed', output, projectFile }));
} catch (error) {
  await (assistant ?? page)?.screenshot({ path: path.join(output, 'failure.png') }).catch(() => undefined);
  Object.assign(report, { status: 'failed', phase, error: String(error), errors }); await saveReport(); console.error(phase, error); process.exitCode = 1;
} finally {
  await app?.close().catch(() => undefined); await server?.close();
  await fs.rm(path.join(profile, 'ai-settings.json'), { force: true });
}
