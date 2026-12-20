import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Button,
  DatePicker,
  Descriptions,
  Empty,
  Grid,
  Input,
  Modal,
  Select,
  Table,
  Tabs,
  Tag,
  Alert,
} from "antd";
import type { components } from "../api.generated";
import { date, readPage } from "../api";
import { personalActions as actions } from "./actions";

type Entry = components["schemas"]["PersonalActivityEntry"];
const sources = { session: "账号会话", token: "访问令牌", unknown: "未知" };
const tabs = [
  { key: "all", label: "全部记录" },
  { key: "login", label: "登录记录" },
  { key: "agent", label: "智能体操作" },
];
const personalActions = Object.keys(actions);

/** 同名令牌展示稳定的短标识，来源名称取自操作当时的快照。 */
function origin(row: Entry) {
  return row.token_id
    ? (row.token_name || "访问令牌") + " · " + row.token_id.slice(0, 8)
    : sources[row.source];
}

/** 页签与账号切换时销毁旧筛选、详情和页面缓存。 */
export function PersonalActivity({ userId }: { userId: string }) {
  const [scope, setScope] = useState("all");
  return (
    <section data-page="personal-activity">
      <p>
        查看你的登录记录、知识库操作及智能体代你执行的操作。部分历史操作未记录或无法识别来源。
      </p>
      <Tabs activeKey={scope} items={tabs} onChange={setScope} />
      <ActivityList key={userId + scope} userId={userId} scope={scope} />
    </section>
  );
}

