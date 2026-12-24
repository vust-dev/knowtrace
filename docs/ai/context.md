# 绑定仓库与项目记忆

## 确认目标

在开发仓库根目录执行命令。将脚本路径换成自己的安装路径，项目 ID 从授权列表中取得。

```sh
KT="/path/to/knowtrace/scripts/knowtrace.py"
python3 "$KT" status --json
python3 "$KT" project list
```

## 临时查询或长期绑定

偶尔查询其他项目时，为本次命令指定项目即可。

```sh
python3 "$KT" --project PROJECT_ID search "订单 重试" --kind document
```

确定当前仓库长期对应这个项目后，在 Git 仓库中执行绑定，再检查工作空间、项目名称和 ID。

```sh
python3 "$KT" init --project PROJECT_ID
python3 "$KT" status --json
```

绑定只帮助选择目标，访问范围仍由账号和令牌决定。遇到项目转移或授权失效时，先确认新归属和权限。

## 使用项目记忆

把每次开发都需要遵守的约定设为「始终读取」，较长的排障手册可以设为「按需读取」。先查看清单，再加载项目上下文。

```sh
python3 "$KT" --project PROJECT_ID context --list
python3 "$KT" --project PROJECT_ID context
```

遇到需要复核的记忆时，打开最新原文，确认摘要与现行方案一致。维护共享记忆需要额外的管理权限。
