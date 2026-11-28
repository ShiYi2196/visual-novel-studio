import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { chapterRippleShader } from '../core/chapter-ripple';
import { rippleNeedsConservativeSize, rippleOutputSize, type RippleDisplaySize } from './chapter-ripple-size';

function linearTransform(element: Element) {
  const style = (element as HTMLElement | SVGElement).style;
  return [element.getAttribute('transform'), style.transform, style.rotate, style.scale, style.perspective, style.zoom].join('|').replace(/translate(?:[xyz]|3d)?\([^)]*\)/gi, '');
}

/** One shared shader keeps the authoring preview and exported game in sync. */
export function ChapterRipple({ source, seconds, strength, speed, fit = 'cover', fitBeforeRipple = false, alignY = .5, playing = false }: { source: string; seconds: number; strength: number; speed: number; fit?: 'cover' | 'contain' | 'stretch'; fitBeforeRipple?: boolean; alignY?: number; playing?: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null), draw = useRef<(() => void) | undefined>(undefined);
  const values = useRef({ seconds, strength, speed, playing }); values.current = { seconds, strength, speed, playing };
  const [ready, setReady] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const surface = canvas.current;
    if (!surface) return;
    setReady(false);
    const gl = surface.getContext('webgl', { alpha: true, premultipliedAlpha: false });
    if (!gl) return;
    const compile = (kind: number, source: string) => {
      const shader = gl.createShader(kind)!; gl.shaderSource(shader, source); gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) { gl.deleteShader(shader); return undefined; }
      return shader;
    };
    const vertex = compile(gl.VERTEX_SHADER, 'attribute vec2 a_position; varying vec2 v_uv; void main() { v_uv = vec2(a_position.x * .5 + .5, .5 - a_position.y * .5); gl_Position = vec4(a_position, 0.0, 1.0); }');
    const fragment = compile(gl.FRAGMENT_SHADER, `precision highp float; varying vec2 v_uv; uniform sampler2D u_image; uniform vec2 u_fit; uniform float u_time, u_strength, u_speed; ${chapterRippleShader} void main() { vec2 uv = (vn_ripple_uv(v_uv, u_time, u_strength, u_speed) - .5) * u_fit + .5; gl_FragColor = texture2D(u_image, uv); }`);
    if (!vertex || !fragment) { if (vertex) gl.deleteShader(vertex); if (fragment) gl.deleteShader(fragment); return; }
    const program = gl.createProgram()!; gl.attachShader(program, vertex); gl.attachShader(program, fragment); gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) { gl.deleteProgram(program); gl.deleteShader(vertex); gl.deleteShader(fragment); return; }
    gl.useProgram(program);
    const buffer = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buffer); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const position = gl.getAttribLocation(program, 'a_position'); gl.enableVertexAttribArray(position); gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
    const texture = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    const uniforms = Object.fromEntries(['u_fit', 'u_time', 'u_strength', 'u_speed'].map(name => [name, gl.getUniformLocation(program, name)]));
    let active = true, loaded = false;
    const image = new Image(); image.crossOrigin = 'anonymous';
    let textureWidth = 0, textureHeight = 0;
    let localWidth = surface.clientWidth, localHeight = surface.clientHeight, lastPlaying = false, moving = false;
    let dpr = window.devicePixelRatio, displayDpr = dpr * (window.visualViewport?.scale ?? 1);
    let display: RippleDisplaySize | undefined, settle: ReturnType<typeof setTimeout> | undefined;
    const maximum = gl.getParameter(gl.MAX_VIEWPORT_DIMS) as Int32Array, renderbuffer = gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) as number;
    const limit = { width: Math.min(maximum[0], renderbuffer), height: Math.min(maximum[1], renderbuffer) };
    const ancestors: Element[] = [];
    for (let ancestor = surface.parentElement; ancestor; ancestor = ancestor.parentElement) ancestors.push(ancestor);
    const foreign = surface.closest<SVGForeignObjectElement>('foreignObject');
    const shown = (rect: DOMRectReadOnly): RippleDisplaySize => {
      const rotated = foreign ? rippleNeedsConservativeSize(foreign.getScreenCTM()) : ancestors.some(ancestor => {
        const style = getComputedStyle(ancestor);
        if (style.rotate !== 'none' || style.perspective !== 'none') return true;
        if (style.transform === 'none') return false;
        return rippleNeedsConservativeSize(new DOMMatrixReadOnly(style.transform));
      });
      return { width: rect.width, height: rect.height, rotated };
    };
    const render = () => {
      if (!active || !loaded || gl.isContextLost()) return;
      const play = values.current.playing;
      if (play && !lastPlaying) display = shown(surface.getBoundingClientRect());
      lastPlaying = play;
      // The fitted source texture and UVs keep their original logical pixel grid.
      const width = Math.max(1, Math.round(localWidth * dpr)), height = Math.max(1, Math.round(localHeight * dpr));
      const output = rippleOutputSize({ width, height }, play ? display : undefined, displayDpr, limit, moving);
      if (surface.width !== output.width) surface.width = output.width;
      if (surface.height !== output.height) surface.height = output.height;
      gl.viewport(0, 0, output.width, output.height);
      if (fitBeforeRipple && (textureWidth !== width || textureHeight !== height)) {
        const fitted = document.createElement('canvas'); fitted.width = width; fitted.height = height;
        const ctx = fitted.getContext('2d')!;
        const factor = (fit === 'contain' ? Math.min : Math.max)(width / image.naturalWidth, height / image.naturalHeight);
        const iw = fit === 'stretch' ? width : image.naturalWidth * factor, ih = fit === 'stretch' ? height : image.naturalHeight * factor;
        ctx.drawImage(image, (width - iw) / 2, (height - ih) * alignY, iw, ih);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, fitted);
        textureWidth = width; textureHeight = height;
      }
      const cover = (fit === 'contain' ? Math.min : Math.max)(width / image.naturalWidth, height / image.naturalHeight);
      gl.uniform2f(uniforms.u_fit, fitBeforeRipple || fit === 'stretch' ? 1 : width / (image.naturalWidth * cover), fitBeforeRipple || fit === 'stretch' ? 1 : height / (image.naturalHeight * cover));
      gl.uniform1f(uniforms.u_time, values.current.seconds); gl.uniform1f(uniforms.u_strength, values.current.strength); gl.uniform1f(uniforms.u_speed, values.current.speed);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    };
    image.onload = () => {
      if (!active) return;
      try { if (!fitBeforeRipple) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image); loaded = true; render(); setReady(true); }
      catch { setReady(false); }
    };
    image.onerror = () => { if (active) setReady(false); };
    image.src = source; draw.current = render;
    const observer = new ResizeObserver(entries => {
      const size = entries.find(entry => entry.target === surface)?.contentRect;
      if (size) { localWidth = size.width; localHeight = size.height; }
      if (values.current.playing) display = shown(surface.getBoundingClientRect());
      render();
    });
    observer.observe(surface);
    for (const ancestor of ancestors) if (ancestor.matches('svg, .preview-stage-viewport, .text-stage, .ui-canvas')) observer.observe(ancestor);
    // Transforms don't trigger ResizeObserver. Request a fresh post-layout screen rect only when a transform changes.
    let pending = false;
    const probe = new IntersectionObserver(([entry]) => {
      pending = false; probe.unobserve(surface);
      if (active && entry && values.current.playing) { display = shown(entry.boundingClientRect); render(); }
    });
    const requestSize = () => {
      if (!pending && values.current.playing) { pending = true; probe.observe(surface); }
    };
    const transforms = new Map(ancestors.map(ancestor => [ancestor, linearTransform(ancestor)]));
    const mutations = new MutationObserver(records => {
      let transformed = false, layout = false;
      for (const record of records) {
        if (record.attributeName === 'style' || record.attributeName === 'transform') {
          const ancestor = record.target as Element, next = linearTransform(ancestor);
          if (transforms.get(ancestor) !== next) { transforms.set(ancestor, next); transformed = true; }
        } else layout = true;
      }
      if (!values.current.playing || !active) return;
      if (transformed) {
        moving = true; clearTimeout(settle);
        settle = setTimeout(() => { moving = false; requestSize(); }, 140);
      }
      if (transformed || layout) requestSize();
    });
    for (const ancestor of ancestors) mutations.observe(ancestor, { attributes: true, attributeFilter: ['transform', 'style', 'class', 'viewBox', 'preserveAspectRatio'] });
    const windowResize = () => {
      dpr = window.devicePixelRatio; displayDpr = dpr * (window.visualViewport?.scale ?? 1);
      if (values.current.playing) requestSize(); else render();
    };
    let resolution = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    const dprChanged = () => {
      resolution.removeEventListener('change', dprChanged); resolution = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`); resolution.addEventListener('change', dprChanged);
      windowResize();
    };
    resolution.addEventListener('change', dprChanged); window.addEventListener('resize', windowResize);
    window.visualViewport?.addEventListener('resize', windowResize); document.addEventListener('fullscreenchange', windowResize);
    const lost = (event: Event) => { event.preventDefault(); setReady(false); };
    const restored = () => setRevision(value => value + 1);
    surface.addEventListener('webglcontextlost', lost); surface.addEventListener('webglcontextrestored', restored);
    return () => {
      active = false; observer.disconnect(); mutations.disconnect(); probe.disconnect(); clearTimeout(settle);
      resolution.removeEventListener('change', dprChanged); window.removeEventListener('resize', windowResize); window.visualViewport?.removeEventListener('resize', windowResize); document.removeEventListener('fullscreenchange', windowResize);
      surface.removeEventListener('webglcontextlost', lost); surface.removeEventListener('webglcontextrestored', restored); draw.current = undefined; gl.deleteTexture(texture); gl.deleteBuffer(buffer); gl.deleteProgram(program); gl.deleteShader(vertex); gl.deleteShader(fragment);
    };
  }, [source, revision, fit, fitBeforeRipple, alignY]);
  useLayoutEffect(() => { draw.current?.(); }, [seconds, strength, speed, playing]);
  return <div className="chapter-ripple-scene" data-ripple-ready={ready}>
    <img src={source} alt="章节背景" style={{ visibility: ready ? 'hidden' : 'visible', objectFit: fit === 'stretch' ? 'fill' : fit, objectPosition: `50% ${alignY * 100}%` }} />
    <canvas ref={canvas} aria-label="章节背景波动" style={{ visibility: ready ? 'visible' : 'hidden' }} />
  </div>;
}
