import { createModuleRegistry } from '../modules/runtime.ts';
import { createResourceImporter } from '../runtime/import-resource.ts';

export interface WorkerRuntimeFeatures {
  resources: boolean;
  registry: boolean;
  imports: boolean;
  nativeImports: boolean;
  assets: boolean;
}

// Both sides use a private MessagePort. Application messages stay on Worker.
export function workerBootstrap(
  features: WorkerRuntimeFeatures,
  registrySource = createModuleRegistry.toString(),
): string {
  const { resources, assets } = features;
  return `function bootstrap() {
'use strict';
${features.registry ? `const createModuleRegistry = ${registrySource};` : ''}
${features.imports ? `const createResourceImporter = ${createResourceImporter.toString()};` : ''}
const queued = [];
let channel;
${
  assets
    ? `const assetUrls = new Map();
const decode = value => Uint8Array.from(atob(value), c => c.charCodeAt(0));`
    : ''
}
${
  resources
    ? `let sequence = 0;
const pending = new Map();
function read(file) {
  ${assets ? 'if (file.source !== undefined) return decode(file.source);' : ''}
  return new Promise((resolve, reject) => {
    const id = ++sequence;
    pending.set(id, { resolve, reject });
    channel.postMessage({ id, resource: file.resource });
  });
}
async function readCode(file) {
  return file.source ?? new TextDecoder().decode(await read(file));
}`
    : `${assets ? 'const read = file => decode(file.source);' : ''}
const readCode = file => file.source;`
}
function queue(event) {
  event.stopImmediatePropagation();
  queued.push(event);
}
globalThis.addEventListener('message', initialize, { once: true });
globalThis.addEventListener('message', queue);
async function initialize(event) {
  event.stopImmediatePropagation();
  channel = event.ports[0];
  if (!channel) throw new Error('Missing Worker resource channel');
  const definition = event.data;
  const acknowledged = new Promise(resolve => {
    channel.onmessage = ({ data }) => {
      if (data.ready) { resolve(); return; }
      ${
        resources
          ? `const task = pending.get(data.id);
      if (!task) return;
      pending.delete(data.id);
      if ('error' in data) task.reject(new Error(data.error));
      else task.resolve(data.bytes);`
          : ''
      }
    };
  });
  channel.postMessage({ started: true });
  const nativeClose = globalThis.close.bind(globalThis);
  globalThis.close = () => { channel.postMessage({ closed: true }); nativeClose(); };
  try {
    ${
      features.assets
        ? `await Promise.all(Object.entries(definition.assets).map(async ([name, file]) => {
      const bytes = await read(file);
      assetUrls.set(name, URL.createObjectURL(new Blob([bytes], { type: file.mime })));
    }));
    const assetUrl = (name) => {
      const url = assetUrls.get(name);
      if (!url) throw new Error('Unknown Worker asset: ' + name);
      return url;
    };`
        : ''
    }
    ${
      features.nativeImports
        ? `// Static module URLs live as long as the Worker, so late dynamic imports
    // resolve to the same module namespace without evaluating the source again.
    const staticUrls = new Map();
    await Promise.all(Object.values(definition.staticImports ?? {}).map(async name => {
      const bytes = await read({ resource: name });
      staticUrls.set(name, URL.createObjectURL(new Blob([bytes], { type: 'text/javascript' })));
    }));`
        : ''
    }
    ${
      features.imports
        ? `const importer = createResourceImporter(name => read({ resource: name })${features.nativeImports ? ', staticUrls' : ''});`
        : ''
    }
    ${
      features.registry
        ? `const modules = definition.code ? undefined : await Promise.all(Object.values(definition.modules).map(readCode));
    let source = definition.code ? await readCode(definition.code) : 'export default function(' + definition.registerName + ', ' + definition.assetName + (definition.importName ? ', ' + definition.importName : '') + ') {\\n' + modules.join('\\n') + '\\n}';
    const registry = definition.code ? undefined : createModuleRegistry();`
        : 'let source = await readCode(definition.code);'
    }
    ${
      features.nativeImports
        ? `for (const [marker, name] of Object.entries(definition.staticImports ?? {})) {
      source = source.replaceAll(marker, staticUrls.get(name));
    }
    let bindingUrl;
    if (definition.bindings) {
      bindingUrl = URL.createObjectURL(new Blob([
        'export let importResource; export const initialize = value => { importResource = value; };'
      ], { type: 'text/javascript' }));
      const bindings = await import(bindingUrl);
      bindings.initialize(importer);
      source = source.replaceAll(definition.bindings, bindingUrl);
    }`
        : ''
    }
    ${
      assets
        ? `if (definition.native && assetUrls.size)
      source = 'const ' + definition.assetName + ' = name => (' + JSON.stringify(Object.fromEntries(assetUrls)) + ')[name];\\n' + source;`
        : ''
    }
    const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
    try {
      ${
        features.registry
          ? `const { default: run } = await import(url);
      if (registry) {
        run(registry.register, ${assets ? 'assetUrl' : 'undefined'}${features.imports ? ', importer' : ''});
        await registry.importModule(definition.entry);
      }`
          : 'await import(url);'
      }
    } finally {
      URL.revokeObjectURL(url);
      ${features.nativeImports ? 'if (bindingUrl) URL.revokeObjectURL(bindingUrl);' : ''}
    }
    channel.postMessage({ ready: true });
    // Worker errors and MessagePort messages use different task sources.
    // Wait until the parent has changed state before replaying application code.
    await acknowledged;
    globalThis.removeEventListener('message', queue);
    for (const message of queued.splice(0)) {
      globalThis.dispatchEvent(new MessageEvent('message', {
        data: message.data, ports: message.ports, origin: message.origin,
        lastEventId: message.lastEventId,
      }));
    }
  } catch (error) {
    channel.postMessage({ fatal: String(error?.stack ?? error) });
  }
}
}
`;
}

