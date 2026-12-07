import type { UiImageReport, UiImageRequest } from '../core/ui-image';
import type { UiSkin } from '../core/model';

type ImageDecoder = Pick<HTMLImageElement, 'src' | 'decode' | 'naturalWidth' | 'naturalHeight' | 'removeAttribute'> & Partial<Pick<HTMLImageElement, 'fetchPriority'>>;
export interface UiDecodedImage { url: string; width: number; height: number }
type Completion = (image?: UiDecodedImage) => void;
type PreloadLease = { owners: number };
type PendingImage = { source: ImageDecoder; listeners: Set<Completion>; speculative: boolean };
export type UiStateImageUrls = readonly [idle: string, hover: string, pressed: string, selected: string, disabled: string];

export function uiImageSources(active: string, idle: string | undefined, skin: UiSkin | undefined, resolve: (id: string) => string | undefined): { url: string; states?: UiStateImageUrls } {
  if (!skin?.hover && !skin?.pressed && !skin?.selected && !skin?.disabled) return { url: active ? resolve(active) ?? '' : '' };
  const urls = new Map<string, string>();
  const read = (id?: string) => {
    if (!id) return '';
    if (!urls.has(id)) urls.set(id, resolve(id) ?? '');
    return urls.get(id)!;
  };
  const states: UiStateImageUrls = [read(idle), read(skin.hover), read(skin.pressed), read(skin.selected), read(skin.disabled)];
  return { url: read(active), states: states.some(url => url && url !== states[0]) ? states : undefined };
}

export class UiImageDecodeCache {
  private readonly ready = new Map<string, { source: ImageDecoder; image: UiDecodedImage; speculative?: PreloadLease }>();
  private readonly loading = new Map<string, PendingImage>();
  private readonly preloads = new Map<string, PreloadLease>();
  private readonly waiting = new Set<() => boolean>();
  private background = 0;
  private pixels = 0;

  constructor(private readonly create: () => ImageDecoder = () => new Image(), private readonly maxEntries = 48, private readonly maxPixels = 16 * 1024 * 1024) {}

  watch(url: string, complete: Completion) {
    const known = this.ready.get(url);
    if (known) {
      known.speculative = undefined; this.ready.delete(url); this.ready.set(url, known);
      complete(known.image);
      return () => {};
    }
    const pending = this.loading.get(url) ?? this.start(url, false);
    if (pending.speculative) pending.source.fetchPriority = 'high';
    const listeners = pending.listeners;
    const listener: Completion = image => complete(image);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
      const entry = this.loading.get(url);
      if (entry?.listeners === listeners && !listeners.size && !this.preloads.has(url)) { this.cancel(url, entry); this.fillBackground(); }
    };
  }

  createPreloader() {
    const owned = new Map<string, PreloadLease>();
    let wanted = new Set<string>();
    const admit = () => {
      let complete = true;
      for (const url of wanted) {
        if (!url || owned.has(url)) continue;
        const known = this.ready.get(url);
        let lease = known ? known.speculative : this.preloads.get(url);
        if (!lease) {
          if (known) continue;
          if (this.preloads.size >= 48) { complete = false; continue; }
          this.preloads.set(url, lease = { owners: 0 });
        }
        lease.owners++; owned.set(url, lease);
      }
      return complete;
    };
    return (urls: readonly string[]) => {
      wanted = new Set(urls);
      for (const [url, lease] of owned) {
        if (wanted.has(url)) continue;
        owned.delete(url);
        if (--lease.owners) continue;
        if (this.preloads.get(url) === lease) {
          this.preloads.delete(url);
          const pending = this.loading.get(url);
          if (pending && !pending.listeners.size) this.cancel(url, pending);
        } else if (this.ready.get(url)?.speculative === lease) this.forget(url);
      }
      if (admit()) this.waiting.delete(admit); else this.waiting.add(admit);
      this.fillBackground();
    };
  }

  private fillBackground() {
    for (const admit of this.waiting) {
      if (this.preloads.size >= 48) break;
      if (admit()) this.waiting.delete(admit);
    }
    for (const url of this.preloads.keys()) {
      if (this.background >= 2) break;
      if (!this.loading.has(url)) this.start(url, true);
    }
  }

  private start(url: string, speculative: boolean) {
    const source = this.create();
    const entry: PendingImage = { source, listeners: new Set(), speculative };
    this.loading.set(url, entry);
    if (speculative) this.background++;
    const finish = (decoded: boolean) => {
      if (this.loading.get(url) !== entry) return;
      this.loading.delete(url);
      if (speculative) this.background--;
      const lease = this.preloads.get(url);
      this.preloads.delete(url);
      const width = source.naturalWidth, height = source.naturalHeight;
      const image = decoded && Number.isSafeInteger(width) && width > 0 && Number.isSafeInteger(height) && height > 0 ? { url, width, height } : undefined;
      if (image) this.remember(source, image, entry.listeners.size ? undefined : lease);
      for (const listener of entry.listeners) listener(image);
      entry.listeners.clear();
      this.fillBackground();
    };
    source.fetchPriority = speculative ? 'low' : 'high';
    source.src = url;
    void source.decode().then(() => finish(true), () => finish(false));
    return entry;
  }

  private remember(source: ImageDecoder, image: UiDecodedImage, speculative?: PreloadLease) {
    const pixels = image.width * image.height;
    if (this.maxEntries <= 0 || pixels > this.maxPixels) return;
    while (this.ready.size >= this.maxEntries || this.pixels + pixels > this.maxPixels) {
      const candidate = Array.from(this.ready).find(([, entry]) => entry.speculative)?.[0] ?? (!speculative ? this.ready.keys().next().value : undefined);
      if (candidate === undefined) return;
      this.forget(candidate);
    }
    this.ready.set(image.url, { source, image, speculative }); this.pixels += pixels;
  }

  private cancel(url: string, entry: PendingImage) {
    this.loading.delete(url);
    if (entry.speculative) this.background--;
    entry.source.removeAttribute('src');
  }

  private forget(url: string) {
    const entry = this.ready.get(url)!;
    this.pixels -= entry.image.width * entry.image.height;
    this.ready.delete(url); entry.source.removeAttribute('src');
  }

  clear() {
    this.waiting.clear(); this.preloads.clear();
    for (const url of this.ready.keys()) this.forget(url);
    for (const [url, entry] of this.loading) { entry.listeners.clear(); this.cancel(url, entry); }
  }
}

