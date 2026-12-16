# KnowTrace

KnowTrace 是一个自托管项目知识库。你可以把零散的工作备忘整理成 Markdown 文章，记录每次修订的原因和适用的产品版本。遇到问题时，既能查到当前方案，也能回看当时的决策。

- **整理与检索**　用工作空间、项目和多级目录组织知识，检索文章和备忘，也可单独搜索历史版本。
- **编写与追溯**　分屏预览 Markdown，粘贴截图，绘制 Mermaid 图表，引用其他文章或指定修订。
- **协作与分享**　按角色分配权限，为指定版本创建限时分享链接，可设置访问密码和附件下载权限。
- **AI 智能体接入**　通过 [KnowTrace Skill](skills/knowtrace/SKILL.md) 在开发过程中检索和更新项目文档，按项目和操作范围授权。
- **本地部署**　数据库与附件保存在本地，支持离线运行、在线备份和全站迁移。

[Docker Hub 镜像](https://hub.docker.com/r/guowenju/knowtrace) · [版本日志](CHANGELOG.md)

## Docker Compose

```yaml
services:
  knowtrace:
    container_name: knowtrace
    image: guowenju/knowtrace:latest
    environment:
      KNOWTRACE_SECURE_COOKIE: ${KNOWTRACE_SECURE_COOKIE:-false}
      KNOWTRACE_TRUSTED_PROXIES: ${KNOWTRACE_TRUSTED_PROXIES:-}
      KNOWTRACE_PUBLIC_URL: ${KNOWTRACE_PUBLIC_URL:-}
    restart: unless-stopped
    ports:
      - "8000:8000"
    volumes:
      - ./data:/data
```
