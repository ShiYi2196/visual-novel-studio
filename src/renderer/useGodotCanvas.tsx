import { useLayoutEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { supportsCanvasPage, type GodotCanvasFrame, type GodotCanvasPageFrame, type GodotCanvasPageRequest } from '../core/godot-canvas';
import type { Project, UiButtonState } from '../core/model';
import type { UiHierarchyRow } from '../core/ui-hierarchy';
import type { UiRectChange } from '../core/ui-arrange';
import { watchUiDesignColors } from './UiDesignColorPreview';

interface Sample {
  pageId: string;
  project: Project;
  changes: readonly UiRectChange[];
  states: Record<string, UiButtonState>;
  preview?: GodotCanvasPageRequest['preview'];
}

/** 在途帧只保留一份；持续拖动时允许显示本页刚完成的帧，随后立即绘制最新位置。 */
export function canvasQueue(session: Promise<string>, render: (request: GodotCanvasPageRequest) => Promise<GodotCanvasFrame>,
  paint: (frame: GodotCanvasPageFrame, time?: number) => void, fail: (error: unknown) => void) {
  let closed = false, busy = false, revision = 0, pageVersion = 0;
  let latest: Sample | undefined, pending: Sample | undefined, sent: Project | undefined;
  let animation: ReturnType<typeof setTimeout> | undefined;
  let direction = 0;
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
        let frame: GodotCanvasFrame;
        try {
          frame = await render({ ...stamp, changes: sample.changes, states: sample.states, preview: sample.preview,
            project: sample.project === sent ? undefined : sample.project });
        } catch (error) {
          // 离开出错的页面后继续绘制最新请求。失败的请求可能尚未装入工程。
          sent = undefined;
          if (version !== pageVersion) continue;
          throw error;
        }
        sent = sample.project;
        if (closed || version !== pageVersion) continue;
        if (frame.kind === 'story' || frame.sessionId !== sessionId || frame.pageId !== sample.pageId || frame.revision !== revision
          || frame.width !== sample.project.width || frame.height !== sample.project.height || frame.pixels.byteLength !== frame.width * frame.height * 4) {
          throw new Error('Godot 画布帧与当前页面不匹配。');
        }
        paint(frame, sample.preview?.motion?.time);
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
      if (closed) return;
      if (latest?.pageId !== sample.pageId || latest.project !== sample.project) {
        direction = 0;
        pageVersion++;
      } else {
        if (latest.changes === sample.changes && JSON.stringify(latest.states) === JSON.stringify(sample.states)
          && JSON.stringify(latest.preview) === JSON.stringify(sample.preview)) return;
        const before = latest.preview?.motion?.time, after = sample.preview?.motion?.time;
        if (before !== undefined && after !== undefined && before !== after) {
          const next = Math.sign(after - before);
          if (direction && direction !== next) pageVersion++;
          direction = next;
        }
      }
      stopAnimation();
      latest = pending = sample;
      if (!busy) void flush();
    },
    close() { closed = true; stopAnimation(); pending = latest = sent = undefined; },
  };
}

export function useGodotCanvas(project: Project, pageId: string | undefined, rows: readonly UiHierarchyRow[],
  changes: readonly UiRectChange[], preview: GodotCanvasPageRequest['preview']) {
  const [painted, setPainted] = useState<string>();
  const [error, setError] = useState('');
  const surface = useRef<HTMLCanvasElement>(null);
  const queue = useRef<ReturnType<typeof canvasQueue> | undefined>(undefined);
  const bridge = typeof window !== 'undefined' ? window.studio : undefined;
  const available = !!(pageId && bridge?.startGodotCanvas && bridge.renderGodotCanvas && bridge.stopGodotCanvas
    && supportsCanvasPage(rows.map(row => row.component), pageId));
  const active = available && !error;
  const ready = active && painted === pageId;
  useLayoutEffect(() => {
    setPainted(undefined);
    setError('');
  }, [available, project.id, project.ui.activeInstanceId, pageId]);
  useLayoutEffect(() => {
    setPainted(undefined);
    if (!active) return;
    // 同一轮布局中被替换的视图无需占用预热进程。
    const session: Promise<string> = Promise.resolve().then(() => queue.current === current ? bridge!.startGodotCanvas!() : '');
    const current = canvasQueue(session, request => bridge!.renderGodotCanvas!(request), (frame, time) => {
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
      if (time !== undefined) canvas.dataset.time = String(time);
      else delete canvas.dataset.time;
      setPainted(frame.pageId);
    }, reason => setError(reason instanceof Error && reason.message ? reason.message : 'Godot 画布启动失败。'));
    queue.current = current;
    return () => {
      current.close();
      queue.current = undefined;
      void session.then(id => id ? bridge!.stopGodotCanvas!(id) : undefined).catch(() => undefined);
    };
  }, [active, project.id]);
  useLayoutEffect(() => {
    if (!active || !pageId) return;
    const states = Object.fromEntries(rows.filter(row => row.component.kind === 'button' && row.state !== 'idle')
      .map(row => [row.component.id, row.state]));
    return watchUiDesignColors(project, rows, colors => {
      queue.current?.push({ project, pageId, changes, states, preview: colors ? { ...preview, colors } : preview });
    });
  }, [active, project, pageId, changes, rows, preview]);
  return {
    ready,
    retry: available && error && <button type="button" className="small-button" aria-label="重试 Godot"
      title={'已切换到编辑器预览。' + error + '\n点击重试 Godot 画布'} onClick={() => setError('')}>
      <RefreshCw size={13} /><span>重试 Godot</span>
    </button>,
    surface: active && <canvas ref={surface} className="ui-godot-canvas" hidden={!ready} aria-hidden="true" />,
  };
}
