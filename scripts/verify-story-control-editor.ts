import assert from 'node:assert/strict';
import { expect, type Page } from '@playwright/test';
import { createProject } from '../src/core/model';
import { applyTextScript } from '../src/core/text-script';
import { validateProject } from '../src/core/validate';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { openStoryMode } from './lib/story-workspace';

const initial = '# 章节：分支验收\n# 小章节：庭院\n# 段落：开始\n旁白：准备出发。\n@返回标题界面';
const script = [
  '# 章节：分支验收', '# 小章节：庭院', '# 段落：开始',
  '@剧本调用：商店',
  '@条件：好感度 >= 20', '@满足：{', '  旁白：你记得我。', '}', '@不满足：{', '  旁白：初次见面。', '}',
  'switch (任务状态) {', '  case "已完成": {', '    旁白：任务已经完成。', '  }', '  default: {', '    @设置：好感度 += 1', '  }', '}',
  'if (持有钥匙 == 是) {', '  @剧本跳转：出口', '} else {', '  旁白：还需要寻找钥匙。', '}',
  '@剧本跳转：出口', '# 段落：商店', '店主：欢迎光临。', '# 段落：出口', '旁白：离开庭院。', '@返回标题界面',
].join('\n');
const input = (page: Page) => page.getByRole('textbox', { name: '中文文本剧本', exact: true });
async function newLine(page: Page) {
  await input(page).press('Control+End'); await input(page).press('Escape'); await input(page).press('Enter');
}
async function cursor(page: Page, needle: string, delta = needle.length) {
  await input(page).evaluate((field: HTMLTextAreaElement, { needle, delta }) => {
    const at = field.value.indexOf(needle); if (at < 0) throw new Error('缺少文本：' + needle);
    field.focus(); field.setSelectionRange(at + delta, at + delta);
    field.scrollTop = Math.max(0, (field.value.slice(0, at).split('\n').length - 3) * parseFloat(getComputedStyle(field).lineHeight));
    field.dispatchEvent(new Event('scroll')); field.dispatchEvent(new Event('select', { bubbles: true }));
  }, { needle, delta });
}

