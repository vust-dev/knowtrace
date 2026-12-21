import { useState, useRef, type ComponentRef } from "react";
import {
  Alert,
  Empty,
  Button,
  Checkbox,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Select,
  Space,
  Table,
  Tooltip,
  Tag,
  message,
} from "antd";
import {
  CopyOutlined,
  ReloadOutlined,
  StopOutlined,
  ShareAltOutlined,
} from "@ant-design/icons";
import {
  date,
  act,
  useData,
  request,
  report,
  query,
  type Doc,
  type Item,
} from "./api";
import { settingsContext } from "./center/navigation";
import { copyReference } from "./clipboard";

type Share = {
  id: string;
  title: string;
  project: string;
  creator: string;
  revision_number: number;
  views: number;
  downloads: boolean;
  protected: boolean;
  expires_at: string;
  created_at: string;
};
type Created = { token: string; expires_at: string };
export type Settings = {
  max_share_days: number;
  public_url: string;
  default_public_url: string;
};

function shareOrigin(settings: Settings) {
  return (
    settings.public_url || settings.default_public_url || window.location.origin
  );
}

function LinkDetails({
  created,
  settings,
  close,
}: {
  created: Created;
  settings: Settings;
  close: () => void;
}) {
  const link = useRef<ComponentRef<typeof Input>>(null);
  const origin = shareOrigin(settings);
  const url = origin + "/#/s/" + created.token;
  const loopback = /^(localhost|127\..*|\[::1\]|0\.0\.0\.0)$/.test(
    new URL(origin).hostname,
  );
  return (
    <>
      {loopback && (
        <Alert
          type="warning"
          title="当前地址仅本机可用。请用局域网地址访问，或在系统设置中填写外部访问地址。"
        />
      )}

      <p>
        有效至 {date(created.expires_at)}。关闭后可在「系统设置 →
        文章分享」再次复制。
      </p>
      <Input
        ref={link}
        aria-label="分享链接"
        value={url}
        readOnly
        onFocus={(e) => e.target.select()}
      />
      <div className="share-controls">
        <Button
          type="primary"
          onClick={async () => {
            if (await copyReference(url, link.current?.input)) {
              message.success("链接已复制");
            } else {
              link.current?.focus({ cursor: "all" });
              message.info("浏览器未能自动复制，请手动复制已选中的链接");
            }
          }}
        >
          复制链接
        </Button>
        <Button onClick={close}>完成</Button>
      </div>
    </>
  );
}

