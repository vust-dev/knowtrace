import { Input, InputNumber, Select } from "../Fields";
import { useState } from "react";
import { FestivalPreview } from "../festivals/Controls";
import { UnsavedSettings } from "./UnsavedSettings";
import { Backup } from "./Backup";
import { DataStatistics } from "./DataStatistics";
import { Cleanup } from "./Cleanup";
import { ExportInstance } from "../Transfer";
import { Tabs, Modal, Button, Form, Radio, Switch, message, Spin } from "antd";
import { act, useData } from "../api";

type Info = {
  version: string;
  attachment_extensions: string[];
  default_attachment_extensions: string[];
  min_password_length: number;
  reject_weak_passwords: boolean;
  reference_new_tab: boolean;
  festivals_enabled: boolean;
  share_branding_enabled: boolean;
  default_public_url: string;
  max_share_days: number;
  public_url: string;
  secure_cookie: boolean;
  max_upload_size_mb: number;
  session_expire_hours: number;
};
type Section = "basic" | "security" | "attachments" | "incentives";

/** 切换数据管理页签前确认未保存的修改，每次仅挂载一个路由拦截器。 */
export function DataManagement() {
  const [tab, setTab] = useState("statistics");
  const [dirty, setDirty] = useState(false);
  function switchTab(key: string) {
    const change = () => {
      setDirty(false);
      setTab(key);
    };
    if (dirty)
      Modal.confirm({
        centered: true,
        title: "有未保存的设置",
        content: "切换后会丢失本次修改，确定继续吗？",
        okText: "放弃修改",
        cancelText: "继续编辑",
        onOk: change,
      });
    else change();
  }
  return (
    <div className="system-settings" data-page="data-management">
      <Tabs
        activeKey={tab}
        onChange={switchTab}
        items={[
          { key: "statistics", label: "数据统计" },
          { key: "migration", label: "全站迁移" },
          { key: "backup", label: "数据备份" },
          { key: "cleanup", label: "数据清理" },
        ]}
      />
      {tab === "statistics" && <DataStatistics />}
      {tab === "migration" && <ExportInstance />}
      {tab === "backup" && <Backup onDirty={setDirty} />}
      {tab === "cleanup" && <Cleanup onDirty={setDirty} />}
    </div>
  );
}

export function System({ section }: { section: Section }) {
  const info = useData<Info>("system/info");
  return info ? <SettingsForm section={section} initial={info} /> : <Spin />;
}

