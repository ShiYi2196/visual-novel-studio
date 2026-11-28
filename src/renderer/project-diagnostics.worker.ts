import { createProjectDiagnosticsResponder, type ProjectDiagnosticsRequest, type ProjectDiagnosticsResponse } from '../core/editor-diagnostics';

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<ProjectDiagnosticsRequest>) => void) | null;
  postMessage: (response: ProjectDiagnosticsResponse) => void;
};
const respond = createProjectDiagnosticsResponder();
scope.onmessage = event => scope.postMessage(respond(event.data));
