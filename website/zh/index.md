---
layout: home

hero:
  name: vite-plugin-monkey
  text: 用 Vite 开发用户脚本
  tagline: '开发时热更新，构建为 .user.js 文件。'
  actions:
    - theme: brand
      text: 快速开始
      link: /zh/guide/getting-started
    - theme: alt
      text: 配置参考
      link: /zh/guide/configuration

features:
  - title: 'GM API 与权限'
    details: '从 $ 导入 GM API，构建时自动生成 @grant。'
    link: /zh/guide/configuration#gm-api
  - title: 'CSS 与 Shadow DOM'
    details: '用 ?style 为每个 Shadow Root 创建独立的样式元素。'
    link: /zh/guide/configuration#shadow-dom
  - title: '外部依赖与 CDN'
    details: '用 @require 加载脚本，用 @resource 加载样式。'
    link: /zh/guide/configuration#dependencies
---