function ShareList({
  space,
  doc,
  settings,
  created,
}: {
  space: Item;
  doc?: Doc;
  settings: Settings;
  created: (s: Created) => void;
}) {
  const [confirming, setConfirming] = useState(false);
  async function copy(id: string) {
    try {
      const result = await request<Created>("shares/" + id + "/link", "POST");
      if (await copyReference(shareOrigin(settings) + "/#/s/" + result.token)) {
        message.success("链接已复制");
      } else {
        created(result);
        message.info("浏览器未能自动复制，请手动复制链接");
      }
    } catch (error) {
      report(error);
      void query.invalidateQueries({ queryKey: [path] });
    }
  }
  const params = new URLSearchParams();
  if (doc) params.set("document_id", doc.id);
  const path =
    "workspaces/" + space.id + "/shares" + (params.size ? "?" + params : "");
  const rows = useData<Share[]>(path);
  return (
    <Table<Share>
      size="small"
      rowKey="id"
      dataSource={rows}
      locale={{ emptyText: "暂无有效链接" }}
      loading={!rows}
      pagination={{ pageSize: 5, hideOnSinglePage: true }}
      scroll={{ x: 660 }}
      columns={[
        {
          title: "分享记录",
          render: (_, s) => (
            <>
              {!doc && (
                <strong>
                  {s.project} / {s.title}
                  <br />
                </strong>
              )}
              R{s.revision_number} · {s.creator} · {s.views} 次访问
              <br />
              <small>
                <span className="share-expiry">{date(s.created_at)} 创建</span>
                {s.protected ? " · 有密码" : ""}
                {s.downloads ? " · 可下载" : ""}
              </small>
            </>
          ),
        },
        {
          title: "到期时间",
          width: 184,
          className: "share-expiry",
          render: (_, s) => date(s.expires_at),
        },
        {
          title: "操作",
          width: 144,
          render: (_, s) => (
            <Space size={6}>
              <Tooltip title="复制链接" trigger={["hover", "focus"]}>
                <Button
                  aria-label="复制链接"
                  type="primary"
                  icon={<CopyOutlined />}
                  onClick={() => copy(s.id)}
                />
              </Tooltip>
              <Popconfirm
                onOpenChange={setConfirming}
                placement="bottomRight"
                okText="确认重新生成"
                title="重新生成后原链接立即失效，版本、密码和到期时间不变。"
                onConfirm={() =>
                  act<Created>(
                    "shares/" + s.id + "/rotate",
                    "POST",
                    undefined,
                    created,
                  )
                }
              >
                <Tooltip
                  open={confirming ? false : undefined}
                  title="重新生成"
                  trigger={["hover", "focus"]}
                >
                  <Button aria-label="重新生成" icon={<ReloadOutlined />} />
                </Tooltip>
              </Popconfirm>
              <Popconfirm
                onOpenChange={setConfirming}
                placement="bottomRight"
                title="立即撤销此链接？"
                okText="确认撤销"
                okButtonProps={{ danger: true }}
                onConfirm={() => act("shares/" + s.id, "DELETE")}
              >
                <Tooltip
                  open={confirming ? false : undefined}
                  title="撤销链接"
                  trigger={["hover", "focus"]}
                >
                  <Button
                    aria-label="撤销链接"
                    danger
                    icon={<StopOutlined />}
                  />
                </Tooltip>
              </Popconfirm>
            </Space>
          ),
        },
      ]}
    />
  );
}

export function Shares({ spaces, userId }: { spaces: Item[]; userId: string }) {
  const context = settingsContext(userId);
  const [selected, select] = useState(() => context.space);
  const available = spaces.filter(
    (s) => s.role === "editor" || s.role === "owner",
  );
  const space = available.find((s) => s.id === selected) ?? available[0];
  const settings = useData<Settings>("system/info");
  if (!space)
    return (
      <Empty description="暂无可管理的分享。需要工作空间的编辑者或所有者权限。" />
    );
  return (
    <>
      <div className="center-tools">
        <Select
          style={{ width: 240 }}
          aria-label="分享空间"
          value={space.id}
          options={available.map((s) => ({ value: s.id, label: s.name }))}
          onChange={(id) => {
            context.selectSpace(id);
            select(id);
          }}
        />
        <Tag color={space.sharing_enabled ? "green" : "default"}>
          {space.sharing_enabled ? "已开启分享" : "未开启分享"}
        </Tag>
        {space.role === "owner" && (
          <Popconfirm
            key={space.id}
            title={
              space.sharing_enabled
                ? "关闭分享并永久撤销本空间的所有链接？"
                : "允许编辑者和所有者创建免登录阅读链接？"
            }
            onConfirm={() =>
              act("workspaces/" + space.id + "/sharing", "PUT", {
                enabled: !space.sharing_enabled,
              })
            }
          >
            <Button danger={!!space.sharing_enabled}>
              {space.sharing_enabled ? "关闭分享" : "开启分享"}
            </Button>
          </Popconfirm>
        )}
      </div>
      <p>
        {space.sharing_enabled
          ? "在文章阅读页创建限时链接。"
          : "请由空间所有者开启分享后再创建链接。"}
        {space.role === "owner"
          ? "你可以管理此空间的全部分享。"
          : "仅显示你创建的分享。"}
      </p>
      {settings && (
        <ManagedShares key={space.id} space={space} settings={settings} />
      )}
    </>
  );
}

