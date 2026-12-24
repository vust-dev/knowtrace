import { Input } from "./Fields";
import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button, Modal, Spin } from "antd";
import {
  ArrowLeftOutlined,
  ArrowUpOutlined,
  BookOutlined,
  CodeOutlined,
  FileTextOutlined,
  HeartOutlined,
  HomeOutlined,
  RightOutlined,
  SearchOutlined,
} from "@ant-design/icons";
import logo from "../../docs/assets/knowtrace.png";
import "./About.css";

type Build = {
  version: string;
  revision: string;
  repository_url: string;
  license: string;
  notice: string;
};
type Entry = {
  name: string;
  version: string;
  license: string;
  text: string;
  url: string;
};
const homepage = "https://vust-dev.github.io/knowtrace/";
const filters = ["全部", "服务端", "Web", "字体与资源"] as const;
type Component = Entry & { group: (typeof filters)[number] };
const credits: Record<string, [string, string]> = {
  axum: ["Axum", "接收每一次阅读和编辑请求。"],
  tokio: ["Tokio", "让多人能够同时阅读与协作。"],
  SQLite: ["SQLite", "保存文章与每一次修订。"],
  sqlx: ["SQLx", "查询知识，管理数据结构的演进。"],
  react: ["React", "构建工作台与编辑界面。"],
  antd: ["Ant Design", "提供表单、对话框与交互控件。"],
  "react-markdown": ["React Markdown", "排版并呈现 Markdown 正文。"],
  mermaid: ["Mermaid", "让文字成为流程图和时序图。"],
  "@fontsource-variable/noto-sans-sc": ["Noto Sans SC", "细致呈现每一个汉字。"],
};

/** 只读取本实例随构建交付的资源，外链由读者主动打开。 */
async function local<T>(file: string): Promise<T> {
  const response = await fetch("/" + file + ".json", { mode: "same-origin" });
  if (!response.ok) throw new Error(file);
  return response.json();
}

/** 清单只在打开致谢页时加载，按来源保留同名组件和不同版本。 */
async function components(): Promise<Component[]> {
  const [server, web] = await Promise.all([
    local<Entry[]>("server-notices"),
    local<Entry[]>("web-notices"),
  ]);
  const rows: Component[] = [
    ...server.map((e) => ({ ...e, group: "服务端" as const })),
    ...web.map((e): Component => ({
      ...e,
      group:
        e.name.startsWith("@fontsource") ||
        e.name.startsWith("@ant-design/icons")
          ? "字体与资源"
          : "Web",
    })),
  ];
  return rows.sort(
    (a, b) =>
      a.name.localeCompare(b.name) ||
      a.version.localeCompare(b.version, undefined, { numeric: true }),
  );
}

/** 外部项目在新标签中打开，保留当前文章或清单的阅读位置。 */
function External({
  url,
  label,
  title,
}: {
  url: string;
  label: string;
  title?: string;
}) {
  return (
    <a
      href={url}
      title={title}
      target="_blank"
      rel="noopener noreferrer"
      referrerPolicy="no-referrer"
    >
      {label} <ArrowUpOutlined rotate={45} />
    </a>
  );
}

/** 将原文放在独立对话框，返回列表时保留搜索、筛选和滚动位置。 */
function Terms({ entry, close }: { entry: Component; close: () => void }) {
  return (
    <Modal
      open
      centered
      width={760}
      footer={null}
      title="组件许可与版权声明"
      onCancel={close}
    >
      <div className="kt-about-scroll" data-ui="component-license" tabIndex={0}>
        <h2>
          <External url={entry.url} label={entry.name} />
        </h2>
        <p>
          {entry.group} · {entry.version} · {entry.license}
        </p>
        {credits[entry.name] && <p>{credits[entry.name][1]}</p>}
        <pre>{entry.text}</pre>
      </div>
    </Modal>
  );
}

