/**
 * 查看以下文档了解主题配置
 * - @see https://theme-plume.vuejs.press/config/intro/ 配置说明
 * - @see https://theme-plume.vuejs.press/config/theme/ 主题配置项
 *
 * 请注意，对此文件的修改都会重启 vuepress 服务。
 * 部分配置项的更新没有必要重启 vuepress 服务，建议请在 `.vuepress/config.ts` 文件中配置
 *
 * 特别的，请不要在两个配置文件中重复配置相同的项，当前文件的配置项会被覆盖
 */

import { viteBundler } from '@vuepress/bundler-vite'
import { defineUserConfig } from 'vuepress'
import { plumeTheme } from 'vuepress-theme-plume'

export default defineUserConfig({
  base: '/JinBlog/',
  lang: 'zh-CN',
  title: 'JinBlog',
  description: '走在未知的道路上, 不许停也不能回头',

  pagePatterns: [
    '**/*.md',
    '!backend/**', // 排除 backend 目录
    '!test/**',    // 排除 test 目录
  ],

  head: [
    // 配置站点图标
    // ['link', { rel: 'icon', type: 'image/png', href: 'https://theme-plume.vuejs.press/favicon-32x32.png' }],
    ['link', { rel: 'icon', type: 'image/svg+xml', href: '/JinBlog/jade.svg' }],
  ],

  bundler: viteBundler(),
  shouldPrefetch: false, // 站点较大，页面数量较多时，不建议启用

  theme: plumeTheme({
    /* 添加您的部署域名, 有助于 SEO, 生成 sitemap */
    // hostname: 'https://your_site_url',

    /* 文档仓库配置，用于 editLink */
    docsRepo: 'https://github.com/yJader/JinBlog',
    docsDir: 'docs',
    docsBranch: 'main',

    /* 页内信息 */
    editLink: true,
    lastUpdated: {},
    contributors: {
      avatar: true,
      info: [{
        // 将历史提交中使用过的多个 Git name / email 统一为同一个贡献者
        username: 'yJader',
        name: 'yJader',
        alias: ['yJader_xx', 'yJader_r9p', 'yJader@mba', 'Jader', '亦瑾'],
        email: 'yjader@foxmail.com',
        emailAlias: [
          'yj1425840290@gmail.com',
          '76905040+yJader@users.noreply.github.com',
        ],
      }],
    },
    // changelog: false,


    /**
     * 编译缓存，加快编译速度
     * @see https://theme-plume.vuejs.press/config/theme/#cache
     */
    cache: 'filesystem',

    /**
     * 为 markdown 文件自动添加 frontmatter 配置
     * @see https://theme-plume.vuejs.press/config/theme/#autofrontmatter
     */
    // autoFrontmatter: {
    //   permalink: true,  // 是否生成永久链接
    //   createTime: true, // 是否生成创建时间
    //   title: true,      // 是否生成标题
    // },

    /* 本地搜索, 默认启用 */
    search: { provider: 'local' },

    /**
     * Algolia DocSearch
     * 启用此搜索需要将 本地搜索 search 设置为 false
     * @see https://theme-plume.vuejs.press/config/plugins/search/#algolia-docsearch
     */
    // search: {
    //   provider: 'algolia',
    //   appId: '',
    //   apiKey: '',
    //   indices: [''],
    // },

    /**
     * Shiki 代码高亮
     * @see https://theme-plume.vuejs.press/config/plugins/code-highlight/
     */
    codeHighlighter: {
      langAlias: {
        config: 'ini',
        mysql: 'sql',
        assembly: 'asm',
      },
      // twoslash: true, // 启用 twoslash
      // whitespace: true, // 启用 空格/Tab 高亮
      // lineNumbers: true, // 启用行号
    },

    /* 文章字数统计、阅读时间，设置为 false 则禁用 */
    // readingTime: true,

    /**
     * markdown
     * @see https://theme-plume.vuejs.press/config/markdown/
     */
    markdown: {
      //   abbr: true,         // 启用 abbr 语法  *[label]: content
      //   annotation: true,   // 启用 annotation 语法  [+label]: content
      //   pdf: true,          // 启用 PDF 嵌入 @[pdf](/xxx.pdf)
      //   caniuse: true,      // 启用 caniuse 语法  @[caniuse](feature_name)
      //   plot: true,         // 启用隐秘文本语法 !!xxxx!!
      //   bilibili: true,     // 启用嵌入 bilibili视频 语法 @[bilibili](bid)
      //   youtube: true,      // 启用嵌入 youtube视频 语法 @[youtube](video_id)
      //   artPlayer: true,    // 启用嵌入 artPlayer 本地视频 语法 @[artPlayer](url)
      //   audioReader: true,  // 启用嵌入音频朗读功能 语法 @[audioReader](url)
      //   icon: { provider: 'iconify' },        // 启用内置图标语法  ::icon-name::
      //   table: true,        // 启用表格增强容器语法 ::: table
      //   codepen: true,      // 启用嵌入 codepen 语法 @[codepen](user/slash)
      //   replit: true,       // 启用嵌入 replit 语法 @[replit](user/repl-name)
      //   codeSandbox: true,  // 启用嵌入 codeSandbox 语法 @[codeSandbox](id)
      //   jsfiddle: true,     // 启用嵌入 jsfiddle 语法 @[jsfiddle](user/id)
      //   npmTo: true,        // 启用 npm-to 容器  ::: npm-to
      //   demo: true,         // 启用 demo 容器  ::: demo
      //   collapse: true,     // 启用折叠容器  ::: collapse
      //   repl: {             // 启用 代码演示容器
      //     go: true,         // ::: go-repl
      //     rust: true,       // ::: rust-repl
      //     kotlin: true,     // ::: kotlin-repl
      //     python: true,     // ::: python-repl
      //   },
      math: {             // 启用数学公式
        type: 'katex',
        strict: false, // 暂时关闭严格模式，避免部分公式报错
      },
      //   chartjs: true,      // 启用 chart.js
      //   echarts: true,      // 启用 ECharts
      mermaid: true,       // 启用 Mermaid 图表
      //   flowchart: true,    // 启用 flowchart
      //   image: {
      //     figure: true,     // 启用 figure
      //     lazyload: true,   // 启用图片懒加载
      //     mark: true,       // 启用图片标记
      //     size: true,       // 启用图片大小
      //   },
      //   include: true,      // 在 Markdown 文件中导入其他 markdown 文件内容
      //   imageSize: 'local', // 启用 自动填充 图片宽高属性，避免页面抖动
    },

    /**
     * 水印
     * @see https://theme-plume.vuejs.press/guide/features/watermark/
     */
    // watermark: true,

    /**
     * 评论 comments
     * @see https://theme-plume.vuejs.press/guide/features/comments/
     */
    // comment: {
    //   provider: '', // "Artalk" | "Giscus" | "Twikoo" | "Waline"
    //   comment: true,
    //   repo: '',
    //   repoId: '',
    //   category: '',
    //   categoryId: '',
    //   mapping: 'pathname',
    //   reactionsEnabled: true,
    //   inputPosition: 'top',
    // },

    /**
     * 资源链接替换
     * @see https://theme-plume.vuejs.press/guide/features/replace-assets/
     */
    // replaceAssets: 'https://cdn.example.com',

    /**
     * 加密功能
     * @see https://theme-plume.vuejs.press/guide/features/encryption/
     */
    // encrypt: {},

    /**
     * 启用 llmstxt 插件，用于为大语言模型提供更友好的内容
     * @see https://theme-plume.vuejs.press/guide/features/llmstxt/
     */
    // llmstxt: {
    //   locale: '/',    // 默认仅为主语言生成 llms 友好内容
    // }
  }),

  // 核心修复代码：扩展 Markdown 配置
  extendsMarkdown: (md) => {
    md.use((md) => {
      md.core.ruler.push('fix_all_relative_paths', (state) => {
        state.tokens.forEach((token) => {
          // 1. 处理 Markdown 标准图片语法 ![alt](url)
          if (token.type === 'inline' && token.children) {
            token.children.forEach((child) => {
              if (child.type === 'image') {
                const src = child.attrGet('src');
                // 判断逻辑：如果不以 / (绝对路径), . (相对路径), @ (别名), http (网络图) 开头
                if (src &&
                  !src.startsWith('/') &&
                  !src.startsWith('.') &&
                  !src.startsWith('@') &&
                  !src.startsWith('http')) {
                  child.attrSet('src', './' + src);
                }
              }
              // 2. 处理行内 HTML <img> 标签
              if (child.type === 'html_inline') {
                child.content = replaceImgSrc(child.content);
              }
            });
          }

          // 3. 处理块级 HTML <img> 标签
          if (token.type === 'html_block') {
            token.content = replaceImgSrc(token.content);
          }
        });
      });
    });
  },
})

// 辅助函数：正则替换 src="..."
function replaceImgSrc(content) {
  // 正则含义：匹配 src=" 开头，且后续内容不是 / . @ http 开头的字符串
  return content.replace(/src="(?!\/|\.|@|http)([^"]*)"/g, 'src="./$1"');
}
