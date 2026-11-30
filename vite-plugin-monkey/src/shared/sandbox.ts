import type { UserWindow } from '../client/types/_context.ts';
export interface SandboxBridge {
  version: number;
  project: string;
  sandbox: UserWindow;
}
export type SandboxDocument = Document &
  Record<string, SandboxBridge | undefined>;