/** 核心项目与完整清单复用同一批版本和授权信息。 */
function Acknowledgements({ items }: { items: Component[] }) {
  const [term, setTerm] = useState("");
  const [filter, setFilter] = useState<(typeof filters)[number]>("全部");
  const [selected, select] = useState<Component>();
  const listStart = useRef<HTMLDivElement>(null);
  const query = term.trim().toLowerCase();
  const rows = items.filter(
    (e) =>
      (filter === "全部" || filter === e.group) &&
      [e.name, e.license, credits[e.name]?.[0]].some((value) =>
        value?.toLowerCase().includes(query),
      ),
  );
  return (
    <>
      <section className="kt-thanks" data-slot="thanks">
        <HeartOutlined />
        <h2>致敬开源</h2>
        <p>每一页知识的背后，都有无数人默默贡献的代码。</p>
        <p>
          知迹建立在众多优秀的开源项目之上。从文字的呈现，到数据的保存，每一次阅读与记录，都离不开这些开源成果。
        </p>
        <p>感谢所有开源项目的作者、维护者和贡献者。</p>
        <strong>愿知识自由流动，愿每一份贡献都有迹可循。</strong>
      </section>
      <div className="kt-about-heading">
        <h3>核心项目</h3>
        <Button
          type="link"
          onClick={() => {
            listStart.current?.scrollIntoView({ block: "start" });
            listStart.current
              ?.querySelector("input")
              ?.focus({ preventScroll: true });
          }}
        >
          查看全部组件 ↓
        </Button>
      </div>
      <p>
        知迹服务端使用 <External url="https://rust-lang.org/" label="Rust" />{" "}
        编写，借助它的类型系统保障内存安全。
      </p>
      <div className="kt-credits">
        {Object.entries(credits).map(([name, [title, description]]) => {
          const entry = items.find((item) => item.name === name);
          return (
            entry && (
              <section key={name}>
                <External url={entry.url} label={title} />
                <p>{description}</p>
                <button onClick={() => select(entry)}>
                  {entry.version} · {entry.license}
                </button>
              </section>
            )
          );
        })}
      </div>
      <div ref={listStart} />
      <section className="kt-filters" data-slot="filters">
        <div className="kt-about-heading">
          <h3>全部开源组件</h3>
          <small aria-live="polite">{rows.length} 项</small>
        </div>
        <Input
          allowClear
          prefix={<SearchOutlined />}
          value={term}
          onChange={(e) => {
            setTerm(e.target.value);
            listStart.current?.scrollIntoView({ block: "start" });
          }}
          aria-label="搜索组件或许可证"
          placeholder="搜索组件名称或许可证"
        />
        <div>
          {filters.map((value) => (
            <button
              key={value}
              aria-pressed={filter === value}
              onClick={() => {
                setFilter(value);
                listStart.current?.scrollIntoView({ block: "start" });
              }}
            >
              {value}
            </button>
          ))}
        </div>
      </section>
      <div data-slot="components">
        {rows.map((e) => (
          <button
            className="kt-component"
            key={e.group + e.name + "@" + e.version}
            onClick={() => select(e)}
          >
            <span>
              {e.name}
              <small>
                {e.group} · {e.version}
              </small>
            </span>
            <span>{e.license}</span>
            <RightOutlined />
          </button>
        ))}
      </div>
      {!rows.length && (
        <p>
          没有匹配的组件。
          <Button
            type="link"
            onClick={() => {
              setTerm("");
              setFilter("全部");
            }}
          >
            清空搜索和筛选
          </Button>
        </p>
      )}
      {selected && <Terms entry={selected} close={() => select(undefined)} />}
    </>
  );
}

/** 在工作台上方展示关于信息，关闭后继续编辑原文章。 */
export default function About({ close }: { close: () => void }) {
  const [view, setView] = useState<"关于知迹" | "开源许可证" | "开源软件声明">(
    "关于知迹",
  );
  const build = useQuery({
    queryKey: ["about-build"],
    queryFn: () => local<Build>("about"),
    retry: false,
    staleTime: Infinity,
  });
  const list = useQuery({
    queryKey: ["about-components"],
    queryFn: components,
    enabled: view === "开源软件声明",
    retry: false,
    staleTime: Infinity,
  });
  const info = build.data;
  const pending = view === "开源软件声明" ? list : build;
  const revision =
    info?.revision && /^[0-9a-f]{7,40}$/i.test(info.revision)
      ? info.revision
      : "";
  return (
    <Modal
      open
      centered
      width={view === "关于知迹" ? 440 : 820}
      title={
        <div className="kt-about-title">
          {view !== "关于知迹" && (
            <Button
              type="text"
              icon={<ArrowLeftOutlined />}
              aria-label="返回关于知迹"
              onClick={() => setView("关于知迹")}
            />
          )}
          {view}
        </div>
      }
      footer={null}
      onCancel={close}
    >
      <div
        key={view}
        data-page="about"
        className="kt-about-scroll"
        tabIndex={0}
      >
        {pending.isError ? (
          <p>
            暂时无法加载本地声明。
            <Button onClick={() => void pending.refetch()}>重试</Button>
          </p>
        ) : pending.isPending ? (
          <Spin />
        ) : view === "开源软件声明" && list.data ? (
          <Acknowledgements items={list.data} />
        ) : view === "开源许可证" && info ? (
          <>
            <h2>知迹 · AGPL-3.0-only</h2>
            <pre>{info.notice}</pre>
            <pre>{info.license}</pre>
          </>
        ) : (
          info && (
            <>
              <section className="kt-brand-panel">
                <img src={logo} width={80} height={80} alt="折页成迹" />
                <h2>知迹 KnowTrace</h2>
                <span>
                  v{info.version}
                  {revision && (
                    <>
                      {" · "}
                      <External
                        url={info.repository_url + "/tree/" + revision}
                        label={revision.slice(0, 7)}
                        title="查看当前构建对应的源代码"
                      />
                    </>
                  )}
                </span>
                <p>让每一次思考都有迹可循。</p>
              </section>
              <div className="kt-about-links">
                <div>
                  <HomeOutlined />
                  <External url={homepage} label="项目主页" />
                </div>
                <div>
                  <BookOutlined />
                  <External
                    url={homepage + "changelog.html"}
                    label="版本日志"
                  />
                </div>
                <div>
                  <CodeOutlined />
                  <External
                    url={info.repository_url + "/tree/main"}
                    label="获取源代码"
                  />
                </div>
                <button onClick={() => setView("开源许可证")}>
                  <FileTextOutlined />
                  开源许可证
                  <RightOutlined />
                </button>
                <button onClick={() => setView("开源软件声明")}>
                  <HeartOutlined />
                  开源软件声明
                  <RightOutlined />
                </button>
              </div>
              <div className="kt-copyright">Copyright © 2026 gwj</div>
            </>
          )
        )}
      </div>
    </Modal>
  );
}
