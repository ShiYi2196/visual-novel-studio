import { randomUUID } from 'node:crypto';

export class CloseRequest {
  private request?: { id: string; waiting: boolean; responded: boolean };
  private timer?: ReturnType<typeof setTimeout>;

  constructor(private readonly onTimeout: (id: string) => void, private readonly timeout = 8000) {}

  get id() { return this.request?.id; }
  get waiting() { return this.request?.waiting === true; }
  get responded() { return this.request?.responded === true; }

  begin() {
    if (this.request) return this.request.id;
    this.request = { id: randomUUID(), waiting: true, responded: false };
    this.wait();
    return this.request.id;
  }

  matches(id: unknown): id is string { return typeof id === 'string' && this.request?.id === id; }

  wait() {
    this.clearTimer();
    const request = this.request;
    if (!request?.waiting) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (this.request === request && request.waiting) this.onTimeout(request.id);
    }, this.timeout);
  }

  accept(id: unknown) {
    if (!this.matches(id) || !this.request!.waiting) return false;
    this.request!.waiting = false;
    this.request!.responded = true;
    this.clearTimer();
    return true;
  }

  resume(id: unknown) {
    if (!this.matches(id)) return false;
    this.request!.waiting = true;
    this.wait();
    return true;
  }

  cancel() {
    const id = this.request?.id;
    this.clearTimer();
    this.request = undefined;
    return id;
  }

  private clearTimer() {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
  }
}
