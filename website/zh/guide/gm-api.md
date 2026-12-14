# GM API 使用

```ts
import { GM_getValue, GM_setValue, userWindow, unsafeWindow } from '$';

const value = GM_getValue('count', 0);
GM_setValue('count', value + 1);
```

`$` 模块适用于开发模式和生产。userWindow 对应用户脚本沙箱，unsafeWindow 对应宿主页面。在 `tsconfig.json` 中配置 `"types": ["vite/client", "vite-plugin-monkey/client"]` 加载 `$` 的声明，`$` 导入由插件解析。`vite-plugin-monkey/client` 仅用于类型声明，不能作为运行时导入。GM API 不再挂载到页面 window。

省略 [`userscript.grant`](./configuration#grants) 时，生产自动检测，开发申请全部支持的权限。使用 `GM[key]` 等动态调用时，可通过 `grant: (grants) => [...grants, 'GM.getValue']` 补充权限，也可用数组指定完整列表。`'none'` 输出 `@grant none`，`[]` 不输出 `@grant`。

## 内置自动导入 {#auto-import}

在 Vite 配置中启用 `autoImportGmApi`（默认关闭），开发和生产构建就会按需从 `$` 导入 `GM`、支持的 `GM_*`、`userWindow` 和 `unsafeWindow`。无需额外插件。

```ts
monkey({ entry: 'src/main.ts', autoImportGmApi: true });
```

TypeScript 项目在 `tsconfig.json` 中设置 `"types": ["vite/client", "vite-plugin-monkey/global"]`。如果已有 `vite-plugin-monkey/client`，请将它替换为 `vite-plugin-monkey/global`，并移除 `vite-env.d.ts` 中对 `client` 的引用，避免编辑器同时提示全局变量和从 `$` 导入的同名 API。`global` 独立声明全局变量，不扩展页面的 `Window` 接口。

```ts
// src/main.ts
GM_setValue('count', GM_getValue('count', 0) + 1);
```

插件只处理没有本地绑定的标识符。同名变量、函数参数和已有导入保持原样。`window.GM_getValue` 等属性访问不会被改写，从 `server.mountGmApi` 迁移时请改用 `GM_getValue`。可同时启用 `nativeGlobals`，但不能在其中重复指定这些名称。

## 使用 unplugin-auto-import

已使用 `unplugin-auto-import` 的项目可以保持内置选项关闭，使用无参数的 `gmAutoImportPreset()`。它与内置自动导入支持相同的全部名称，按需从 `$` 导入。

```ts
import AutoImport from 'unplugin-auto-import/vite';
import { gmAutoImportPreset } from 'vite-plugin-monkey';

AutoImport({ imports: [gmAutoImportPreset()] });
```

开发时，`$` 加载通过用户脚本沙箱桥接读取 API 的客户端。生产时，`$` 解析为直接引用管理器 GM 全局变量的虚拟模块，未使用的导出可在打包时删除。生产 Worker 不能导入 `$`，请通过消息向父用户脚本请求数据。

构建库时保留 `$` 为外部依赖，由使用该库的应用插件解析。详见[构建使用 GM API 的库](./build-library)。

## 脚本管理器差异

类型声明覆盖多个管理器的 API，但插件不会为管理器缺失的 API 提供实现。请按目标管理器选择调用方式。

- [Violentmonkey](https://violentmonkey.github.io/api/gm/) 支持菜单图标、资源 URL 的 isBlobUrl 参数、Firefox 数字容器 ID，以及请求的 upload 事件和 withCredentials。
- [Greasemonkey](https://wiki.greasespot.net/Greasemonkey_Manual:API) 使用 GM.\*；GM.xmlHttpRequest、GM.registerMenuCommand、GM.openInTab 和 GM.notification 可能不返回句柄或 Promise。跨管理器代码可使用请求回调，不应假定返回值总有 abort 或 then。
- GM.info 通过 scriptHandler 区分 Tampermonkey、Violentmonkey 和 Greasemonkey，再访问对应字段。

Violentmonkey 的 userscript['top-level-await'] 会输出无值标记，不能与 unwrap 同时启用。插件本身仍处理源码中的顶层 await，不要求用户设置这个标记。Greasy Fork 的 compatible / incompatible 可传字符串或数组；installURL 也可输出，但 [Greasy Fork 会在分发时移除更新地址](https://greasyfork.org/en/help/meta-keys)。

## 类型与自动导入

显式从 `$` 导入值或类型时，使用 `vite-plugin-monkey/client`。它声明 `$` 的全量 API，包括 `GM`、同步 `GM_*` 导出、`userWindow` 和 `unsafeWindow`。运行时可用的 API 仍由脚本管理器决定。

管理器差异通过从 `$` 导入的具名类型表达：

```ts
import type { TampermonkeyGM, ViolentmonkeyGM, GreasemonkeyGM } from '$';
```

这些 interface 描述各管理器的方法与返回值；对应的 `TampermonkeyInfo`、`ViolentmonkeyInfo`、`GreasemonkeyInfo` 和 `*Window` 类型描述元信息与沙箱对象，`CommonGM` 描述共有方法。类型不会改变运行时对象，也不会补齐缺失的 API。
