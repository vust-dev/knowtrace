# 服务配置与反向代理

## 常用环境变量

| 变量 | 用途 |
| --- | --- |
| `KNOWTRACE_DATA` | 数据目录。单文件默认使用启动目录下的 `./data`，容器使用 `/data` |
| `KNOWTRACE_BIND` | 服务监听地址，例如 `127.0.0.1:8000`。容器内保留默认监听地址 |
| `KNOWTRACE_PUBLIC_URL` | 用户访问服务的外部地址，例如 `https://knowledge.example.com` |
| `KNOWTRACE_SECURE_COOKIE` | 浏览器全部通过 HTTPS 访问时设为 `true` |
| `KNOWTRACE_TRUSTED_PROXIES` | 可信代理的 IP 或 CIDR，多个值用英文逗号分隔 |
| `KNOWTRACE_MAX_TRANSFER_SIZE_MB` | 全站迁移包大小上限，单位为 MB |

## 通过 HTTPS 提供访问

使用[快速开始](../guide/index.md)中的 Compose 文件时，可在同一台主机上部署反向代理，将域名对应的 HTTPS 请求转发到 `http://127.0.0.1:8000`。代理若位于另一个容器，需配置可达的容器网络和上游服务地址。

在 `compose.yaml` 同目录创建 `.env`，替换示例域名。确认 HTTPS 已可用再启用安全 Cookie。

```dotenv
KNOWTRACE_PUBLIC_URL=https://knowledge.example.com
KNOWTRACE_SECURE_COOKIE=true
```

代理应覆盖客户端传来的转发地址头。核对知迹实际看到的代理来源，只将可信代理加入 `KNOWTRACE_TRUSTED_PROXIES`。若客户端直连和代理请求显示为同一网关地址，先限制直连，再信任该地址。

## 应用并核对

执行 `docker compose up -d` 重新应用配置。新增变量还需在 Compose 的 `environment` 中显式传入。登录后测试分享链接的域名、上传附件和下载文件。遇到大文件上传失败时，同时检查代理的请求体大小和超时设置。
