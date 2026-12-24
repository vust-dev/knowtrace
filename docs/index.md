---
layout: home
markdownStyles: false
title: 首页
titleTemplate: 知迹 · KnowTrace
hero:
  name: 知迹 · KnowTrace
  text: 让每一次思考都有迹可循。
  tagline: 面向个人与团队的开源自托管知识库。<br>从一条备忘开始，留住每次决策的来龙去脉。
  image:
    src: /knowtrace.png
    alt: 知迹标志，书页折成字母 K
  actions:
    - theme: brand
      text: 快速开始
      link: /guide/
    - theme: alt
      text: 使用指南
      link: /usage/
    - theme: alt
      text: GitHub
      link: https://github.com/vust-dev/knowtrace
features:
  - icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 19V5a2 2 0 0 1 2-2h14v14H6a2 2 0 0 0 0 4h14M9 8h7m-7 4h4"/></svg>'
    title: 知识管理
    details: 随手记下排查线索，再整理成 Markdown 文章，配上截图、流程图和相关资料。
    link: /usage/articles
  - icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 11a9 9 0 1 1 2 7M3 5v6h6m3-4v5l4 2"/></svg>'
    title: 版本追溯
    details: 对比任意两次修订，查明改动原因、适用版本，以及当时采用的方案。
    link: /usage/history
  - icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="8" r="4"/><path d="M2 21v-2a6 5 0 0 1 6-5h2a6 5 0 0 1 6 5v2m0-17a4 4 0 0 1 0 8m2 3q4 1 4 6"/></svg>'
    title: 团队协作
    details: 在协作室讨论跨项目问题，把确认过的结论写入手册，分享给需要的人。
    link: /usage/team
  - icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 4Q10 12 2 13q8 1 8 9 1-8 9-9-8-1-9-9ZM19 2v6m-3-3h6"/></svg>'
    title: AI 智能体
    details: 通过 KnowTrace Skill 让助手查阅授权资料，了解项目约定，回答时附上原文。
    link: /ai/
  - icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2" y="3" width="20" height="7" rx="2"/><rect x="2" y="14" width="20" height="7" rx="2"/><path d="M6 6.5h.5M6 17.5h.5"/></svg>'
    title: 自托管
    details: 用 Docker 或 Linux 单文件部署到自己的服务器，内网环境也能检索全文。
    link: /guide/
  - icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2 3 6v5q0 7 9 11 9-4 9-11V6ZM8 12l3 3 5-6"/></svg>'
    title: 数据安全
    details: 按角色分配权限，设置分享期限。通过在线备份和全站迁移保留文章与附件。
    link: /operations/backup
---

<script setup>
import CommunityCard from './.vitepress/theme/CommunityCard.vue'
</script>

<div class="community-wrap">
  <CommunityCard />
</div>
