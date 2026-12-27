import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium, expect } from '@playwright/test';
import { build } from 'esbuild';
import { localChromiumOptions } from './helpers/local-chromium';

test('设计画布悬停保留框选依据，切换方案后丢弃旧剧情图的定位和预览请求', async context => {
  const bundle = await build({
    stdin: { loader: 'tsx', resolveDir: fileURLToPath(new URL('../src/renderer/', import.meta.url)), contents: `
      import { useRef, useState } from 'react';
      import { createRoot } from 'react-dom/client';
      import { createProject } from '../core/model';
      import { useUiDesignerFlow } from './UiDesignerFlow';
      import { useUiDesignerPreview } from './UiDesignerPreview';
      import { useUiDesignerProjection, useUiDesignerRows } from './UiDesignerProjection';

      const project = createProject('画布会话');
      const nodeId = project.nodes.find(node => node.kind === 'passage').id;
      const page = 'flowchart';
      const button = { id: 'button', kind: 'button', page, x: 0, y: 0, width: .2, height: .1, text: '悬停' };
      const component = {
        id: 'flow', kind: 'flowchart', page, x: 0, y: .2, width: 1, height: .8, text: '',
        list: { layout: 'flow', flowContent: { mode: 'custom', custom: { entries: [{ nodeId }] } } },
      };
      project.ui.components = [button, component];
      const selectPrimary = () => {};
      const changes = [];
      function Designer() {
        const [scheme, setScheme] = useState('base');
        const [attempted, setAttempted] = useState(false);
        const preview = useUiDesignerPreview({ project, page, persistent: false });
        const design = useUiDesignerProjection({
          project, pageId: 'ui:flowchart', components: project.ui.components, preview, selectedId: component.id, selectPrimary, advanced: false,
        });
        const initial = useRef(design.designComponents);
        const rows = useUiDesignerRows(project, design, changes);
        const flow = useUiDesignerFlow({
          project, component, viewKey: JSON.stringify([project.id, 'ui:flowchart', scheme]), editScope: { page },
          commit: () => { throw new Error('预览不应提交工程修改'); },
        });
        const previous = useRef(flow.editing);
        function locate(editing) {
          editing.select(nodeId, true);
          editing.setPreview({ mode: 'current', currentId: nodeId });
        }
        return <section data-scheme={scheme} data-attempted={attempted} data-stable={initial.current === design.designComponents}
          data-target={flow.editing.inspector.kind} data-preview={flow.editing.preview.mode} data-located={!!flow.editing.locate}>
          <button {...design.hoverHandlers(button)} data-state={rows.find(row => row.component.id === button.id).state}>悬停</button>
          <button onClick={() => locate(flow.editing)}>定位节点</button>
          <button onClick={() => setScheme(scheme === 'base' ? 'other' : 'base')}>切换方案</button>
          <button onClick={() => { locate(previous.current); setAttempted(true); }}>触发旧请求</button>
        </section>;
      }
      createRoot(document.getElementById('fixture')).render(<Designer />);
    ` },
    bundle: true, write: false, outfile: 'ui-designer-session.js', platform: 'browser', format: 'esm', jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"' },
  });
  const browser = await chromium.launch(localChromiumOptions(chromium.executablePath()));
  context.after(() => browser.close());
  const page = await browser.newPage({ offline: true });
  await page.route('https://ui-designer.test/', route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<main id="fixture"></main>' }));
  await page.goto('https://ui-designer.test/');
  await page.addScriptTag({ type: 'module', content: bundle.outputFiles.find(file => file.path.endsWith('.js'))!.text });
  const canvas = page.locator('#fixture section');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('悬停').hover();
  await expect(button('悬停')).toHaveAttribute('data-state', 'hover');
  await expect(canvas).toHaveAttribute('data-stable', 'true');
  await button('定位节点').click();
  await expect(button('定位节点')).toBeFocused();
  await expect(canvas).toHaveAttribute('data-target', 'node');
  await expect(canvas).toHaveAttribute('data-located', 'true');
  await expect(canvas).toHaveAttribute('data-preview', 'current');
  await button('切换方案').click();
  await expect(canvas).toHaveAttribute('data-scheme', 'other');
  await button('触发旧请求').click();
  await expect(canvas).toHaveAttribute('data-attempted', 'true');
  await expect(canvas).toHaveAttribute('data-target', 'map');
  await expect(canvas).toHaveAttribute('data-located', 'false');
  await expect(canvas).toHaveAttribute('data-preview', 'all');
  await button('切换方案').click();
  await expect(canvas).toHaveAttribute('data-scheme', 'base');
  await expect(canvas).toHaveAttribute('data-target', 'map');
  await expect(canvas).toHaveAttribute('data-preview', 'all');
});
