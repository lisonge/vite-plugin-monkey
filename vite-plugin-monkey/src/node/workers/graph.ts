import type { WorkerBuildGraph } from './build.ts';

export interface WorkerDefinition {
  id: number;
  code: string | { resource: string };
  dependencies?: string[];
}

const graphPattern = /__monkey-worker-graph__([A-Za-z0-9+/=]+)__END__/;
export const workerRuntimeId = 'virtual:monkey-workers';
export const workerUrlMarker = (name: string) =>
  `__monkey-worker-url__${Buffer.from(name).toString('hex')}__END__`;

export function encodeWorkerGraph(graph: WorkerBuildGraph): string {
  return `/*__monkey-worker-graph__${Buffer.from(JSON.stringify(graph)).toString('base64')}__END__*/`;
}
export function getWorkerGraphMarker(code: string): string | undefined {
  const match = code.match(graphPattern);
  return match ? `/*${match[0]}*/` : undefined;
}
export function hasWorkerGraph(code: string): boolean {
  return graphPattern.test(code);
}
export function decodeWorkerGraph(code: string): WorkerBuildGraph | undefined {
  const match = code.match(graphPattern);
  if (!match) return;
  return JSON.parse(Buffer.from(match[1], 'base64').toString());
}
export function getWorkerUrl(code: string): string | undefined {
  const match = code.match(/__monkey-worker-url__([a-f0-9]+)__END__/);
  return match ? Buffer.from(match[1], 'hex').toString() : undefined;
}
