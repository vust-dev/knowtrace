/** 目录、知识库首页和目录内列表共用的即时筛选入口。 */
import { FilterFilled, FilterOutlined } from "@ant-design/icons";
import { Button, Checkbox, Popover } from "antd";
import { statuses } from "./api";
import { allStatuses, defaultStatuses, type TreeFilter } from "./treeFilter";

/** 最后一项不可取消，面板保持打开以便一次调整多个状态。 */
export function TreeStatusFilter({
  selected,
  hideEmpty,
  change,
  showAll,
}: TreeFilter) {
  const standard = hideEmpty && selected.join() === defaultStatuses.join();
  const label =
    "筛选文章状态，当前显示：" + selected.map((s) => statuses[s]).join("、");
  return (
    <Popover
      trigger="click"
      placement="bottomLeft"
      title="显示文章状态"
      content={
        <div data-ui="tree-status-options">
          {allStatuses.map((status) => (
            <Checkbox
              key={status}
              checked={selected.includes(status)}
              disabled={selected.length === 1 && selected.includes(status)}
              onChange={(e) =>
                change(
                  allStatuses.filter((s) =>
                    s === status ? e.target.checked : selected.includes(s),
                  ),
                )
              }
            >
              {statuses[status]}
            </Checkbox>
          ))}
          {selected.length === 1 && (
            <small role="status">请至少选择一种状态</small>
          )}
          <Checkbox
            data-ui="hide-empty-folders"
            checked={hideEmpty}
            onChange={(e) => change(selected, e.target.checked)}
          >
            隐藏空目录
          </Checkbox>
          <div className="row">
            <Button type="link" size="small" onClick={showAll}>
              全部显示
            </Button>
            <Button
              type="link"
              size="small"
              onClick={() => change(defaultStatuses, true)}
            >
              恢复默认
            </Button>
          </div>
        </div>
      }
    >
      <Button
        data-ui="filter-knowledge-tree"
        type="text"
        aria-label={label}
        title={label + (hideEmpty ? "，隐藏空目录" : "，显示空目录")}
        icon={standard ? <FilterOutlined /> : <FilterFilled />}
      />
    </Popover>
  );
}
