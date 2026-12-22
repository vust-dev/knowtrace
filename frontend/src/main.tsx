import { fieldRule, fieldCount } from "./fieldLimits";
import "@fontsource-variable/noto-sans-sc";
import { createRoot } from "react-dom/client";
import { createHashRouter, RouterProvider, Routes, Route } from "react-router";
import { QueryClientProvider, useQuery } from "@tanstack/react-query";
import { Button, ConfigProvider, Form, Input } from "antd";
import dayjs from "dayjs";
import "dayjs/locale/zh-cn";
import zhCN from "antd/locale/zh_CN";
import {
  ArrowRightOutlined,
  ReloadOutlined,
  LoadingOutlined,
  UserOutlined,
  LockOutlined,
} from "@ant-design/icons";
import { lazy, Suspense, useEffect, useState } from "react";
import { onUploadRemoved, removeDraftUpload } from "./localDrafts";
import { query, request, report, ApiError, type User } from "./api";
import {
  Festivals,
  Decoration,
  Greeting,
  GuestDismiss,
  type Status,
} from "./festivals/Festivals";
import { untilMidnight } from "./festivals/calendar";
import { Brand } from "./Brand";
import "./style.css";

dayjs.locale("zh-cn");
const ContributionProvider = lazy(() =>
  import("./Contributions").then((m) => ({ default: m.ContributionProvider })),
);
const ContributionPage = lazy(() => import("./ContributionPage"));
const Center = lazy(() =>
  import("./center/Center").then((m) => ({ default: m.Center })),
);
const loadWorkspace = () => import("./Workspace");
const Workspace = lazy(() =>
  loadWorkspace().then((m) => ({ default: m.Workspace })),
);
const RestoreInstance = lazy(() =>
  import("./Transfer").then((m) => ({ default: m.RestoreInstance })),
);
const SharedReader = lazy(() =>
  import("./SharedReader").then((m) => ({ default: m.SharedReader })),
);

function KnowledgeArt() {
  return (
    <svg className="art" viewBox="0 0 640 380" fill="none" aria-hidden>
      <defs>
        <linearGradient id="page" x2="1" y2="1">
          <stop stopColor="#fff" />
          <stop offset="1" stopColor="#daf4e8" />
        </linearGradient>
        <pattern id="dots" width="22" height="22" patternUnits="userSpaceOnUse">
          <circle cx="2" cy="2" r="1.4" fill="#7eaf9e" />
        </pattern>
      </defs>
      <rect width="640" height="380" fill="url(#dots)" opacity=".45" />
      <path
        d="M0 244L204 348 604 145 435 58 35 262M0 110L469 351 641 266"
        stroke="#9dc7b6"
        strokeDasharray="6 6"
      />
      <g transform="translate(320 180) scale(1 .51) rotate(45)">
        {[70, 35, 0].map((n, i) => (
          <rect
            key={n}
            x={-142 + n}
            y={-142 + n}
            width="284"
            height="284"
            rx="24"
            fill={["#0e6c5c", "#6cc6a3", "url(#page)"][i]}
            stroke="#145e51"
            strokeWidth="2"
          />
        ))}
        <rect x="-100" y="-95" width="62" height="62" rx="10" fill="#0a7963" />
        <path
          d="M-11-82h98m-98 26h70M-96 3H94M-96 38H94M-96 73H34"
          stroke="#82b9a6"
          strokeWidth="11"
          strokeLinecap="round"
        />
      </g>
      <path
        d="M97 104v78l96 49m256-98 94-48v125l-72 37"
        stroke="#217f69"
        strokeWidth="2"
      />
      {[
        [97, 104],
        [193, 231],
        [543, 85],
        [471, 247],
      ].map(([x, y]) => (
        <circle
          key={x}
          cx={x}
          cy={y}
          r="9"
          stroke="#126b59"
          strokeWidth="3"
          fill="#f5cb6e"
        />
      ))}
    </svg>
  );
}

function ConnectionScreen({ reconnect }: { reconnect?: () => void }) {
  return (
    <main className="connection">
      <Brand />
      <section>
        <KnowledgeArt />
        <div role="status">
          <h1>{reconnect ? "书页暂未翻开" : "知识，正在徐徐展开"}</h1>
          <p>
            {reconnect
              ? "暂时无法连接 KnowTrace，请检查网络后重试。"
              : "让每一次思考都有迹可循。"}
          </p>
        </div>
        {reconnect ? (
          <Button
            type="primary"
            size="large"
            icon={<ReloadOutlined />}
            onClick={reconnect}
          >
            重新连接
          </Button>
        ) : (
          <LoadingOutlined className="connection-spinner" aria-hidden="true" />
        )}
      </section>
    </main>
  );
}