await runDesktopAcceptance({ label: '剧本调用与结构补全', artifactFolder: 'story-control-flow-2026-12-04', modules: {
  authoring: {
    fixture: () => {
      const project = createProject('分支编辑验收');
      project.variables = [
        { id: 'qa_affinity', name: '好感度', type: 'number', initial: 20, persistent: false },
        { id: 'qa_task', name: '任务状态', type: 'string', initial: '未开始', persistent: false, setting: { options: ['未开始', '已完成'] } },
        { id: 'qa_key', name: '持有钥匙', type: 'boolean', initial: false, persistent: false },
      ];
      const parsed = applyTextScript(project, initial); assert.deepEqual(parsed.issues.filter(issue => issue.severity === 'error'), []);
      return parsed.project;
    },
    run: async context => {
      let page = context.page;
      let expectedSource = script;
      let editedNodeId: string | undefined;
      let editedLineId: string | undefined;
      await openStoryMode(page, 'text');
      await context.check('斜杠菜单双列，方向键按实际行列移动，三个剧本指令名称清楚', async () => {
        await newLine(page); await page.keyboard.type('/');
        const panel = page.getByRole('dialog', { name: '中文指令面板', exact: true });
        await expect(panel).toBeVisible(); await context.assertPopoverFits('斜杠双列指令菜单', panel);
        const items = panel.locator('[data-node-picker-item]'), rectangles = await items.evaluateAll(elements => elements.slice(0, 4).map(element => { const bounds = element.getBoundingClientRect(); return { x: bounds.x, y: bounds.y, width: bounds.width }; }));
        assert.equal(rectangles.length, 4); assert.ok(Math.abs(rectangles[0].y - rectangles[1].y) < 2); assert.ok(rectangles[1].x > rectangles[0].x); assert.ok(rectangles[2].y > rectangles[0].y);
        await expect(panel.getByRole('button', { name: /剧本调用返回/ })).toHaveCount(1);
        const search = panel.getByRole('textbox', { name: '筛选中文指令', exact: true });
        const ids = await items.evaluateAll(elements => elements.slice(0, 4).map(element => element.getAttribute('data-node-picker-item')));
        await search.press('ArrowRight'); await expect(panel.locator('[data-active=true]')).toHaveAttribute('data-node-picker-item', ids[1]!);
        await search.press('ArrowDown'); await expect(panel.locator('[data-active=true]')).toHaveAttribute('data-node-picker-item', ids[3]!);
        await context.capture('01-dark-two-column-commands');
        await search.press('Escape'); await input(page).fill(initial);
      });
      await context.check('条件补全一次插入完整块，参数比较和值逐步补全且一次撤销', async () => {
        await newLine(page); await page.keyboard.type('@tj');
        await page.getByRole('option').filter({ has: page.locator('strong', { hasText: /^条件$/ }) }).click();
        assert.ok((await input(page).inputValue()).includes('@满足：{\n  \n}\n@不满足：{'));
        await expect.poll(() => input(page).evaluate((field: HTMLTextAreaElement) => field.value.slice(field.selectionStart - 4, field.selectionStart))).toBe('@条件：');
        await page.keyboard.type('hgd');
        await page.getByRole('option').filter({ has: page.locator('strong', { hasText: /^好感度$/ }) }).click();
        await page.getByRole('option').filter({ has: page.locator('strong', { hasText: /^>=$/ }) }).click();
        await page.getByRole('option').filter({ has: page.locator('strong', { hasText: /^20$/ }) }).click();
        await input(page).press('Escape');
        assert.ok((await input(page).inputValue()).includes('@条件：好感度 >= 20'));
        await context.capture('02-condition-template');
        await input(page).fill(initial); await newLine(page); await page.keyboard.type('@分支');
        const before = await input(page).inputValue(); await page.getByRole('option').filter({ has: page.locator('strong', { hasText: /^分支$/ }) }).click();
        assert.ok((await input(page).inputValue()).includes('@其他：{'));
        await input(page).press('Control+z'); await expect(input(page)).toHaveValue(before); await input(page).press('Control+y');
        assert.ok((await input(page).inputValue()).includes('@情况："值"'));
        await input(page).fill(initial);
      });
      await context.check('单指令分支补全保留满足前缀，英语块与中文块同样编辑', async () => {
        await input(page).fill(initial + '\n@条件：好感度 > 0\n@满足：@');
        await page.keyboard.type('jbtz');
        await page.getByRole('option').filter({ has: page.locator('strong', { hasText: /^剧本跳转$/ }) }).click();
        assert.ok((await input(page).inputValue()).includes('@满足：@剧本跳转：'));
        await input(page).fill(script);
        await expect(page.locator('.story-text-draft-note')).toHaveAttribute('data-has-errors', 'false');
        await cursor(page, 'if (持有钥匙 == 是) {'); await input(page).press('Escape');
        await context.capture('03-code-and-chinese-blocks');
      });
      await context.check('块内换行保留缩进，双主题窄窗口命令菜单无横向溢出', async () => {
        const before = await input(page).inputValue();
        await cursor(page, 'if (持有钥匙 == 是) {'); await input(page).press('Escape'); await input(page).press('Enter');
        assert.ok((await input(page).inputValue()).includes('if (持有钥匙 == 是) {\n  \n'));
        await input(page).press('Control+z'); await expect(input(page)).toHaveValue(before);
        await context.setWindowWidth(1052);
        for (const theme of ['codexDark', 'codexLight'] as const) {
          await context.setTheme(theme); await newLine(page); await page.keyboard.type('/');
          const panel = page.getByRole('dialog', { name: '中文指令面板', exact: true }); await expect(panel).toBeVisible();
          await context.assertPopoverFits(theme + '双列菜单', panel);
          const overflow = await panel.evaluate(element => element.scrollWidth - element.clientWidth); assert.ok(overflow <= 1);
          await context.capture('04-' + theme + '-narrow-menu');
          await panel.getByRole('textbox', { name: '筛选中文指令', exact: true }).press('Escape'); await input(page).fill(before);
        }
        await context.restoreWidth();
      });
      await context.check('流程图分支段落真实改词后，文本只改变该台词并完整保留结构块', async () => {
        const before = await input(page).inputValue();
        assert.ok(before.includes('旁白：你记得我。'));
        await input(page).press('Escape');
        await page.getByRole('group', { name: '剧本编辑模式', exact: true }).getByRole('button', { name: '流程编辑', exact: true }).click();
        const flow = page.getByRole('region', { name: '剧本流程编辑', exact: true });
        await expect(flow).toBeVisible();
        const directory = page.getByRole('complementary', { name: '剧情目录', exact: true });
        if (!await directory.isVisible()) await page.getByRole('button', { name: '展开剧情目录', exact: true }).click();
        await directory.getByRole('textbox', { name: '搜索剧情目录', exact: true }).fill('你记得我。');
        const result = directory.locator('.story-search-result').filter({ hasText: '你记得我。' });
        await expect(result).toHaveCount(1); await result.click();
        const canvas = flow.getByRole('region', { name: '流程图', exact: true });
        const branchIdentity = () => canvas.getByRole('textbox', { name: '段落台词', exact: true }).evaluateAll(fields => {
          const field = fields.find(element => (element as HTMLTextAreaElement).value.includes('旁白：你记得我。'));
          return field?.closest('.react-flow__node')?.getAttribute('data-id') ?? null;
        });
        await expect.poll(branchIdentity).not.toBeNull(); editedNodeId = (await branchIdentity())!;
        const card = canvas.locator(`.react-flow__node[data-id="${editedNodeId}"]`);
        await card.getByRole('button', { name: '编辑段落台词', exact: true }).click();
        const passage = card.getByRole('textbox', { name: '段落台词', exact: true });
        editedLineId = (await passage.getAttribute('data-active-line-id')) ?? undefined;
        assert.ok(editedLineId, '选中分支台词后应具有稳定行身份');
        const cardBefore = await passage.inputValue();
        await passage.fill(cardBefore.replace('你记得我。', '你还记得我。'));
        await expect(passage).toHaveValue(cardBefore.replace('你记得我。', '你还记得我。'));
        await passage.press('Escape');
        await context.capture('05-flow-branch-edited');
        await page.getByRole('group', { name: '剧本编辑模式', exact: true }).getByRole('button', { name: '文本编辑', exact: true }).click();
        expectedSource = before.replace('你记得我。', '你还记得我。');
        await expect(input(page)).toHaveValue(expectedSource);
        await expect(page.locator('.story-text-draft-note')).toHaveAttribute('data-has-errors', 'false');
        for (const structure of ['@满足：{', '@不满足：{', 'switch (任务状态)', 'if (持有钥匙 == 是)', '} else {']) assert.ok(expectedSource.includes(structure));
        context.evidence.flowEdit = { nodeId: editedNodeId, lineId: editedLineId, before: '你记得我。', after: '你还记得我。', otherVisibleSourceUnchanged: true };
      });
      await context.check('结构化分支、调用范围保存重开并保留文本与稳定身份', async () => {
        await input(page).press('Escape'); await expect(input(page)).toHaveValue(expectedSource);
        const saved = await context.save();
        assert.deepEqual(validateProject(saved), []);
        assert.ok(saved.scriptText?.content.includes('switch (任务状态'));
        assert.ok(saved.nodes.some(node => node.kind === 'condition'));
        const call = saved.nodes.find(node => node.kind === 'call');
        const shop = saved.nodes.find(node => node.name === '商店');
        assert.ok(call?.kind === 'call' && call.target && shop);
        assert.deepEqual(call.callScope, { kind: 'passage', id: shop.id });
        const edited = saved.nodes.find(node => node.id === editedNodeId);
        assert.ok(edited?.kind === 'passage');
        assert.equal(edited.lines.find(line => line.id === editedLineId)?.text, '你还记得我。');
        await context.reopen(); page = context.page; await openStoryMode(page, 'text');
        const reopened = await context.read(); assert.deepEqual(reopened.nodes, saved.nodes); assert.deepEqual(reopened.scriptText, saved.scriptText);
        await expect(input(page)).toHaveValue(expectedSource);
        await expect(page.locator('.story-text-draft-note')).toHaveAttribute('data-has-errors', 'false');
        await expect(page.getByTitle('查看检查结果、定位问题或查看运行日志')).toHaveText('检查通过');
        await cursor(page, '@条件：好感度'); await input(page).press('Escape'); await context.capture('06-reopened-branches');
        context.evidence.saved = { nodes: saved.nodes.length, conditions: saved.nodes.filter(node => node.kind === 'condition').length, calls: saved.nodes.filter(node => node.kind === 'call').length, callScope: call.callScope, format: saved.schemaVersion };
      });
    },
  },
} });
