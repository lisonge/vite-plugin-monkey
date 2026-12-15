import type { PluginFactory } from './types.ts';
import { buildBundleFactory } from './build/buildBundle.ts';
import { configFactory } from './build/config.ts';
import { cssFactory } from './build/css.ts';
import { textFactory } from './build/text.ts';
import { externalResourceFactory } from '../dependencies/resources-plugin.ts';
import { externalImportsFactory } from '../dependencies/imports-plugin.ts';
import { fixAssetUrlFactory } from './dev/fixAssetUrl.ts';
import { fixClientFactory } from './dev/fixClient.ts';
import { fixCssUrlFactory } from './dev/fixCssUrl.ts';
import { fixWorkerFactory } from './dev/fixWorker.ts';
import { previewFactory } from './shared/preview.ts';
import { removePreloadFactory } from './build/removePreload.ts';
import { redirectClientFactory } from './build/redirectClient.ts';
import { serverFactory } from './dev/server.ts';
import { styleFactory } from './shared/style.ts';
import { virtualHtmlFactory } from './dev/virtualHtml.ts';
import { workerFactory } from '../workers/worker-plugin.ts';
import { nativeGlobalsFactory } from '../native-globals/plugin.ts';

const factories: PluginFactory[] = [
  configFactory,
  virtualHtmlFactory,
  fixClientFactory,
  fixAssetUrlFactory,
  fixCssUrlFactory,
  fixWorkerFactory,
  serverFactory,
  previewFactory,
  removePreloadFactory,
  styleFactory,
  redirectClientFactory,
  externalImportsFactory,
  externalResourceFactory,
  cssFactory,
  textFactory,
  workerFactory,
  buildBundleFactory,
  nativeGlobalsFactory,
];

export default factories;
