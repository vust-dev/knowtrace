import { PersonalActivity } from "./PersonalActivity";
import { AppearanceSettings } from "../festivals/Controls";
import { Decoration } from "../festivals/Festivals";
import { AvatarPicker } from "./AvatarPicker";
import { UserAvatar } from "../UserAvatar";
import { AiAccess } from "./AiAccess";
import { Shares } from "../Sharing";
import { RobotOutlined, ShareAltOutlined } from "@ant-design/icons";
import { settingsContext } from "./navigation";
import { useNavigate, useParams } from "react-router";
import {
  ArrowLeftOutlined,
  UserOutlined,
  TeamOutlined,
  SafetyCertificateOutlined,
  AuditOutlined,
  HistoryOutlined,
  SettingOutlined,
  LockOutlined,
  PaperClipOutlined,
  TrophyOutlined,
  DatabaseOutlined,
  ApartmentOutlined,
} from "@ant-design/icons";
import { Button, Form, Input, Result } from "antd";
import { Brand } from "../Brand";
import {
  endSession,
  resourceLabels,
  useData,
  usePasswordPolicy,
  type Item,
  type User,
} from "../api";
import { levels, type Level } from "./shared";
import { Users } from "./Users";
import { Roles } from "./Roles";
import { Audit } from "./Audit";
import { Spaces } from "./Spaces";
import { System, DataManagement } from "./System";
import "./center.css";

export function Center({ me }: { me: User }) {
  const { page } = useParams();
  const navigate = useNavigate();
  const spaces = useData<Item[]>("workspaces") || [];
  // 授权与分享界面按标识区分同名空间，编辑、删除和转移仍需原始名称。
  const label = resourceLabels(spaces);
  const displaySpaces = spaces.map((s) => ({ ...s, name: label(s) }));
  const from = settingsContext(me.id).from;
  const groups = [
    {
      title: "个人设置",
      pages: [
        {
          id: "profile",
          name: "个人资料",
          icon: <UserOutlined />,
          body: <Profile me={me} spaces={displaySpaces} />,
        },
        {
          id: "shares",
          name: "文章分享",
          icon: <ShareAltOutlined />,
          body: <Shares userId={me.id} spaces={displaySpaces} />,
        },
        {
          id: "ai",
          name: "AI 接入",
          icon: <RobotOutlined />,
          body: <AiAccess />,
        },
        {
          id: "activity",
          name: "操作记录",
          icon: <HistoryOutlined />,
          body: <PersonalActivity userId={me.id} />,
        },
      ],
    },
    {
      title: "工作空间",
      pages: [
        {
          id: "workspaces",
          name: "空间设置",
          icon: <ApartmentOutlined />,
          body: <Spaces me={me} spaces={spaces} />,
        },
      ],
    },
    ...(me.is_admin
      ? [
          {
            title: "用户与权限",
            pages: [
              {
                id: "users",
                name: "用户管理",
                icon: <TeamOutlined />,
                body: <Users spaces={displaySpaces} />,
              },
              {
                id: "roles",
                name: "角色权限",
                icon: <SafetyCertificateOutlined />,
                body: <Roles spaces={displaySpaces} />,
              },
              {
                id: "audit",
                name: "审计日志",
                icon: <AuditOutlined />,
                body: <Audit />,
              },
            ],
          },
          {
            title: "系统管理",
            pages: [
              {
                id: "basic",
                name: "基础设置",
                icon: <SettingOutlined />,
                body: <System section="basic" />,
              },
              {
                id: "security",
                name: "安全设置",
                icon: <LockOutlined />,
                body: <System section="security" />,
              },
              {
                id: "attachments",
                name: "附件设置",
                icon: <PaperClipOutlined />,
                body: <System section="attachments" />,
              },
              {
                id: "incentives",
                name: "激励设置",
                icon: <TrophyOutlined />,
                body: <System section="incentives" />,
              },
              {
                id: "data",
                name: "数据管理",
                icon: <DatabaseOutlined />,
                body: <DataManagement />,
              },
            ],
          },
        ]
      : []),
  ];
  const active = groups
    .flatMap((group) => group.pages)
    .find((p) => p.id === page);
  return (
    <div className="center">
      <header>
        <Brand />
        <Decoration slot="trim" />
        <span>系统设置</span>
        <Button icon={<ArrowLeftOutlined />} onClick={() => navigate(from)}>
          返回工作台
        </Button>
      </header>
      <div className="center-body">
        <nav>
          <div className="center-user">
            <UserAvatar
              userId={me.id}
              name={me.username}
              avatar={me.avatar}
              size={40}
            />
            <div>
              <strong>{me.username}</strong>
              <small>{me.is_admin ? "系统管理员" : "普通用户"}</small>
            </div>
          </div>
          {groups.map((group) => (
            <div className="settings-group" key={group.title}>
              <small>{group.title}</small>
              {group.pages.map((p) => (
                <button
                  key={p.id}
                  className={p.id === page ? "active" : ""}
                  onClick={() => navigate("/settings/" + p.id)}
                >
                  {p.icon}
                  {p.id === "ai" ? (
                    <span data-ui="ai-menu-label">
                      <span>AI</span> 接入
                    </span>
                  ) : (
                    p.name
                  )}
                </button>
              ))}
            </div>
          ))}
        </nav>
        <main key={page} className="center-page">
          {active ? (
            <>
              <small>系统设置　/　{active.name}</small>
              <h1>{active.name}</h1>
              {active.body}
            </>
          ) : (
            <Result status="403" title="无权访问此页面" />
          )}
        </main>
      </div>
    </div>
  );
}
function Profile({ me, spaces }: { me: User; spaces: Item[] }) {
  const passwordPolicy = usePasswordPolicy();
  return (
    <>
      <AvatarPicker me={me} />
      <div className="center-line">
        用户名<strong>{me.username}</strong>
      </div>
      <h3>我的空间</h3>
      {spaces.length ? (
        spaces.map((s) => (
          <div className="center-line" key={s.id}>
            <strong>{s.name}</strong>
            <span>{levels[s.role as Level]}</span>
          </div>
        ))
      ) : (
        <p>尚未加入工作空间</p>
      )}
      <AppearanceSettings />
      <h3>修改密码</h3>
      <Form layout="vertical" className="narrow" onFinish={endSession}>
        <Form.Item
          name="old_password"
          label="当前密码"
          rules={[{ required: true }]}
        >
          <Input.Password autoComplete="current-password" />
        </Form.Item>
        <Form.Item name="password" label="新密码" {...passwordPolicy}>
          <Input.Password autoComplete="new-password" />
        </Form.Item>
        <Button type="primary" htmlType="submit">
          修改并退出登录
        </Button>
      </Form>
    </>
  );
}