function SettingsForm({
  section,
  initial,
}: {
  section: Section;
  initial: Info;
}) {
  const [info, setInfo] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm();
  const values = Form.useWatch((fields) => fields, form);
  const dirty =
    !!values &&
    Object.entries(values).some(
      ([key, value]) =>
        JSON.stringify(value) !== JSON.stringify(info[key as keyof Info]),
    );
  return (
    <div className="system-settings" data-page={`system-${section}`}>
      <Form
        form={form}
        layout="vertical"
        initialValues={info}
        disabled={saving}
        onFinish={async (v) => {
          if (!dirty || saving) return;
          setSaving(true);
          await act<Partial<Info>>("system/settings", "PUT", v, (saved) => {
            setInfo({ ...info, ...saved });
            form.setFieldsValue(saved);
            message.success("系统配置已保存");
          });
          setSaving(false);
        }}
      >
        {section === "basic" && <BasicSettings info={info} />}
        {section === "security" && <SecuritySettings info={info} />}
        {section === "attachments" && <AttachmentSettings info={info} />}
        {section === "incentives" && <IncentiveSettings />}
        <Button
          type="primary"
          htmlType="submit"
          loading={saving}
          disabled={!dirty}
        >
          保存设置
        </Button>
      </Form>
      {section === "basic" && (
        <>
          <FestivalPreview />
          <h3>运行信息</h3>
          <div className="center-line">
            系统版本<strong>KnowTrace v{info.version}</strong>
          </div>
        </>
      )}
      <UnsavedSettings dirty={dirty} />
    </div>
  );
}
function BasicSettings({ info }: { info: Info }) {
  return (
    <>
      <Form.Item
        label="节日氛围"
        name="festivals_enabled"
        valuePropName="checked"
        extra="按北京时间自动装饰登录页和工作台。用户可以在个人资料中关闭。"
      >
        <Switch aria-label="全站节日氛围" />
      </Form.Item>
      <Form.Item
        label="文章引用打开方式"
        name="reference_new_tab"
        extra="适用于所有空间的正文引用、关联文章和反向引用。外部链接仍在新标签页打开。"
      >
        <Radio.Group
          options={[
            { value: true, label: "新标签页" },
            { value: false, label: "当前页" },
          ]}
        />
      </Form.Item>
      <Form.Item
        label="分享页面品牌推广"
        name="share_branding_enabled"
        valuePropName="checked"
        extra="在公开分享页面展示知迹介绍、官网和开源仓库入口。关闭后，已有分享链接也会在下次打开时隐藏这些内容。"
      >
        <Switch aria-label="分享页面品牌推广" data-ui="share-branding-switch" />
      </Form.Item>
      <Form.Item
        label="外部访问地址"
        name="public_url"
        extra="仅填写协议、主机和端口。留空时优先使用环境变量，其次使用当前浏览器地址。"
      >
        <Input
          className="settings-url"
          placeholder={info.default_public_url || window.location.origin}
        />
      </Form.Item>
      <Form.Item
        label="分享有效期上限（天）"
        name="max_share_days"
        extra="仅对新建链接生效。"
        rules={[{ required: true }]}
      >
        <InputNumber min={1} max={365} precision={0} />
      </Form.Item>
    </>
  );
}
function SecuritySettings({ info }: { info: Info }) {
  return (
    <>
      <Form.Item
        label="登录有效期（小时）"
        name="session_expire_hours"
        extra="仅对下次登录建立的会话生效。"
        rules={[{ required: true }]}
      >
        <InputNumber
          min={1}
          max={Math.max(8760, info.session_expire_hours)}
          precision={0}
        />
      </Form.Item>
      <Form.Item
        label="密码最少字符数"
        name="min_password_length"
        rules={[{ required: true }]}
        extra="可设置 5 至 128 个字符，公网建议至少 15 个。仅新建用户和修改密码时生效。"
      >
        <InputNumber min={5} max={128} precision={0} />
      </Form.Item>
      <Form.Item
        label="拒绝弱密码"
        name="reject_weak_passwords"
        valuePropName="checked"
        extra="拒绝与用户名相同、单字符重复、简单连续序列及内置列表中的常见密码。"
      >
        <Switch />
      </Form.Item>
      <p>
        5 分钟内同一账号在同一来源失败 3 次，或在所有来源累计失败 6
        次，将逐步延长重试间隔。同一来源累计失败 10 次，暂停该来源登录 15 分钟。
      </p>
      <div className="center-line">
        仅通过 HTTPS 发送登录 Cookie
        <strong>{info.secure_cookie ? "已开启" : "未开启"}</strong>
      </div>
    </>
  );
}
function AttachmentSettings({ info }: { info: Info }) {
  const form = Form.useFormInstance();
  return (
    <>
      <Form.Item
        label="单个附件大小上限（MB）"
        name="max_upload_size_mb"
        extra="对所有空间的新上传生效。"
        rules={[{ required: true }]}
      >
        <InputNumber
          min={1}
          max={Math.max(1024, info.max_upload_size_mb)}
          precision={0}
        />
      </Form.Item>
      <Form.Item
        name="attachment_extensions"
        label="允许上传的附件格式"
        normalize={(values: string[]) =>
          Array.from(
            new Set(
              values.map(
                (v) => "." + v.trim().replace(/^\./, "").toLowerCase(),
              ),
            ),
          )
        }
        rules={[
          {
            type: "array",
            required: true,
            min: 1,
            max: 128,
            message: "请保留 1 至 128 种附件格式",
          },
          {
            validator: async (_, values: string[]) => {
              if (values?.some((v) => !/^\.[a-z0-9]{1,16}$/.test(v)))
                throw new Error("扩展名请使用 1 至 16 位英文字母或数字");
            },
          },
        ]}
        extra={
          <>
            <Button
              type="link"
              size="small"
              onClick={() =>
                form.setFieldValue(
                  "attachment_extensions",
                  info.default_attachment_extensions,
                )
              }
            >
              恢复默认格式
            </Button>
            输入扩展名后按回车，可用逗号分隔。只有 PNG、JPEG、GIF 和 WebP
            图片支持预览，其他格式仅供下载。移除格式不影响已有附件。
          </>
        }
      >
        <Select
          mode="tags"
          allowClear
          tokenSeparators={[",", "，", " "]}
          placeholder="输入扩展名，例如 html"
          options={info.default_attachment_extensions.map((value) => ({
            value,
          }))}
        />
      </Form.Item>
    </>
  );
}
function IncentiveSettings() {
  return (
    <>
      {[
        ["profiles_enabled", "个人贡献主页"],
        ["badges_enabled", "成就勋章"],
        ["feedback_enabled", "文章反馈"],
      ].map(([key, label]) => (
        <Form.Item key={key} name={key} label={label} valuePropName="checked">
          <Switch />
        </Form.Item>
      ))}
    </>
  );
}
