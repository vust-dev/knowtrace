# Docker 部署

已有 Docker 和 Compose 插件时，只需一个配置文件就能启动知迹。数据库和附件都在本机，无需另外安装数据库服务。也可以选择 [Linux 单文件部署](./linux.md)。

## 创建配置文件

新建一个空目录，将以下内容保存为 `compose.yaml`。

```yaml
services:
  knowtrace:
    image: guowenju/knowtrace:latest
    restart: unless-stopped
    ports:
      - "8000:8000"
    environment:
      KNOWTRACE_SECURE_COOKIE: ${KNOWTRACE_SECURE_COOKIE:-false}
      KNOWTRACE_TRUSTED_PROXIES: ${KNOWTRACE_TRUSTED_PROXIES:-}
      KNOWTRACE_PUBLIC_URL: ${KNOWTRACE_PUBLIC_URL:-}
    volumes:
      - ./data:/data
```

需要固定版本时，在 [Docker Hub](https://hub.docker.com/r/guowenju/knowtrace/tags) 确认标签，再替换 `latest`。宿主机的 `./data` 目录会随容器重建而保留。

## 启动并验证

在配置文件所在目录运行以下命令。

```sh
docker compose up -d
docker compose ps
curl -fsS http://localhost:8000/api/v1/health
```

看到 `{"status":"ok"}` 后，在浏览器中打开知迹并完成[首次初始化](./setup.md)。

- 本机部署时，访问 `http://localhost:8000`。
- 部署在服务器或 NAS 上时，使用设备的 IP 地址，例如 `http://192.168.1.100:8000`。

如果启动失败，运行 `docker compose logs --tail=100 knowtrace` 查看原因。需要通过域名和 HTTPS 访问时，参阅[反向代理配置](../operations/index.md)。
