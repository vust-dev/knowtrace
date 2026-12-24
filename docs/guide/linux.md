# Linux 单文件部署

知迹的 Linux 可执行文件已包含网页资源，运行时无需 Node.js 或 Rust。

## 下载与解压

运行 `uname -m` 查看处理器架构。在 [GitHub Releases](https://github.com/vust-dev/knowtrace/releases) 选择与系统相符的压缩包。以下示例适用于 x86_64 的 glibc 系统，使用其他版本时同步替换文件名。

```sh
tar -xzf knowtrace-v0.6.0-x86_64-unknown-linux-gnu.tar.gz
./knowtrace --version
```

如果系统使用 musl，选择对应的 musl 构建。没有适配的单文件包时，先查看 [Docker 镜像](./index.md)是否支持目标平台。

## 启动服务

以普通用户运行。将数据存到固定目录，避免更换启动目录后误用空数据库。

```sh
export KNOWTRACE_DATA="$HOME/knowtrace-data"
export KNOWTRACE_BIND=127.0.0.1:8000
./knowtrace
```

保持终端打开，在浏览器访问 [知迹](http://127.0.0.1:8000)。长期运行时，将可执行文件路径、数据目录、监听地址和运行用户写入服务管理器的配置。

## 停止与再次启动

在前台按 `Ctrl+C` 停止。新开终端时要重新设置上述环境变量。若已经有资料却再次看到初始化页，先检查数据路径，暂缓创建新账号。
