import { useLayoutEffect, useRef, useState } from 'react';
import { supportsCanvasPage, type GodotCanvasFrame, type GodotCanvasPageFrame, type GodotCanvasPageRequest } from '../core/godot-canvas';
import type { Project, UiButtonState } from '../core/model';
import type { UiHierarchyRow } from '../core/ui-hierarchy';
import type { UiRectChange } from '../core/ui-arrange';
import { uiPageComponents } from '../core/ui-logic';

interface Sample {
  pageId: string;
  project: Project;
  changes: readonly UiRectChange[];
  states: Record<string, UiButtonState>;
  preview?: GodotCanvasPageRequest['preview'];
}

/** 在途帧只保留一份；持续拖动时允许显示本页刚完成的帧，随后立即绘制最新位置。 */
export function canvasQueue(session: Promise<string>, render: (request: GodotCanvasPageRequest) => Promise<GodotCanvasFrame>,
  paint: (frame: GodotCanvasPageFrame) => void, fail: (error: unknown) => void) {
  let closed = false, busy = false, revision = 0, pageVersion = 0;
  let latest: Sample | undefined, pending: Sample | undefined, sent: Project | undefined;
  let animation: ReturnType<typeof setTimeout> | undefined;
  function stopAnimation() {
    clearTimeout(animation);
    animation = undefined;
  }
  async function flush() {
    busy = true;
    try {
      const sessionId = await session;
      while (!closed && pending) {
        const sample = pending, version = pageVersion;
        pending = undefined;
        const stamp = { sessionId, pageId: sample.pageId, revision: ++revision };
        const frame = await render({ ...stamp, changes: sample.changes, states: sample.states, preview: sample.preview,
          project: sample.project === sent ? undefined : sample.project });
        sent = sample.project;
        if (closed || version !== pageVersion) continue;
        if (frame.kind === 'story' || frame.sessionId !== sessionId || frame.pageId !== sample.pageId || frame.revision !== revision) {
          throw new Error('Godot 画布帧与当前页面不匹配。');
        }
        paint(frame);
        // 实时编辑优先。没有新的编辑样本时，以最多 24 帧每秒拉取下一张媒体画面。
        if (frame.animated && !pending) {
          animation = setTimeout(() => {
            animation = undefined;
            pending = latest;
            void flush();
          }, 1000 / 24);
        }
      }
    } catch (error) {
      if (!closed) fail(error);
    } finally { busy = false; }
  }
  return {
    push(sample: Sample) {
      if (latest?.pageId !== sample.pageId) pageVersion++;
      else if (latest.project === sample.project && latest.changes === sample.changes
        && JSON.stringify(latest.states) === JSON.stringify(sample.states)
        && JSON.stringify(latest.preview) === JSON.stringify(sample.preview)) return;
      stopAnimation();
      latest = pending = sample;
      if (!busy) void flush();
    },
    close() { closed = true; stopAnimation(); pending = latest = sent = undefined; },
  };
}

export function useGodotCanvas(project: Project, pageId: string | undefined, rows: readonly UiHierarchyRow[],
  changes: readonly UiRectChange[], preview: GodotCanvasPageRequest['preview']) {
  const [enabled, setEnabled] = useState(false);
  const [painted, setPainted] = useState<string>();
  const [error, setError] = useState('');
  const surface = useRef<HTMLCanvasElement>(null);
  const queue = useRef<ReturnType<typeof canvasQueue> | undefined>(undefined);
  const available = !!(pageId && window.studio?.startGodotCanvas && supportsCanvasPage(uiPageComponents(project, pageId), pageId));
  const active = available && enabled;
  const ready = active && painted === pageId;
  useLayoutEffect(() => {
    setPainted(undefined);
    if (!active) return;
    const bridge = window.studio!;
    const session = bridge.startGodotCanvas!();
    const current = canvasQueue(session, request => bridge.renderGodotCanvas!(request), frame => {
      const canvas = surface.current;
      const context = canvas?.getContext('2d', { alpha: true });
      if (!canvas || !context) throw new Error('当前设备无法显示 Godot 画布。');
      if (canvas.width !== frame.width) canvas.width = frame.width;
      if (canvas.height !== frame.height) canvas.height = frame.height;
      const pixels = new Uint8ClampedArray(frame.pixels.buffer as ArrayBuffer, frame.pixels.byteOffset, frame.pixels.byteLength);
      context.putImageData(new ImageData(pixels, frame.width, frame.height), 0, 0);
      canvas.dataset.revision = String(frame.revision);
      canvas.dataset.processId = String(frame.processId);
      canvas.dataset.pageId = frame.pageId;
      canvas.dataset.mounted = String(frame.mounted);
      canvas.dataset.updated = String(frame.updated);
      canvas.dataset.animated = String(frame.animated === true);
      setPainted(frame.pageId);
    }, reason => {
      setError(reason instanceof Error ? reason.message : 'Godot 画布启动失败。');
      setEnabled(false);
    });
    queue.current = current;
    return () => {
      current.close();
      queue.current = undefined;
      void session.then(id => bridge.stopGodotCanvas!(id)).catch(() => undefined);
    };
  }, [active, project.id]);
  useLayoutEffect(() => { setPainted(undefined); setError(''); }, [pageId]);
  useLayoutEffect(() => {
    if (!active || !pageId) return;
    const states = Object.fromEntries(rows.filter(row => row.component.kind === 'button' && row.state !== 'idle')
      .map(row => [row.component.id, row.state]));
    queue.current?.push({ project, pageId, changes, states, preview });
  }, [active, project, pageId, changes, rows, preview]);
  return {
    ready,
    button: available && <button type="button" className="ui-godot-toggle" aria-label="Godot 画布" aria-pressed={active}
      title={error || (active ? '切回设计画布' : '使用 Godot 绘制当前页面')}
      onClick={() => { setError(''); setEnabled(!enabled); }}>{active && !ready ? '启动中…' : error ? '重试 Godot' : 'Godot'}</button>,
    surface: active && <canvas ref={surface} className="ui-godot-canvas" hidden={!ready} aria-hidden="true" />,
  };
}
