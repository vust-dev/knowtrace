<p align="center">
  <img src="docs/assets/knowtrace.png" width="112" height="112" alt="知迹 · 折页成迹">
</p>

<h1 align="center">知迹 · KnowTrace</h1>

<p align="center">
  <strong>让每一次思考都有迹可循。</strong>
</p>

<p align="center">
  为个人与团队打造的自托管知识库。把零散的备忘整理成文章，留住每次决策的来龙去脉。
</p>

<p align="center">
  <a href="#快速开始">快速开始</a>　·　<a href="https://vust-dev.github.io/knowtrace/">使用文档</a>　·　<a href="skills/knowtrace/SKILL.md">KnowTrace Skill</a>　·　<a href="https://hub.docker.com/r/guowenju/knowtrace">Docker Hub</a>　·　<a href="https://vust-dev.github.io/knowtrace/changelog.html">版本日志</a>　·　<a href="LICENSE">AGPL-3.0-only 许可</a>
</p>

<p align="center">
  💬 知迹官方 QQ 交流群：<strong>7633392</strong>
</p>

![知迹 Web 登录页，左侧为知识卡片插画，右侧为登录表单](docs/assets/login.png)

## 半年后，还能找到当时的答案

一份流程改了三次，新同事想知道今天该怎么做，老同事想弄清当初为什么改。知迹把现行方案和历次修订放在同一篇文章里，方便大家从不同的问题出发，找到各自需要的答案。

| 你想做什么           | 在知迹里怎么做                                                                             |
| -------------------- | ------------------------------------------------------------------------------------------ |
| 记下一个想法         | 先记入备忘录，再转为新文章或追加到已有文章，成功后原备忘自动删除。                                 |
| 整理项目资料         | 用工作空间、项目和多级目录归档。编写 Markdown 时可分屏预览、粘贴截图、绘制 Mermaid 图表。  |
| 找到当时的依据       | 全文检索文章和备忘，单独搜索历史版本。对比任意两次修订，查看变更原因、适用版本和生效时间。 |
| 引用一份方案         | 操作手册可以跟随最新修订，会议纪要可以固定引用当天讨论的版本。                             |
| 分享给团队或外部读者 | 为成员分配角色，或为指定修订创建限时链接，按需设置访问密码和附件下载权限。                 |

## 让 AI 智能体查阅项目资料

通过 [KnowTrace Skill](skills/knowtrace/SKILL.md)，你可以让智能体在授权范围内检索文章、回看修订、整理备忘和更新文档。准备交接时，可以请智能体对照两版流程整理变化。

> 帮我查一下项目的验收流程。和上一版相比，哪些步骤变了？请附上两版原文的链接。

准备好 Python 3.11 或更高版本，按[安装指南](https://vust-dev.github.io/knowtrace/ai/)连接服务并核对授权。

## 快速开始

安装 Docker 和 Docker Compose 后，将以下内容保存为 `compose.yaml`。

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

在 `compose.yaml` 所在目录运行以下命令启动服务。

```sh
docker compose up -d
```

在本机浏览器中打开 <http://localhost:8000>，首次访问时按提示创建系统管理员账号。如果部署在远程服务器上，请将 `localhost` 换成服务器地址。

数据库和附件保存在宿主机的 `./data` 目录中。更新容器时请保留该目录。知迹支持离线运行、在线备份和全站迁移。

## 使用文档

- [Docker 部署](https://vust-dev.github.io/knowtrace/guide/) · [Linux 单文件部署](https://vust-dev.github.io/knowtrace/guide/linux.html) · [首次初始化](https://vust-dev.github.io/knowtrace/guide/setup.html)
- [工作空间与项目](https://vust-dev.github.io/knowtrace/usage/) · [从备忘到文章](https://vust-dev.github.io/knowtrace/usage/articles.html) · [历史修订](https://vust-dev.github.io/knowtrace/usage/history.html) · [协作室与分享](https://vust-dev.github.io/knowtrace/usage/team.html)
- [安装 KnowTrace Skill](https://vust-dev.github.io/knowtrace/ai/) · [绑定仓库与项目记忆](https://vust-dev.github.io/knowtrace/ai/context.html)
- [反向代理](https://vust-dev.github.io/knowtrace/operations/) · [备份与恢复](https://vust-dev.github.io/knowtrace/operations/backup.html) · [版本升级](https://vust-dev.github.io/knowtrace/operations/upgrade.html) · [常见问题](https://vust-dev.github.io/knowtrace/faq/)

在仓库根目录使用 Node.js 24 和 pnpm 12.29.0 运行 `pnpm --dir docs install --frozen-lockfile`，然后执行 `pnpm --dir docs dev` 可本地预览文档。
