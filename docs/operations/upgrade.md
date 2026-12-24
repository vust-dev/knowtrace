# 版本升级

## 升级前

查看[更新日志](../changelog.md)，记录当前程序版本、数据目录和部署参数。完成一次[备份](./backup.md)并验证可以恢复。安排维护窗口，避免升级期间继续写入。

## Docker Compose

若固定了镜像标签，先在 Compose 文件中改成目标标签。保持数据目录挂载不变。

```sh
docker compose pull knowtrace
docker compose up -d knowtrace
docker compose logs --tail=100 knowtrace
```

## Linux 单文件

先停服，保留旧程序。解压新版本，执行 `./knowtrace --version` 核对版本，再使用原有的数据路径和运行用户启动。

## 验证与回退

启动时知迹会应用待执行的数据库迁移。检查启动日志和 `/api/v1/health`，登录后打开一篇旧文章，查看历史修订并下载一个附件。

如果迁移失败，停止重试，保存日志，核对版本、目录权限、磁盘空间和数据库来源。不要手动删除迁移记录。需要回退时，用原程序和升级前的备份在隔离目录恢复，避免旧程序直接打开已升级的数据库。