export function workerRuntimeModule(
  features: WorkerRuntimeFeatures,
  bootstrap = workerBootstrap(features),
): string {
  const { resources } = features;
  return `(function () {
${bootstrap}
function createWorker(definition, options) {
  const url = URL.createObjectURL(new Blob(['(', bootstrap.toString(), ')();'], { type: 'text/javascript' }));
  const channel = new MessageChannel();
  let worker;
  try { worker = new Worker(url, { ...options, type: definition.native ? 'module' : 'classic' }); }
  catch (error) { URL.revokeObjectURL(url); channel.port1.close(); channel.port2.close(); throw error; }
  const terminate = worker.terminate.bind(worker);
  ${
    resources
      ? `const controller = new AbortController();
  const cache = new Map();
  const files = definition.code ? [definition.code] : Object.values(definition.modules);
  const allowed = new Set([...files, ...Object.values(definition.assets)].map(file => file.resource).filter(Boolean).concat(definition.imports ?? []));`
      : ''
  }
  let disposed = false;
  let ready = false;
  function dispose() {
    if (disposed) return;
    disposed = true;
    ${resources ? 'controller.abort(); cache.clear();' : ''}
    channel.port1.close();
    channel.port2.close();
    URL.revokeObjectURL(url);
  }
  worker.terminate = () => { dispose(); terminate(); };
  worker.addEventListener('error', () => { if (!ready) worker.terminate(); });
  channel.port1.onmessage = async ({ data }) => {
    if (data.started) { URL.revokeObjectURL(url); return; }
    if (data.ready) { ready = true; channel.port1.postMessage({ ready: true }); return; }
    if (data.closed) { dispose(); return; }
    if ('fatal' in data) {
      worker.dispatchEvent(new ErrorEvent('error', { message: 'Worker initialization failed: ' + data.fatal }));
      worker.terminate();
      return;
    }
    ${
      resources
        ? `try {
      const name = data.resource;
      if (!allowed.has(name)) throw new Error('Unknown Worker resource: ' + name);
      let bytes = cache.get(name);
      if (!bytes) {
        bytes = (async () => {
          if (typeof GM_getResourceURL !== 'function') throw new Error('Worker resources require GM_getResourceURL');
          const resourceUrl = await GM_getResourceURL(name);
          if (typeof resourceUrl !== 'string' || !/^(data:|blob:)/.test(resourceUrl)) throw new Error('Missing local Worker resource: ' + name);
          const response = await fetch(resourceUrl, { signal: controller.signal });
          if (!response.ok) throw new Error('Cannot read Worker resource: ' + name);
          return response.arrayBuffer();
        })();
        cache.set(name, bytes);
      }
      const copy = (await bytes).slice(0);
      if (!disposed) channel.port1.postMessage({ id: data.id, bytes: copy }, [copy]);
    } catch (error) {
      if (!disposed) channel.port1.postMessage({ id: data.id, error: String(error?.message ?? error) });
    }`
        : ''
    }
  };
  worker.postMessage(definition, [channel.port2]);
  return worker;
}
return { createWorker };
})()`;
}