/** 只保存记录编号，重新查询后按当前可见范围同步详情。 */
function ActivityList({ userId, scope }: { userId: string; scope: string }) {
  const wide = Grid.useBreakpoint().lg;
  const [page, setPage] = useState(1);
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [selected, select] = useState("");
  const [version, resetControls] = useState(0);
  const login = scope === "login",
    agent = scope === "agent";
  const path =
    "auth/me/activity?" +
    new URLSearchParams({ scope, page: String(page), ...filters });
  const { data, isError, isFetching, refetch } = useQuery({
    queryKey: ["personal-activity", userId, path],
    queryFn: () => readPage<Entry>(path),
    gcTime: 0,
    refetchOnWindowFocus: "always",
    refetchInterval: 60000,
    retry: false,
  });
  const detail = isError
    ? undefined
    : data?.rows.find((row) => row.id === selected);
  function filter(values: Record<string, string>) {
    const next = { ...filters, ...values };
    for (const key in next) if (!next[key]) delete next[key];
    setFilters(next);
    setPage(1);
    select("");
  }
  function reset() {
    setPage(1);
    setFilters({});
    resetControls(version + 1);
    select("");
  }
  const filtered = Object.keys(filters).length > 0;
  return (
    <>
      {agent && (
        <p>
          仅列出通过访问令牌完成的关键操作。令牌名称由用户填写，不能证明调用程序的身份。点击令牌或项目可筛选同类记录。{" "}
          <a href="#/settings/ai?tab=tokens">管理访问令牌</a>
        </p>
      )}
      {login && <p>仅显示成功登录。客户端 IP 不代表当前在线设备。</p>}
      <div className="center-tools" data-ui="activity-filters" key={version}>
        <DatePicker.RangePicker
          placeholder={["开始日期", "结束日期"]}
          onChange={(v) =>
            filter({
              from: v?.[0]?.startOf("day").toISOString() || "",
              to: v?.[1]?.add(1, "day").startOf("day").toISOString() || "",
            })
          }
        />
        {!login && (
          <Select
            aria-label="操作类型"
            placeholder="全部操作"
            allowClear
            showSearch={{ optionFilterProp: "label" }}
            style={{ width: 180 }}
            options={personalActions
              .filter((k) => !agent || k !== "login")
              .map((value) => ({ value, label: actions[value] }))}
            onChange={(value) => filter({ action: value || "" })}
          />
        )}
        {!agent && (
          <Select
            aria-label="操作来源"
            placeholder="全部来源"
            allowClear
            style={{ width: 140 }}
            options={Object.entries(sources)
              .filter(([value]) => !login || value !== "token")
              .map(([value, label]) => ({ value, label }))}
            onChange={(value) => filter({ source: value || "" })}
          />
        )}
        {!login && (
          <Input.Search
            maxLength={180}
            placeholder="搜索对象名称"
            allowClear
            onSearch={(v) => filter({ q: v.trim() })}
          />
        )}
        {(["token_id", "project_id"] as const).map(
          (key) =>
            filters[key] && (
              <Tag key={key} closable onClose={() => filter({ [key]: "" })}>
                {key === "token_id" ? "令牌" : "项目"} ·{" "}
                {filters[key].slice(0, 8)}
              </Tag>
            ),
        )}
        {filtered && <Button onClick={reset}>重置筛选</Button>}
      </div>
      {isError ? (
        <Alert
          type="error"
          title="操作记录加载失败"
          action={<Button onClick={() => refetch()}>重试</Button>}
        />
      ) : (
        <Table<Entry>
          data-ui="activity-table"
          rowKey="id"
          loading={isFetching}
          dataSource={data?.rows}
          tableLayout="fixed"
          locale={{
            emptyText: (
              <Empty
                description={filtered ? "没有符合条件的记录" : "暂无操作记录"}
              />
            ),
          }}
          pagination={{
            current: page,
            total: data?.total,
            pageSize: 20,
            showSizeChanger: false,
            onChange: setPage,
            showTotal: (n) => "共 " + n + " 条",
          }}
          columns={[
            {
              title: "时间",
              width: 175,
              responsive: ["lg"],
              render: (_, r) => date(r.created_at),
            },
            {
              title: "来源",
              responsive: ["lg"],
              ellipsis: true,
              render: (_, r) =>
                agent && r.token_id ? (
                  <button
                    className="activity-filter"
                    title={origin(r)}
                    onClick={() => filter({ token_id: r.token_id! })}
                  >
                    {origin(r)}
                  </button>
                ) : (
                  origin(r)
                ),
            },
            {
              title: "操作",
              responsive: ["lg"],
              width: 162,
              render: (_, r) => actions[r.action],
            },
            {
              title: login ? "客户端 IP" : "对象",
              responsive: ["lg"],
              ellipsis: true,
              render: (_, r) =>
                login ? (
                  r.client_ip || "未知"
                ) : (
                  <>
                    {r.project_name &&
                      (agent || r.kind !== "project") &&
                      (agent ? (
                        <button
                          className="activity-filter"
                          title={r.project_name}
                          onClick={() => filter({ project_id: r.project_id! })}
                        >
                          {r.project_name}
                        </button>
                      ) : (
                        r.project_name
                      ))}
                    {r.project_name && r.kind !== "project" ? " / " : ""}
                    {agent && r.kind === "project" && r.project_name
                      ? null
                      : r.target || "对象不可用"}
                  </>
                ),
            },
            {
              title: "操作记录",
              hidden: !!wide,
              render: (_, r) => (
                <>
                  <strong>{actions[r.action]}</strong> ·{" "}
                  {login ? r.client_ip || "未知" : r.target || "对象不可用"}
                  <br />
                  <small>
                    {date(r.created_at)} · {origin(r)}
                  </small>
                </>
              ),
            },
            {
              title: "详情",
              width: 80,
              render: (_, r) => (
                <Button type="link" size="small" onClick={() => select(r.id)}>
                  详情
                </Button>
              ),
            },
          ]}
        />
      )}
      <Modal
        title="操作详情"
        open={!!detail}
        footer={null}
        onCancel={() => select("")}
      >
        {detail && (
          <div data-ui="activity-detail" style={{ overflowWrap: "anywhere" }}>
            <Descriptions
              column={1}
              items={[
                { label: "时间", children: date(detail.created_at) },
                { label: "操作", children: actions[detail.action] },
                { label: "来源", children: origin(detail) },
                ...(detail.token_id
                  ? [{ label: "令牌编号", children: detail.token_id }]
                  : []),
                ...(detail.action === "login"
                  ? [
                      {
                        label: "客户端 IP",
                        children: detail.client_ip || "未知",
                      },
                    ]
                  : [
                      {
                        label: "对象",
                        children: [
                          detail.project_name !== detail.target &&
                            detail.project_name,
                          detail.target || "对象不可用",
                        ]
                          .filter(Boolean)
                          .join(" / "),
                      },
                    ]),
                { label: "记录编号", children: detail.id },
              ]}
            />
            <div className="center-tools">
              {agent && detail.token_id && (
                <Button onClick={() => filter({ token_id: detail.token_id! })}>
                  只看此令牌
                </Button>
              )}
              {agent && detail.project_id && (
                <Button
                  onClick={() => filter({ project_id: detail.project_id! })}
                >
                  只看此项目
                </Button>
              )}
              {detail.document_id && (
                <a href={"#/history/" + detail.document_id}>查看文章历史</a>
              )}
              {detail.revision_id && (
                <a
                  href={
                    "#/doc/" +
                    detail.document_id +
                    "?revision=" +
                    detail.revision_id
                  }
                >
                  查看固定修订
                </a>
              )}
              {detail.token_id && (
                <a href="#/settings/ai?tab=tokens">管理访问令牌</a>
              )}
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}
