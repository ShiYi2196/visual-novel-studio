export interface ExtensionLibraryLocationInfo {
  directory: string;
  defaultDirectory: string;
  bundledDirectory: string;
  versions: number;
  problems: string[];
}

export interface ExtensionLibraryMovePreview {
  token: string;
  from: string;
  to: string;
  versions: number;
  files: number;
  bytes: number;
  problems: string[];
  canApply: boolean;
}

export interface ExtensionLibraryMoveResult {
  directory: string;
  previousDirectory: string;
  versions: number;
  files: number;
  bytes: number;
}
