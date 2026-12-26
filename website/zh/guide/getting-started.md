# 快速开始 {#getting-started}

## 新建项目 {#create-a-project}

```sh
pnpm create monkey
```

项目名填 `hello-monkey`，选择 **Vanilla** 和 **TypeScript**。

```sh
cd hello-monkey
pnpm install
pnpm dev
```

启动后直接[安装开发脚本](#development)。

## 接入已有 Vite 项目 {#install-the-plugin}

```sh
pnpm add -D vite-plugin-monkey
```

将 `monkey()` 放在 [`plugins` 末尾](./notes#work-with-other-plugins)。

```ts
// vite.config.ts
import { defineConfig } from 'vite';
import monkey from 'vite-plugin-monkey';

export default defineConfig({
  server: { open: true },
  plugins: [
    monkey({
      entry: 'src/main.ts',
      userscript: {
        name: 'Hello Monkey',
        match: ['https://example.org/*'],
      },
    }),
  ],
});
```

```ts
// src/main.ts
document.body.prepend('Hello Monkey');
```

```sh
pnpm exec vite
```

## 开发与热更新 {#development}

打开终端里的 **Local** 地址，安装开发脚本并保持 Vite 运行。

- **Vanilla 模板**在 <https://www.google.com/> 显示计数器。
- **已有项目示例**在 <https://example.org/> 顶部显示 **Hello Monkey**。

修改样式后自动热更新。修改 `src/main.ts` 后刷新网页。修改 [`userscript.match`](./configuration#userscript) 后重新安装开发脚本。

加载失败时，检查控制台是否提示 [CSP 拦截](./notes#csp)或[本地网络访问受限](./notes#local-network-access)。

## 构建与预览 {#build}

```sh
pnpm build
pnpm preview
```

`pnpm build` 默认生成 `dist/*.user.js`，可用 [`scriptFile`](./configuration#watch) 自定义文件名。预览时停用 `[dev]` 脚本，避免重复执行。
