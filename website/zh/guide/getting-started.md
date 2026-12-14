# 开始使用 {#getting-started}

## 创建项目 {#create-a-project}

使用方式与 vite create 一致

```shell
pnpm create monkey
# npm create monkey
# yarn create monkey
```

然后你能从以下模板选择

| JavaScript                                                                                                   | TypeScript                                                                                                         |
| ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| [empty](https://github.com/lisonge/vite-plugin-monkey/tree/main/create-monkey/template-empty) (only js)      | [empty-ts](https://github.com/lisonge/vite-plugin-monkey/tree/main/create-monkey/template-empty-ts) (only ts)      |
| [vanilla](https://github.com/lisonge/vite-plugin-monkey/tree/main/create-monkey/template-vanilla) (js + css) | [vanilla-ts](https://github.com/lisonge/vite-plugin-monkey/tree/main/create-monkey/template-vanilla-ts) (ts + css) |
| [vue](https://github.com/lisonge/vite-plugin-monkey/tree/main/create-monkey/template-vue)                    | [vue-ts](https://github.com/lisonge/vite-plugin-monkey/tree/main/create-monkey/template-vue-ts)                    |
| [react](https://github.com/lisonge/vite-plugin-monkey/tree/main/create-monkey/template-react)                | [react-ts](https://github.com/lisonge/vite-plugin-monkey/tree/main/create-monkey/template-react-ts)                |
| [preact](https://github.com/lisonge/vite-plugin-monkey/tree/main/create-monkey/template-preact)              | [preact-ts](https://github.com/lisonge/vite-plugin-monkey/tree/main/create-monkey/template-preact-ts)              |
| [svelte](https://github.com/lisonge/vite-plugin-monkey/tree/main/create-monkey/template-svelte)              | [svelte-ts](https://github.com/lisonge/vite-plugin-monkey/tree/main/create-monkey/template-svelte-ts)              |
| [solid](https://github.com/lisonge/vite-plugin-monkey/tree/main/create-monkey/template-solid)                | [solid-ts](https://github.com/lisonge/vite-plugin-monkey/tree/main/create-monkey/template-solid-ts)                |

<details open>
  <summary>示例：初始化模板</summary>

![vue-ts](https://user-images.githubusercontent.com/38517192/191197238-214abda1-f54f-4042-a046-2d7e6cf697a2.gif)

</details>

<details open>
  <summary>示例：模块热替换</summary>

![hmr](https://user-images.githubusercontent.com/38517192/191197411-3d6f3795-e842-4cc1-a494-5d5f8425fd15.gif)

</details>

<details open>
  <summary>示例：构建与预览</summary>

![build&preview](https://user-images.githubusercontent.com/38517192/191197542-9c763af0-de2e-4a85-88c6-75a6d5924af9.gif)

</details>

## 安装插件 {#install-the-plugin}

```shell
pnpm add -D vite-plugin-monkey
# npm i -D vite-plugin-monkey
# yarn add -D vite-plugin-monkey
```

将 `monkey()` 放在会修改输出 chunk 的插件之后。详见[与其他插件一起使用](./notes#work-with-other-plugins)。

```mermaid
graph LR;
    A(your code) -- "others plugins/vite build" -->B(esm)
    B -- "vite-plugin-monkey" --> C{One closed chunk?}
    C -- yes --> D(Direct function wrapper)
    C -- no --> E(Module registry)
```
