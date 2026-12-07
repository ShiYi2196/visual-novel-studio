import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { maxTimedGifBytes, timedGifFrame, type GifClock } from '../core/timed-gif';
import type { GifWorkerReply } from './timed-gif-worker';

export function useTimedGif(source: string | undefined, seconds: number, needsUrl: boolean, playing: boolean) {
  const worker = useRef<Worker>(undefined), wanted = useRef(-1);
  const canvas = useRef<HTMLCanvasElement>(null), advancing = useRef(playing); advancing.current = playing;
  const [clock, setClock] = useState<{ source: string; clock: GifClock }>();
  const [frame, setFrame] = useState<{ source: string; url?: string; index: number }>();
  const [problem, setProblem] = useState<{ source: string; message: string }>();
  useEffect(() => {
    if (!source) return;
    const abort = new AbortController();
    const fail = (message: string) => { if (!abort.signal.aborted) setProblem({ source, message }); };
    const receive = ({ data }: MessageEvent<GifWorkerReply>) => {
      if (abort.signal.aborted) return;
      if ('clock' in data) setClock({ source, clock: data.clock });
      else if ('error' in data) fail(data.error);
      else if ('bitmap' in data) {
        try {
          const surface = canvas.current;
          if (!surface || data.index !== wanted.current && !advancing.current) return;
          if (surface.width !== data.bitmap.width) surface.width = data.bitmap.width;
          if (surface.height !== data.bitmap.height) surface.height = data.bitmap.height;
          surface.getContext('bitmaprenderer')!.transferFromImageBitmap(data.bitmap);
          setFrame({ source, index: data.index });
        } finally { data.bitmap.close(); }
      } else if (data.index === wanted.current || advancing.current) setFrame({ source, url: URL.createObjectURL(data.blob), index: data.index });
    };
    setClock(undefined); setFrame(undefined); setProblem(undefined);
    void (async () => {
      const { default: GifWorker } = await import('./timed-gif-worker?worker&inline'); abort.signal.throwIfAborted();
      const task = new GifWorker(); worker.current = task; task.onmessage = receive; task.onerror = event => fail(event.message);
      const response = await fetch(source, { signal: abort.signal });
      if (!response.ok) throw Error(`无法读取 GIF（${response.status}）。`);
      if (Number(response.headers.get('Content-Length')) > maxTimedGifBytes) throw Error('GIF 超过 128 MiB。');
      const bytes = await response.arrayBuffer(); abort.signal.throwIfAborted(); task.postMessage({ bytes, needsUrl }, [bytes]);
    })().catch(error => fail(String(error)));
    return () => { abort.abort(); worker.current?.terminate(); worker.current = undefined; wanted.current = -1; };
  }, [source, needsUrl]);
  const index = source && clock?.source === source ? timedGifFrame(clock.clock, seconds) : -1;
  useLayoutEffect(() => { wanted.current = index; if (index >= 0) worker.current?.postMessage(index); }, [source, index, clock]);
  useEffect(() => () => { if (frame?.url) URL.revokeObjectURL(frame.url); }, [frame]);
  return { canvas, frame: source && frame?.source === source ? frame : undefined, error: source && problem?.source === source ? problem.message : undefined };
}
