import type { Rolldown } from 'vite';
import { pathToFileURL } from 'node:url';
import type { NormalizedConfig } from '../config/resolved.ts';
import type { BuildState } from './state.ts';
import { finalMonkeyOptionToComment } from '../metadata/index.ts';
import { collectGrant } from '../permissions/detect.ts';
import type { PreparedBuild } from './prepare.ts';
import { cssModuleId } from '../runtime/css.ts';

export function emitUserscript(
  plugin: Rolldown.PluginContext,
  config: NormalizedConfig,
  state: Readonly<BuildState>,
  bundle: Rolldown.OutputBundle,
  input: PreparedBuild,
  code: string,
  localScriptPath?: string,
) {
  for (const { key } of input.outputModules.values())
    if (input.firstEntryChunk !== bundle[key]) delete bundle[key];
  const grants = Array.isArray(config.userscript.grant)
    ? new Set<string>()
    : collectGrant(
        plugin,
        input.chunks,
        input.virtualModules.get(cssModuleId) ?? '',
      );
  if (
    config.assetPublicPath &&
    Object.values(bundle).some(
      (item) =>
        item.type === 'asset' &&
        state.collectResource['asset:' + item.fileName],
    )
  )
    grants.add('GM_getResourceURL');
  for (const grant of state.requiredGrants) grants.add(grant);
  const comment = finalMonkeyOptionToComment(
    { config, state },
    grants,
    'build',
  );
  const source = [comment, code].filter(Boolean).join('\n\n').trimEnd() + '\n';
  if (input.firstEntryChunk) {
    input.firstEntryChunk.fileName = config.scriptFile;
    input.firstEntryChunk.code = source;
  } else
    plugin.emitFile({
      type: 'asset',
      fileName: config.scriptFile,
      source,
    });
  if (config.metaFile)
    plugin.emitFile({
      type: 'asset',
      fileName: config.metaFile,
      source: comment,
    });
  if (localScriptPath) {
    const fileName =
      config.scriptFile.replace(/(?:\.user)?\.js$/, '') + '.local.user.js';
    if (fileName === config.metaFile || Object.hasOwn(bundle, fileName))
      throw new Error(
        `[plugin-monkey] Local installer filename conflicts with ${fileName}`,
      );
    plugin.emitFile({
      type: 'asset',
      fileName,
      source:
        finalMonkeyOptionToComment({ config, state }, grants, 'build', [
          ['require', pathToFileURL(localScriptPath).href],
        ]) + '\n',
    });
  }
}
