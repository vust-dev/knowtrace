# Changelog

本文记录 KnowTrace 各版本中值得关注的变化。

日志格式遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循[语义化版本规范（Semantic Versioning）](https://semver.org/lang/zh-CN/)。

## [Unreleased]

### Added

- **工作台侧栏**　点击「知识库」右侧箭头可收起其他导航入口，为知识目录留出更多空间。收起后可通过提醒图标直达协作室、项目记忆和我的批注，浏览器按账号记住折叠状态。
- **知识目录筛选**　目录树、知识库首页和目录内列表默认显示「有效」和「草稿」。目录树默认隐藏没有匹配文章的分支，整理目录时可关闭「隐藏空目录」。浏览器按账号和项目记住选择，打开隐藏文章时会在目录树中临时定位。[#29](https://github.com/vust-dev/knowtrace/issues/29)

### Fixed

- **知识目录刷新**　其他端更新文章后，点击「刷新知识目录」可同步当前阅读的最新版或文章历史。固定修订保持原版本，编辑中的内容不受影响。[#30](https://github.com/vust-dev/knowtrace/issues/30)

## [0.4.1](https://github.com/vust-dev/knowtrace/compare/v0.4.0...v0.4.1) - 2026-12-20

### Changed

- **服务日志**　访问文件与容器日志统一为单行文本，优先显示请求方法、路由、响应状态和耗时。可用完整请求 ID 关联审计日志。采集旧格式的工具需同步调整。

## [0.4.0](https://github.com/vust-dev/knowtrace/compare/v0.3.0...v0.4.0) - 2026-12-20

### Added

- **知识目录**　可拖动目录和文章调整层级与同组顺序，项目成员共享排序。[#25](https://github.com/vust-dev/knowtrace/issues/25)
- **协作室**　支持发送、预览和转存原图，整理知识时可选图。Skill 按明确指定的范围读写图片。[#26](https://github.com/vust-dev/knowtrace/issues/26)
- **知识共享**　空间所有者可配置公共知识、项目关联和共享记忆。检索支持按范围查看来源，智能体按授权同步变更。[#27](https://github.com/vust-dev/knowtrace/issues/27)
- **空间与项目描述**　空间所有者可填写用途和知识范围，成员可在管理页和切换器查看，授权智能体可按需读取。[#28](https://github.com/vust-dev/knowtrace/issues/28)

### Changed

- **Skill 检索**　默认只搜索有效文章，保留备忘和附件。追溯旧方案时可指定文章状态或查询全部状态。

### Fixed

- **工作台**　工作空间和项目名称较长时，顶部会利用可用空间显示名称，展开列表即可查看完整名称。[#24](https://github.com/vust-dev/knowtrace/issues/24)

## [0.3.0](https://github.com/vust-dev/knowtrace/compare/v0.2.0...v0.3.0) - 2026-12-20

### Added

- **协作室**　与团队和智能体实时讨论，提及成员、引用文章的固定版本，并将讨论整理为知识。跨仓库联调无需更改项目绑定。[#20](https://github.com/vust-dev/knowtrace/issues/20)
- **消息通知**　工作台分别显示协作室未读总数和提及数。被 @ 时，点击提醒即可进入对应协作室。[#21](https://github.com/vust-dev/knowtrace/issues/21)
- **知识目录**　可手动刷新当前项目的目录和文章列表，同步查看最近更新，无需刷新浏览器。
- **操作记录**　在个人设置中查看自己的登录、知识库操作和智能体代办记录，按令牌或项目追踪变更。[#23](https://github.com/vust-dev/knowtrace/issues/23)

### Changed

- **输入校验**　名称、标签和文章信息超限时会提示字符数并保留输入。[#22](https://github.com/vust-dev/knowtrace/issues/22)

### Fixed

- **AI 接入**　在对话中可直接选择知识库项目，无需绑定 Git 仓库。临时查询其他项目不改变原有绑定。[#19](https://github.com/vust-dev/knowtrace/issues/19)

## [0.2.0](https://github.com/vust-dev/knowtrace/compare/v0.1.0...v0.2.0) - 2026-12-20

### Added

- **AI 接入**　在系统设置中查看 Skill 接入指南、项目记忆和跨端协作示例，并在「AI 接入 → 访问令牌」管理授权。
- **项目记忆**　精选文章供智能体按需或始终读取，支持预览上下文、追溯变更和增量刷新。[#18](https://github.com/vust-dev/knowtrace/issues/18)
- **关于知迹**　在头像菜单查看版本和开源许可证，按名称或许可证检索第三方组件，离线阅读开源致谢与许可原文。
- **跨端个人草稿**　在「我的草稿」中集中查看、继续编辑或放弃已有文章的草稿。多端同时修改时会提示核对，避免覆盖。[#17](https://github.com/vust-dev/knowtrace/issues/17)
- **跨端批注**　支持按账号增量同步和离线重试，可单独授权智能体查询或管理本人批注。[#14](https://github.com/vust-dev/knowtrace/issues/14) [#15](https://github.com/vust-dev/knowtrace/issues/15) [#16](https://github.com/vust-dev/knowtrace/issues/16)
- **个人批注**　阅读时可为整篇文章或选中文字记录仅自己可见的想法，在「我的批注」中跨项目查找、回看原文和标记已处理。[#13](https://github.com/vust-dev/knowtrace/issues/13)
- **WebDAV 备份**　系统管理员可手动或定时备份到 WebDAV，按需加密备份并设置定时备份保留份数。每份备份均可独立离线恢复。[#12](https://github.com/vust-dev/knowtrace/issues/12)
- **用户信息卡片**　将鼠标悬停在作者、操作人或空间成员的头像和姓名上，可查看加入日期、勋章及可见的贡献统计。点击可进入个人主页。[#10](https://github.com/vust-dev/knowtrace/issues/10)
- **文章操作记录**　在历史版本页切换到「操作记录」，可查看谁在何时修改了关联、标签、目录或状态。「最近更新」同步显示操作摘要和操作人。仅调整关联不会增加修订号。[#9](https://github.com/vust-dev/knowtrace/issues/9)
- **转移项目**　同时拥有两个工作空间时，可将项目连同文章历史、附件和备忘转移到另一个空间。转移后按目标空间授权，原公开分享链接和令牌对该项目的指定授权失效，已关联的开发仓库需重新绑定。[#8](https://github.com/vust-dev/knowtrace/issues/8)
- **访问令牌**　可编辑有效令牌的名称、操作权限和授权范围，无需重新登录。按工作空间授权后，智能体也能访问该空间未来新增的项目。动态授权默认关闭。[#7](https://github.com/vust-dev/knowtrace/issues/7)
- **项目与空间清理**　空间所有者可预览已删除项目的数据量，输入项目名称后彻底删除。清空正常项目和已删除项目后，可输入空间名称彻底删除空空间。[#3](https://github.com/vust-dev/knowtrace/issues/3) [#4](https://github.com/vust-dev/knowtrace/issues/4)
- **搜索高亮**　搜索结果高亮匹配的标题和摘要。从结果打开文章或历史版本时，自动定位首处正文匹配，可循环跳转，按 Esc 关闭。需浏览器支持 CSS Custom Highlight API。[#2](https://github.com/vust-dev/knowtrace/issues/2)
- **Markdown 编辑**　按 `Tab` 增加缩进，按 `Shift + Tab` 减少缩进，支持选中多行批量操作。按 `Enter` 自动延续有序列表、无序列表、任务列表和引用，在空项上按 `Enter` 退出当前层级。按 `Esc` 后再按 `Tab` 可离开编辑区。[#1](https://github.com/vust-dev/knowtrace/issues/1)

### Changed

- **访问令牌**　按工作空间汇总授权，可在详情中搜索工作空间和指定项目、查看完整操作权限。
- **分享短链接**　新分享使用 16 位短码，重复复制可获得同一链接。升级后旧格式链接失效，仍需分享的文章请重新创建链接。[#11](https://github.com/vust-dev/knowtrace/issues/11)
- **限时分享**　链接失效或阅读期间到期时，页面会显示合书插画，提示读者联系分享者获取新链接。
- **工作台加载**　刷新知识库时，启动页会一直显示到目录和文章列表就绪，避免短暂白屏、重复显示加载动画或误提示目录为空。[#6](https://github.com/vust-dev/knowtrace/issues/6)
- **节日动画**　23 套主题按节日循环播放不同元素，编辑、全屏或切到后台时暂停。可选择跟随系统、始终开启或始终关闭。 [#5](https://github.com/vust-dev/knowtrace/issues/5)

### Fixed

- **最近更新**　旧文章没有操作记录时，显示当前修订的作者和头像。
- **外部资源关联**　添加时直接提示无效地址，保留输入供修改，避免错误链接进入关联列表并阻止文章保存。

## [0.1.0](https://github.com/vust-dev/knowtrace/releases/tag/v0.1.0) - 2026-12-16

KnowTrace 首次发布。团队可以把工作备忘整理成项目文档，追溯每次修订的原因和适用版本，并向外部读者分享指定版本。

### Added

- **知识整理**　按工作空间、项目和多级目录组织文章，用标签和知识状态分类。工作备忘可转为新文章，也可追加到已有文章。
- **检索**　全文搜索文章和备忘，按文件名查找附件，单独检索历史版本。
- **Markdown 编辑**　分屏预览正文，粘贴截图，绘制 Mermaid 图表。自动保存个人草稿，提交时检测版本冲突并展示差异。
- **文章引用**　跨项目和工作空间引用有权阅读的文章，可跟随最新版本或固定到指定修订。通过反向引用查找引用当前文章的文档。
- **版本追溯**　为每次修订保留完整快照，记录变更摘要、产品版本和生效时间。可对比任意两次修订，恢复历史内容时生成新版本。
- **附件与回收站**　在附件库预览图片、复制 Markdown 引用。从回收站恢复文章，或在彻底删除文章时一并清理其独占附件。
- **权限与审计**　直接或通过角色授予空间所有者、编辑者和只读权限。管理员可管理账号、交接空间所有权，按操作人、客户端 IP、请求 ID 和操作对象查询审计记录。
- **限时分享**　为指定修订创建免登录链接，可设置访问密码和附件下载权限。按空间查看访问次数，复制、重新生成或撤销链接。
- **AI 智能体接入**　通过 KnowTrace Skill 在开发仓库中检索和修订文章、管理目录、整理备忘及上传附件。每个仓库可绑定默认项目。
- **个人访问令牌**　按项目和操作授权，可单独授予创建空间或项目的权限。支持设置有效期、查看最近使用时间和撤销令牌，审计日志记录操作账号和令牌。
- **部署与备份**　支持 Docker Compose 和 Linux 单文件部署，数据库与附件保存在本地。可在线备份，或通过全站迁移在新实例中还原数据。
- **导入与导出**　导入单个 Markdown 文件，按项目导出文章、附件和清单，可选择包含历史版本。
- **节日氛围**　内置 23 套主题，离线也能按日期切换。管理员可预览主题或统一开关，个人可关闭动画、跳过本次节日或长期关闭。
