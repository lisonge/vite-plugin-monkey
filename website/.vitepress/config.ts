import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitepress';
import { mermaidMarkdownPlugin } from './markdown/mermaid.ts';

const base = process.env.DOCS_BASE ?? '/';
const viteConfigPath = fileURLToPath(
  new URL('../vite.config.ts', import.meta.url),
);

function sidebar(locale: 'en' | 'zh') {
  const prefix = locale === 'zh' ? '/zh' : '';
  const page = (slug: string, en: string, zh: string) => ({
    text: locale === 'zh' ? zh : en,
    link: `${prefix}/guide/${slug}`,
  });

  return [
    page('getting-started', 'Getting started', '快速开始'),
    page('configuration', 'Configuration', '配置参考'),
    page('notes', 'FAQ', '常见问题'),
    page('migration-v9', 'Migrate from 8.x', '从 8.x 迁移'),
  ];
}

export default defineConfig({
  base,
  title: 'vite-plugin-monkey',
  description: 'Develop and build userscripts with Vite.',
  head: [
    [
      'link',
      {
        rel: 'icon',
        type: 'image/svg+xml',
        href: 'https://vite.dev/logo-without-border.svg',
      },
    ],
  ],
  cleanUrls: true,
  lastUpdated: true,
  appearance: true,
  markdown: {
    config: mermaidMarkdownPlugin,
  },
  vite: {
    configFile: viteConfigPath,
  },
  locales: {
    root: {
      label: 'English',
      lang: 'en-US',
      title: 'vite-plugin-monkey',
      description: 'Develop and build userscripts with Vite.',
      themeConfig: {
        sidebar: sidebar('en'),
        outline: { label: 'On this page', level: [2, 4] },
        editLink: {
          pattern:
            'https://github.com/lisonge/vite-plugin-monkey/edit/main/website/:path',
          text: 'Edit this page on GitHub',
        },
        lastUpdated: {
          text: 'Last updated',
          formatOptions: {
            dateStyle: 'medium',
            timeStyle: 'short',
          },
        },
        docFooter: {
          prev: 'Previous',
          next: 'Next',
        },
        notFound: {
          title: 'Page not found',
          quote: 'This documentation page does not exist.',
          linkLabel: 'Go to documentation home',
          linkText: 'Back to vite-plugin-monkey',
        },
      },
    },
    zh: {
      label: '简体中文',
      lang: 'zh-CN',
      link: '/zh/',
      title: 'vite-plugin-monkey',
      description: '使用 Vite 开发并构建用户脚本。',
      themeConfig: {
        sidebar: sidebar('zh'),
        outline: { label: '本页内容', level: [2, 4] },
        editLink: {
          pattern:
            'https://github.com/lisonge/vite-plugin-monkey/edit/main/website/:path',
          text: '在 GitHub 上编辑此页',
        },
        lastUpdated: {
          text: '最后更新',
          formatOptions: {
            dateStyle: 'medium',
            timeStyle: 'short',
          },
        },
        docFooter: {
          prev: '上一页',
          next: '下一页',
        },
        notFound: {
          title: '页面不存在',
          quote: '这个文档页面不存在。',
          linkLabel: '返回文档首页',
          linkText: '返回 vite-plugin-monkey',
        },
        darkModeSwitchLabel: '外观',
        lightModeSwitchTitle: '切换到浅色模式',
        darkModeSwitchTitle: '切换到深色模式',
        sidebarMenuLabel: '菜单',
        returnToTopLabel: '返回顶部',
        langMenuLabel: '切换语言',
        skipToContentLabel: '跳到正文',
      },
    },
  },
  themeConfig: {
    socialLinks: [
      {
        icon: 'github',
        link: 'https://github.com/lisonge/vite-plugin-monkey',
        ariaLabel: 'vite-plugin-monkey on GitHub',
      },
    ],
    search: {
      provider: 'local',
      options: {
        locales: {
          zh: {
            translations: {
              button: {
                buttonText: '搜索',
                buttonAriaLabel: '搜索文档',
              },
              modal: {
                displayDetails: '显示详细列表',
                resetButtonTitle: '重置搜索',
                backButtonTitle: '关闭搜索',
                noResultsText: '没有找到相关结果',
                footer: {
                  selectText: '选择',
                  selectKeyAriaLabel: '回车',
                  navigateText: '导航',
                  navigateUpKeyAriaLabel: '上箭头',
                  navigateDownKeyAriaLabel: '下箭头',
                  closeText: '关闭',
                  closeKeyAriaLabel: 'Escape',
                },
              },
            },
          },
        },
      },
    },
  },
});
