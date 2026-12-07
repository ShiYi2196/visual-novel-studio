export interface TextEditRequestSnapshot {
  readonly projectId: string;
  readonly project: object;
  readonly source: string;
  readonly projection: object;
  readonly scope: string;
  readonly mode: 'text' | 'module';
}

interface TextEditRequest {
  serial: number;
  revision: number;
  snapshot: TextEditRequestSnapshot;
}

export type TextEditRequestResult = 'current' | 'changed' | 'superseded' | 'inactive';

function sameSnapshot(previous: TextEditRequestSnapshot, next: TextEditRequestSnapshot) {
  return previous.projectId === next.projectId && previous.project === next.project
    && previous.source === next.source && previous.projection === next.projection
    && previous.scope === next.scope && previous.mode === next.mode;
}

export class TextEditRequests {
  private active = false;
  private serial = 0;
  private revision = 0;

  constructor(private snapshot: TextEditRequestSnapshot) {}

  activate() { this.active = true; }

  deactivate() {
    this.active = false;
    this.serial++;
    this.invalidate();
  }

  update(snapshot: TextEditRequestSnapshot) {
    if (!sameSnapshot(this.snapshot, snapshot)) this.invalidate();
    this.snapshot = snapshot;
  }

  invalidate() { this.revision++; }

  begin(): TextEditRequest {
    return { serial: ++this.serial, revision: this.revision, snapshot: this.snapshot };
  }

  finish(request: TextEditRequest): TextEditRequestResult {
    if (!this.active) return 'inactive';
    if (request.serial !== this.serial) return 'superseded';
    this.serial++;
    return request.revision === this.revision && sameSnapshot(request.snapshot, this.snapshot) ? 'current' : 'changed';
  }
}