function Entry({ setup }: { setup: boolean }) {
  const [busy, setBusy] = useState(false);
  return (
    <main className="entry">
      <section className="cover">
        <div data-ui="entry-intro">
          <Brand />
          <small>PROJECT KNOWLEDGE BASE</small>
          <h1>沉淀知识，追溯变更。</h1>
          <p>从零散的工作备忘，到完整的项目知识库。</p>
        </div>
        <div className="entry-art">
          <KnowledgeArt />
          <Decoration slot="scene" />
        </div>
        <footer>
          <span>Capture, Organize, Trace.</span>
          <GuestDismiss />
        </footer>
      </section>
      <section className="signin">
        <Form
          layout="vertical"
          onFinish={async (values) => {
            setBusy(true);
            try {
              await request(
                "auth/" + (setup ? "setup" : "login"),
                "POST",
                values,
              );
              if (setup) window.history.replaceState(null, "", "#/");
              location.reload();
            } catch (e) {
              report(e);
            } finally {
              setBusy(false);
            }
          }}
        >
          <div className="mobile">
            <Brand />
          </div>
          <h1>{setup ? "初始化 KnowTrace" : "欢迎回来"}</h1>
          <p>
            {setup
              ? "创建管理员账号，开始使用 KnowTrace。"
              : "登录 KnowTrace，继续你的工作。"}
          </p>
          <Greeting />
          <Form.Item
            name="username"
            label="用户名"
            rules={[fieldRule("用户名")]}
          >
            <Input
              prefix={<UserOutlined />}
              count={fieldCount("用户名")}
              placeholder="输入用户名"
              autoComplete="username"
            />
          </Form.Item>
          <Form.Item
            name="password"
            label="密码"
            rules={[
              {
                required: true,
                min: 5,
                message: setup ? "管理员密码至少需要 5 个字符" : "请输入密码",
              },
            ]}
          >
            <Input.Password
              prefix={<LockOutlined />}
              placeholder={setup ? "至少 5 个字符" : "输入密码"}
              autoComplete={setup ? "new-password" : "current-password"}
            />
          </Form.Item>
          <Button block type="primary" loading={busy} htmlType="submit">
            {setup ? "创建管理员" : "登录"} <ArrowRightOutlined />
          </Button>
          <GuestDismiss />
          {setup && (
            <div style={{ textAlign: "center", marginTop: 16 }}>
              <RestoreInstance disabled={busy} />
            </div>
          )}
        </Form>
      </section>
    </main>
  );
}
// Retry only startup reads. A missing login session should show the form immediately.
const startup = {
  networkMode: "always",
  retry: (attempt: number, error: Error) =>
    attempt < 3 && (!(error instanceof ApiError) || error.status >= 500),
  retryDelay: (attempt: number) => 1000 * 2 ** attempt,
} as const;

function App() {
  const {
    data: status,
    error,
    refetch: checkStatus,
  } = useQuery({
    ...startup,
    queryKey: ["auth/status"],
    refetchOnWindowFocus: true,
    refetchInterval: ({ state }) => {
      if (!state.data?.server_time) return false;
      return state.error ? 60000 : untilMidnight(state.data.server_time) + 100;
    },
    queryFn: () =>
      request<Status>(
        "auth/status",
        "GET",
        undefined,
        AbortSignal.timeout(10000),
      ),
  });
  const me = useQuery({
    ...startup,
    queryKey: ["me"],
    queryFn: () =>
      request<User & { created_at: string }>(
        "auth/me",
        "GET",
        undefined,
        AbortSignal.timeout(10000),
      ),
    enabled: !!status?.initialized,
  });
  useEffect(() => {
    if (
      status?.initialized &&
      me.isPending &&
      !/^#\/(settings|user)\//.test(location.hash)
    ) {
      // 这里只预加载工作台模块，加载失败时由进入页面时的懒加载逻辑处理。
      void loadWorkspace().catch(() => undefined);
    }
  }, [status?.initialized, me.isPending]);
  useEffect(() => {
    if (status?.deleted_account) {
      const prefix = "knowtrace:" + status.deleted_account + ":";
      for (const key of Object.keys(sessionStorage)) {
        if (key.startsWith(prefix)) sessionStorage.removeItem(key);
      }
      sessionStorage.removeItem("knowtrace:account");
    }
  }, [status?.deleted_account]);
  useEffect(() => {
    if (me.data)
      sessionStorage.setItem(
        "knowtrace:account",
        me.data.id + "/" + me.data.created_at,
      );
  }, [me.data]);
  const userId = me.data?.id;
  useEffect(() => {
    if (userId)
      return onUploadRemoved(userId, (root, id) =>
        removeDraftUpload(userId, root, id),
      );
  }, [userId]);
  if (
    (error && !status) ||
    (me.error && (!(me.error instanceof ApiError) || me.error.status !== 401))
  )
    return (
      <ConnectionScreen
        reconnect={() => void (error ? checkStatus() : me.refetch())}
      />
    );
  if (!status || (status.initialized && me.isPending))
    return <ConnectionScreen />;
  return (
    <Festivals status={status} me={me.data}>
      {me.data ? (
        <ContributionProvider>
          <Routes>
            <Route
              path="/user/:id"
              element={<ContributionPage me={me.data} />}
            />
            <Route path="/settings/:page" element={<Center me={me.data} />} />
            <Route
              path="*"
              element={
                <Workspace me={me.data} StartupScreen={ConnectionScreen} />
              }
            />
          </Routes>
        </ContributionProvider>
      ) : (
        <Entry setup={!status.initialized} />
      )}
    </Festivals>
  );
}
createRoot(document.getElementById("root")!).render(
  <ConfigProvider
    locale={zhCN}
    modal={{ centered: true }}
    input={{ autoComplete: "off" }}
    textArea={{ autoComplete: "off" }}
    select={{ autoComplete: "off" }}
    theme={{
      token: {
        fontFamily:
          "system-ui, Microsoft YaHei, PingFang SC, Noto Sans CJK SC, Source Han Sans SC, Noto Sans SC Variable, sans-serif",
        colorPrimary: "#087963",
        borderRadius: 8,
        colorText: "#213632",
        controlHeight: 36,
      },
    }}
  >
    <QueryClientProvider client={query}>
      <Suspense fallback={<ConnectionScreen />}>
        <RouterProvider
          router={createHashRouter([
            { path: "/s/:token", element: <SharedReader /> },
            { path: "*", element: <App /> },
          ])}
        />
      </Suspense>
    </QueryClientProvider>
  </ConfigProvider>,
);