export interface UiImageTarget { assetId: string; url: string; pageInstance?: number; sequence?: number }
export interface UiImageFrame extends UiDecodedImage { assetId: string }
export interface UiImagePresentation {
  target?: UiImageTarget;
  status: 'empty' | 'loading' | 'loaded' | 'failed';
  displayed?: UiImageFrame;
  staging?: UiImageFrame;
}

export class UiImageHandoff {
  snapshot: UiImagePresentation = { status: 'empty' };
  private cancel?: () => void;
  private active?: UiImageTarget;
  private owner?: number;
  constructor(private readonly cache: UiImageDecodeCache, private readonly change: (value: UiImagePresentation) => void) {}

  private publish(value: UiImagePresentation) { this.snapshot = value; this.change(value); }

  request(target: UiImageTarget) {
    this.release(); this.active = target;
    const differentOwner = target.pageInstance !== undefined && this.owner !== undefined && target.pageInstance !== this.owner;
    if (target.pageInstance !== undefined) this.owner = target.pageInstance;
    const displayed = differentOwner ? undefined : this.snapshot.displayed;
    if (!target.assetId) this.publish({ target, status: 'empty' });
    else if (!target.url) this.publish({ target, displayed, status: 'failed' });
    else if (displayed?.url === target.url) this.publish({ target, status: 'loaded', displayed: displayed.assetId === target.assetId ? displayed : { ...displayed, assetId: target.assetId } });
    else {
      this.publish({ target, displayed, status: 'loading' });
      this.cancel = this.cache.watch(target.url, image => {
        if (target !== this.active) return;
        if (image) this.publish({ target, displayed, status: 'loading', staging: { ...image, assetId: target.assetId } });
        else this.publish({ target, displayed, status: 'failed' });
      });
    }
    return () => { if (this.active === target) this.release(); };
  }

  settle(frame: UiImageFrame, painted: boolean) {
    // A decoded resource is only staged; its actual drawing element completes the handoff.
    if (!this.active || this.snapshot.staging !== frame) return;
    this.publish({ target: this.active, status: painted ? 'loaded' : 'failed', displayed: painted ? frame : this.snapshot.displayed });
  }

  private release() { this.active = undefined; this.cancel?.(); this.cancel = undefined; }
}

export function uiImagePresentationReport(target: UiImageTarget, view: UiImagePresentation, request?: UiImageRequest): UiImageReport | undefined {
  if (!request || request.status !== 'loading' || target !== view.target || !target.assetId || request.assetId !== target.assetId || request.pageInstance !== target.pageInstance || request.sequence !== target.sequence) return;
  const identity = { assetId: request.assetId, pageInstance: request.pageInstance, sequence: request.sequence };
  if (view.status === 'failed') return { ...identity, status: 'failed', width: 0, height: 0, error: '图片无法读取或解码。' };
  if (view.status === 'loaded' && view.displayed?.assetId === target.assetId && view.displayed.url === target.url)
    return { ...identity, status: 'loaded', width: view.displayed.width, height: view.displayed.height };
}
