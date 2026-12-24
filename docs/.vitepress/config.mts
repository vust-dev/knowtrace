import { defineConfig } from 'vitepress'

const repo = 'https://github.com/vust-dev/knowtrace'

// 生产和本地预览共用项目子路径，尽早发现部署后的链接问题。
export default defineConfig({
  lang: 'zh-CN',
  title: '知迹 · KnowTrace',
  description: '面向个人与团队的开源自托管知识库，记录每次决策的来龙去脉。',
  base: '/knowtrace/',
  head: [['link', { rel: 'icon', href: '/knowtrace/favicon.ico' }]],
  themeConfig: {
    logo: '/knowtrace.png',
    nav: [
      { text: '快速开始', link: '/guide/', activeMatch: '^/guide/' },
      { text: '使用指南', link: '/usage/', activeMatch: '^/usage/' },
      { text: 'AI 智能体', link: '/ai/', activeMatch: '^/ai/' },
      { text: '运维指南', link: '/operations/', activeMatch: '^/operations/' },
      { text: '常见问题', link: '/faq/' },
      { text: '更新日志', link: '/changelog' },
      { text: '社区交流', link: '/community/' },
    ],
    sidebar: [
      {
        text: '快速开始',
        items: [
          { text: 'Docker 部署', link: '/guide/' },
          { text: 'Linux 单文件部署', link: '/guide/linux' },
          { text: '首次初始化', link: '/guide/setup' },
        ],
      },
      {
        text: '使用指南',
        items: [
          { text: '工作空间与项目', link: '/usage/' },
          { text: '从备忘到文章', link: '/usage/articles' },
          { text: '检索与历史修订', link: '/usage/history' },
          { text: '协作室与分享', link: '/usage/team' },
        ],
      },
      {
        text: 'AI 智能体',
        items: [
          { text: '安装 KnowTrace Skill', link: '/ai/' },
          { text: '绑定仓库与项目记忆', link: '/ai/context' },
        ],
      },
      {
        text: '运维指南',
        items: [
          { text: '服务配置与反向代理', link: '/operations/' },
          { text: '备份与恢复', link: '/operations/backup' },
          { text: '版本升级', link: '/operations/upgrade' },
        ],
      },
      {
        text: '更多',
        items: [
          { text: '常见问题', link: '/faq/' },
          { text: '更新日志', link: '/changelog' },
          { text: '社区交流', link: '/community/' },
        ],
      },
    ],
    socialLinks: [{ icon: 'github', link: repo }],
    search: {
      provider: 'local',
      options: {
        translations: {
          button: { buttonText: '搜索文档', buttonAriaLabel: '搜索文档' },
          modal: {
            noResultsText: '未找到相关内容',
            resetButtonTitle: '清空搜索',
            displayDetails: '显示详情',
            backButtonTitle: '返回',
            footer: {
              selectText: '选择',
              navigateText: '切换',
              closeText: '关闭',
            },
          },
        },
      },
    },
    outline: { label: '本页目录', level: [2, 3] },
    docFooter: { prev: '上一篇', next: '下一篇' },
    sidebarMenuLabel: '菜单',
    returnToTopLabel: '返回顶部',
    darkModeSwitchLabel: '外观',
    lightModeSwitchTitle: '切换至浅色模式',
    darkModeSwitchTitle: '切换至深色模式',
    editLink: {
      pattern: repo + '/edit/main/docs/:path',
      text: '在 GitHub 上编辑此页',
    },
    footer: {
      message:
        '知迹 · KnowTrace　以 <a href="' +
        repo +
        '/blob/main/LICENSE">AGPL-3.0-only</a> 许可开源',
    },
  },
})
