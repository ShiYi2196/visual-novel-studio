import { existsSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium, expect } from '@playwright/test';
import { build } from 'esbuild';

test('事件图的动画选择与拖动不切页；编辑交给父设计器并保留返回位置', async context => {
  const bundle = await build({
    stdin: { resolveDir: fileURLToPath(new URL('../src/renderer/', import.meta.url)), loader: 'tsx', contents: `
      import { useState } from 'react';
      import { createRoot } from 'react-dom/client';
      import '@xyflow/react/dist/style.css';
      import { createProject } from '../core/model';
      import { blueprintNodeDefaults, createBlueprintGraph } from '../core/blueprint';
      import { canvasLocation } from './blueprint-navigation';
      import { createUiAuthoringSession } from './ui-authoring-session';
      import { UiLogicEditor } from './UiLogicEditor';
      const original = createProject(), session = createUiAuthoringSession();
      const graph = { ...createBlueprintGraph('ui', '页面事件'), id: 'events', uiPageId: 'ui:main', uiInstanceId: 'base' };
      const play = { ...blueprintNodeDefaults('playUiAnimation', 1), id: 'play', name: '播放淡入', x: 370 };
      play.properties.animationId = 'fade'; graph.nodes.push(play); original.blueprints = [graph];
      original.ui.animations = [{ id: 'fade', name: '标题淡入', pageId: 'ui:main', duration: 1, tracks: [] }];
      session.graphId = graph.id;
      session.graphs.set(graph.id, canvasLocation(graph, [play.id], [], { x: 24, y: 18, zoom: .8 }, { open: true, tab: 'node' }));
      function Host() {
        const [project, setProject] = useState(original), [destination, setDestination] = useState();
        if (destination) return <section aria-label="设计器宿主" data-target={destination.id} data-origin={destination.nodeId ?? ''}>
          <button onClick={() => setDestination(undefined)}>返回事件图</button></section>;
        return <UiLogicEditor session={session} project={project} pageId={graph.uiPageId} components={project.ui.components} assetUrl={()=>''} onComponentSelect={()=>{}}
          commit={(_label, change)=>{ const next=structuredClone(project); change(next); setProject(next); return true; }}
          onOpenPageAnimation={(id,nodeId)=>setDestination({id,nodeId})} onOpenAnimationPresets={()=>setDestination({id:'presets'})}/>;
      }
      createRoot(document.getElementById('fixture')).render(<Host/>);
    ` }, bundle: true, write: false, outfile: 'ui-event-navigation.js', platform: 'browser', format: 'iife', jsx: 'automatic', logLevel: 'silent', define: { 'process.env.NODE_ENV': '"production"' },
  });
  const browser = await chromium.launch(existsSync(chromium.executablePath()) ? { executablePath: chromium.executablePath() } : process.platform === 'win32' ? { channel: 'msedge' } : {});
  context.after(() => browser.close());
  const page = await browser.newPage({ offline: true, viewport: { width: 1500, height: 900 } });
  page.setDefaultTimeout(10_000);
  await page.route('https://event-animation.test/', route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<main id="fixture"></main>' }));
  await page.goto('https://event-animation.test/');
  await page.addStyleTag({ content: bundle.outputFiles.find(file => file.path.endsWith('.css'))!.text + '\n#fixture .ui-event-workspace{height:620px} .flow-container{height:500px;width:100%;position:relative}' });
  await page.addScriptTag({ content: bundle.outputFiles.find(file => file.path.endsWith('.js'))!.text });
  const host = page.getByRole('region', { name: '设计器宿主' }), play = page.locator('.react-flow__node[data-id="play"]');
  const animation = page.getByRole('button', { name: '标题淡入', exact: true }), viewport = page.locator('.react-flow__viewport');
  const back = () => host.getByRole('button', { name: '返回事件图' }).click();
  const camera = () => viewport.evaluate(element => {
    const matrix = new DOMMatrixReadOnly(getComputedStyle(element).transform);
    return [matrix.e, matrix.f, matrix.a].map(value => Number(value.toFixed(5)));
  });
  await expect(play).toHaveClass(/\bselected\b/);
  await expect.poll(camera).toEqual([24, 18, .8]);
  await animation.click(); await expect(animation).toHaveAttribute('aria-pressed', 'true'); await expect(host).toHaveCount(0);
  const transfer = await animation.evaluate(element => {
    const dataTransfer = new DataTransfer(); element.dispatchEvent(new DragEvent('dragstart', { dataTransfer, bubbles: true }));
    return dataTransfer.getData('application/vns-ui-animation');
  });
  expect(transfer).toBe('fade'); await expect(host).toHaveCount(0);
  await animation.dblclick(); await expect(host).toHaveAttribute('data-target', 'fade'); await expect(host).toHaveAttribute('data-origin', '');
  await back(); await expect(animation).toHaveAttribute('aria-pressed', 'true'); await expect(play).toHaveClass(/\bselected\b/);
  await expect.poll(camera).toEqual([24, 18, .8]);
  await play.locator('.graph-node-title').getByText('播放淡入', { exact: true }).dblclick(); await expect(host).toHaveAttribute('data-target', 'fade'); await expect(host).toHaveAttribute('data-origin', 'play');
  await back(); await expect(play).toHaveClass(/\bselected\b/);
  await page.getByRole('button', { name: '在设计器浏览预设' }).click(); await expect(host).toHaveAttribute('data-target', 'presets');
  await back(); await page.getByRole('button', { name: '＋ 新建动画', exact: true }).click();
  await expect(host).toHaveAttribute('data-target', /^ui_animation_/);
  await back(); await expect(page.getByRole('button', { name: '界面动画', exact: true })).toHaveAttribute('aria-pressed', 'true');
});