function ManagedShares({
  space,
  settings,
}: {
  space: Item;
  settings: Settings;
}) {
  const [created, show] = useState<Created>();
  const close = () => show(undefined);
  return (
    <>
      <ShareList space={space} settings={settings} created={show} />
      {created && (
        <Modal open title="分享链接" onCancel={close} footer={null}>
          <LinkDetails settings={settings} created={created} close={close} />
        </Modal>
      )}
    </>
  );
}

/** 分享仅对已开启分享的空间和非草稿文章开放，调用方还需具备编辑权限。 */
export function canShare(doc: Doc, space?: Item): space is Item {
  return !!space?.sharing_enabled && doc.status !== "draft";
}

export function ShareButton({ doc, space }: { doc: Doc; space: Item }) {
  const [selected, select] = useState<Doc>();
  const settings = useData<Settings>("system/info");
  return (
    <>
      <Button
        icon={<ShareAltOutlined />}
        onClick={() => select(doc)}
        disabled={!settings}
      >
        分享
      </Button>
      {selected && settings && (
        <ShareDialog
          doc={selected}
          space={space}
          settings={settings}
          close={() => select(undefined)}
        />
      )}
    </>
  );
}

export function ShareDialog({
  doc,
  space,
  settings,
  close,
}: {
  doc: Doc;
  space: Item;
  settings: Settings;
  close: () => void;
}) {
  const max = settings.max_share_days * 24;
  const [hours, setHours] = useState(Math.min(168, max));
  const [created, setCreated] = useState<Created>();
  const [busy, setBusy] = useState(false);
  async function submit(values: {
    custom?: number;
    password?: string;
    downloads?: boolean;
  }) {
    setBusy(true);
    try {
      const result = await request<Created>(
        "documents/" + doc.id + "/shares",
        "POST",
        {
          revision_id: doc.current_revision_id,
          hours: hours || values.custom,
          password: values.password || null,
          downloads: !!values.downloads,
        },
      );
      setCreated(result);
      void query.invalidateQueries();
    } catch (e) {
      report(e);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal open width={720} title="分享文章" onCancel={close} footer={null}>
      {created ? (
        <LinkDetails settings={settings} created={created} close={close} />
      ) : (
        <>
          <p>
            固定分享《{doc.title}》R{doc.revision_number}
            ，包含正文和内嵌图片。访客无需登录，无法打开引用文章。
          </p>
          <Form layout="vertical" onFinish={submit}>
            <Form.Item label="有效期">
              <Select
                aria-label="有效期"
                value={hours}
                onChange={setHours}
                options={[1, 24, 72, 168, 0]
                  .filter((h) => h <= max)
                  .map((h) => ({
                    value: h,
                    label:
                      h === 0 ? "自定义" : h === 1 ? "1 小时" : h / 24 + " 天",
                  }))}
              />
            </Form.Item>
            {!hours && (
              <Form.Item
                name="custom"
                label={"自定义小时数（最多 " + max + " 小时）"}
                rules={[{ required: true, type: "integer", min: 1, max }]}
              >
                <InputNumber min={1} max={max} precision={0} />
              </Form.Item>
            )}
            <Form.Item
              label="访问密码（选填）"
              name="password"
              rules={[{ min: 5, max: 256, message: "请输入 5 至 256 个字符" }]}
            >
              <Input.Password
                autoComplete="new-password"
                placeholder="不设置时，任何获得链接的人都可以阅读"
              />
            </Form.Item>
            <Form.Item name="downloads" valuePropName="checked">
              <Checkbox>允许下载正文中链接的附件</Checkbox>
            </Form.Item>
            <Button htmlType="submit" type="primary" loading={busy}>
              创建分享链接
            </Button>
          </Form>
          <h3>已有链接</h3>
          <ShareList
            settings={settings}
            space={space}
            doc={doc}
            created={setCreated}
          />
        </>
      )}
    </Modal>
  );
}
