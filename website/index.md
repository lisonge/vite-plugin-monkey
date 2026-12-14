---
layout: home

hero:
  name: vite-plugin-monkey
  text: Build userscripts with Vite
  tagline: 'Hot reload during development. A .user.js file for distribution.'
  actions:
    - theme: brand
      text: Get started
      link: /guide/getting-started
    - theme: alt
      text: Configuration
      link: /guide/configuration

features:
  - title: 'GM APIs and permissions'
    details: 'Import GM APIs from $ and generate @grant entries at build time.'
    link: /guide/configuration#gm-api
  - title: 'CSS and Shadow DOM'
    details: 'Use ?style to create a style element for each shadow root.'
    link: /guide/configuration#shadow-dom
  - title: 'CDN dependencies'
    details: 'Load scripts via @require and styles via @resource.'
    link: /guide/configuration#dependencies
---
