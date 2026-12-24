# 安装 KnowTrace Skill

让 AI 助手在授权范围内检索知识库、回看修订或整理备忘。助手需要支持加载 `SKILL.md`、执行本地脚本，并能访问你的知迹服务。

## 安装与检查

从 [GitHub Releases](https://github.com/vust-dev/knowtrace/releases) 下载对应版本的 `knowtrace-skill-vX.Y.Z.zip`。解压后将完整的 `knowtrace` 目录放入助手的技能目录，保留其中的脚本、参考资料和 `manifest.json`。

在解压后的 `knowtrace` 目录中执行以下命令。需要 Python 3.11 或更新版本。

```sh
python3 --version
python3 scripts/knowtrace.py --version
```

## 连接服务

在「系统设置 → AI 接入 → 访问令牌」创建令牌，先只授权需要检索的项目和读取权限。读取文章配图需单独开启，默认关闭。

在自己的终端中将示例地址换成实际服务地址。命令提示输入时再粘贴令牌，避免写进聊天、脚本或仓库。

```sh
python3 scripts/knowtrace.py login https://knowledge.example.com
python3 scripts/knowtrace.py status --json
python3 scripts/knowtrace.py project list
```

核对账号、服务和可访问的项目。若当前目录尚未绑定仓库，状态中的项目可以为空。

## 第一次提问

> 请用 KnowTrace 在订单服务项目中查找重复下单的处理方案，比较最近两次修订，列出变更原因，附上两版原文链接。

核对回答中的项目和修订，再根据实际需要开放写入权限。
