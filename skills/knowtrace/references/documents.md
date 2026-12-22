# 文章、目录、备忘与附件

## 文章

下列示例省略公共前缀 `python3 "$KT" --json`。使用实际返回的 ID。可用 `命令 --help` 查看参数。

1. 用 `search "关键词" --kind document` 定位，再用 `doc list` 核对标题、目录和重名。搜索也匹配正文，每页最多 100 条，翻页用 `--offset 100`。多个可能目标时展示标题、目录或链接，请用户选择。
2. 新建前查重。用 `doc create --title "标题" --file 正文路径`，按需加 `--folder 目录ID`、`--tags 标签1 标签2`、`--product-version 版本`。正文为 UTF-8 Markdown，`--file -` 从标准输入读取。
3. 更新前用 `doc get 文章ID` 阅读全文。保留无关内容，用 `doc update 文章ID --base 基准ID --file 完整正文路径 --summary "本次变更"`，基准取刚读取的 `base_revision_id`。只改元数据时省略正文，只传需要修改的属性。冲突时重新读取并核对，禁止直接换用新基准覆盖。
4. 用 `doc link 文章ID` 的 `markdown` 插入引用。固定历史版本时先用 `doc history 文章ID`、`doc revision 文章ID 修订ID` 核对，再给 link 加 `--revision 修订ID`。
5. 用户明确要求删除且唯一匹配时，读取文章并用 `doc backlinks 文章ID` 检查引用，直接执行 `doc delete 文章ID --base 基准ID` 移入回收站。报告当前项目可见的受影响引用，无需重复确认。不能彻底删除。

写入后用 get 或 list 核实结果，回复项目、标题、修订号和阅读链接。请求超时先核查是否已保存，避免重复创建。

## 目录、备忘与附件

- `folder tree` 查看结构。使用 `folder create --name 名称 [--parent 目录ID]`、`folder rename 目录ID --name 新名称`、`folder move 目录ID --parent root`。只对用户指定的空目录执行 `folder delete 目录ID`。
- `memo list`、`memo get 备忘ID` 核对内容。`memo create --title 标题 --file 路径` 新增，`memo update 备忘ID --file 路径` 更新。archive 和 unarchive 用于归档和恢复。用 `memo convert 备忘ID` 沉淀为新文章，追加到已有文章须先阅读原文并加 `--document 文章ID --base 基准ID`。
- `attachment list` 查重，`attachment link 附件ID` 获取引用。`attachment upload 文件路径` 直接保存正式附件，使用返回的 `markdown` 写入指定文章。若后续保存失败，告知用户已上传附件的名称和 ID。
