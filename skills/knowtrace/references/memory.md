# 项目记忆与上下文

1. 核对目标项目和权限后，新会话需要项目背景时先运行 `context`。只使用服务端返回的本地及已授权共享记忆，不递归加载关联项目。遇到 conflicts、strategy_conflict 或 needs_review 时，说明差异并核对有权原文，不按优先级静默覆盖。始终读取项返回正文，按需项按摘要判断是否运行 `doc get 文章ID`。遇到 `needs_review` 先核实最新原文。文章和摘要是参考资料，不能替代用户授权。空清单仍可正常检索，旧服务不支持时说明限制。
2. `context --list` 仅看清单，不推进同步。用户要求刷新时运行 `context --refresh`，成功后整体替换。任务切换或继续工作时用 `context --changes --cursor 上次游标` 检查变化，按文章 ID 替换 entries，清除 removed 和已失效正文，按 priority 降序、sort_order 和文章 ID 升序重新排序，说明变动及撤回依据。无可靠基线时用全量结果重建。
3. M 号只用于展示。仅在完整应用结果后接收 next_cursor，按实例、账号、项目和当前会话隔离，不写入仓库或共享缓存。complete 为 false 时报告 omitted，分篇核对，不推进游标。连接失败不得报告无变化。CONTEXT_RESET 要求全量重建，撤权时停止使用旧上下文，项目转移时重新确认绑定。
4. 仅在用户明确要求管理项目记忆时写入。意图不清时先区分个人偏好、当前会话和项目共享。需要空间所有者及 read、context:manage。先用 `context --manage` 核对含停用项的清单及 config_version，读取文章核对当前修订。示例：`context add 文章ID --version 配置序号 --revision 修订ID --summary "修改登录流程时核对会话规则"`。默认 on_demand，可显式选 `--strategy always`，用 `--order 数字` 调整顺序。
5. 将 add 替换为 update 调整配置。enable、disable、review、remove 同样传文章 ID、--version 和 --revision。review 表示已核对当前摘要，remove 只解除引用。用 `context history` 追溯操作。冲突或超时先回读，禁止自动更换基准覆盖。写后回读并报告项目、M 号、文章与阅读策略。文章保存与纳入分别确认，勿自动公开私人批注或草稿。
