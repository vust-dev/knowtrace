import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Alert,
  Button,
  Checkbox,
  Form,
  Input,
  InputNumber,
  Modal,
  Pagination,
  Select,
  Space,
  Spin,
  Switch,
  message,
} from "antd";
import { ApiError, query, read, report, request } from "../api";
import type { components } from "../api.generated";
import { beijingTime } from "../datetime";
import { UnsavedSettings } from "./UnsavedSettings";

type Settings = components["schemas"]["BackupSettings"];
type Status = {
  settings: Settings;
  configured: boolean;
  active: string | null;
  last: string | null;
  next: string | null;
  count: number;
};
type Job = {
  id: string;
  kind: string;
  started: string;
  finished: string | null;
  filename: string | null;
  size: number | null;
  stage: string;
  status: string;
};
type History = { items: Job[]; total: number };
const path = "system/backup";
type Props = { onDirty: (dirty: boolean) => void };

/** 预览服务端实际使用的目录，避免显示地址中误填的凭证。 */
function destination(input: string) {
  try {
    const url = new URL(input);
    if (
      !/^https?:$/.test(url.protocol) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      return "";
    return url.href.replace(/\/?$/, "/KnowTrace/");
  } catch {
    return "";
  }
}

/** 执行状态与表单草稿分开，刷新进度时不覆盖未保存的修改。 */
export function Backup({ onDirty }: Props) {
  const [challenge, setChallenge] = useState<{
    certificate: NonNullable<ApiError["certificate"]>;
    message: string;
    settings: Settings;
    action: "test" | "save";
  }>();
  const [page, setPage] = useState(1);
  const [draft, setDraft] = useState<Settings>();
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState("");
  const status = useQuery({
    queryKey: [path],
    queryFn: () => read<Status>(path),
    refetchInterval: (q) => (q.state.data?.active ? 2000 : 30000),
  });
  const { data } = status;
  const history = useQuery({
    queryKey: [path, "history", page, data?.active, data?.last],
    queryFn: () => read<History>(path + "/history?offset=" + (page - 1) * 10),
    refetchInterval: data?.active ? 2000 : 30000,
  });
  if (!data)
    return status.isError ? (
      <Button onClick={() => void status.refetch()}>重新加载备份设置</Button>
    ) : (
      <Spin />
    );
  const cfg = draft ?? data.settings;
  const password = cfg.encryption_password ?? "";
  const needsPassword =
    cfg.encrypted && (!data.settings.encrypted || !!password || !!confirmation);
  const tooShort = needsPassword && Array.from(password).length < 6;
  const mismatch = needsPassword && password !== confirmation;
  const same =
    data.configured &&
    destination(cfg.url) === destination(data.settings.url) &&
    cfg.username === data.settings.username;
  const disabled = !!busy || !!data.active;
  const plain = /^http:/i.test(cfg.url.trim());
  const count =
    same && cfg.keep > 0 ? Math.max(0, data.count + 1 - cfg.keep) : 0;
  /** 更换目标时清空密码和明文确认，避免将凭据误送给新地址。 */
  function change(fields: Partial<Settings>) {
    setDraft({ ...cfg, ...fields });
    onDirty(true);
  }
  /** 服务端再次探测后才保存，成功后立即丢弃输入的密码。 */
  async function perform(
    action: "test" | "save" | "run" | "revoke",
    settings = cfg,
  ) {
    setBusy(action);
    try {
      if (action === "run") {
        await request(path + "/run", "POST");
        setPage(1);
        message.success("已启动备份，可关闭此页");
      } else if (action === "test") {
        await request(path + "/test", "POST", settings);
        message.success("连接成功，已验证写入、移动和删除权限");
      } else {
        const saved = await request<Status>(path, "PUT", settings);
        query.setQueryData([path], saved);
        setDraft(undefined);
        setConfirmation("");
        onDirty(false);
        message.success(
          action === "revoke"
            ? "已取消信任，恢复系统证书验证"
            : "备份设置已保存",
        );
      }
      await query.invalidateQueries({ queryKey: [path] });
    } catch (err) {
      if (
        err instanceof ApiError &&
        err.certificate &&
        (action === "test" || action === "save")
      ) {
        setChallenge({
          certificate: err.certificate,
          message: err.message,
          settings,
          action,
        });
      } else report(err);
    } finally {
      setBusy("");
    }
  }
  return (
    <section data-ui="webdav-backup" style={{ overflowWrap: "anywhere" }}>
      {challenge && (
        <Modal
          open
          title={challenge.message}
          okText="信任此证书并重新连接"
          cancelText="取消"
          onCancel={() => setChallenge(undefined)}
          onOk={() => {
            const updated = {
              ...challenge.settings,
              certificate_pin: challenge.certificate.pin,
            };
            setChallenge(undefined);
            setDraft(updated);
            onDirty(true);
            void perform(challenge.action, updated);
          }}
        >
          <div
            data-ui="backup-certificate"
            style={{ overflowWrap: "anywhere" }}
          >
            <p>
              请从 NAS 管理界面核对 SHA-256
              指纹。确认后会信任该主机和端口的指定证书，即使签发机构或证书名称未通过系统校验。
            </p>
            <p>目标　{challenge.certificate.origin}</p>
            <p>颁发对象　{challenge.certificate.subject}</p>
            <p>颁发机构　{challenge.certificate.issuer}</p>
            <p>
              有效期（北京时间）　
              {beijingTime(
                new Date(challenge.certificate.from * 1000).toISOString(),
              )}{" "}
              至{" "}
              {beijingTime(
                new Date(challenge.certificate.until * 1000).toISOString(),
              )}
            </p>
            <p>
              SHA-256 指纹
              <br />
              <code>
                {challenge.certificate.fingerprint
                  .toUpperCase()
                  .match(/../g)
                  ?.join(":")}
              </code>
            </p>
            <p>
              {challenge.action === "save"
                ? "连接成功后将保存设置及证书信任。"
                : "本次仅测试连接，保存备份设置后信任才会生效于定时任务。"}
            </p>
          </div>
        </Modal>
      )}
      <UnsavedSettings dirty={!!draft} />
      <h3>WebDAV 备份</h3>
      <p className="backup-times" data-slot="backup-times">
        <span>最近成功　{data.last ? beijingTime(data.last) : "暂无"}</span>
        <span>
          下次计划　{data.next ? beijingTime(data.next) : "未启用"}
          <span className="backup-zone">（北京时间）</span>
        </span>
      </p>
      <Space wrap>
        <Button
          type="primary"
          disabled={disabled || !data.configured || !!draft}
          onClick={() => void perform("run")}
        >
          立即备份
        </Button>
        {data.active ? (
          <>
            <Spin size="small" />
            {data.active}
          </>
        ) : draft ? (
          "保存设置后可立即备份"
        ) : null}
      </Space>
      <p>
        每次生成独立的
        ZIP，包含数据库、附件、分享密钥和访问令牌记录。请限制远端目录访问权限。离线恢复请按包内
        RESTORE.txt 操作，恢复后需重新登录。
      </p>
      <Form layout="vertical" disabled={disabled} autoComplete="off">
        <Form.Item
          label="WebDAV 目录地址"
          htmlFor="dav-url"
          extra={
            destination(cfg.url)
              ? "备份目录　" + destination(cfg.url)
              : "填写已有目录，系统将在其中创建 KnowTrace 文件夹。"
          }
        >
          <Input
            id="dav-url"
            className="settings-url"
            value={cfg.url}
            placeholder="https://dav.example.com/webdav/test/"
            onChange={(e) =>
              change({
                url: e.target.value,
                password: "",
                allow_http: false,
                certificate_pin:
                  destination(e.target.value) &&
                  new URL(e.target.value).origin ===
                    cfg.certificate_pin?.split("#")[0]
                    ? cfg.certificate_pin
                    : "",
              })
            }
          />
        </Form.Item>
        {!plain && cfg.certificate_pin && (
          <Form.Item>
            <Alert
              type="info"
              title={
                cfg.certificate_pin === data.settings.certificate_pin
                  ? "已信任指定证书"
                  : "已选择证书，保存设置后生效"
              }
              description={
                <>
                  <div>
                    SHA-256　<code>{cfg.certificate_pin.split("#")[1]}</code>
                  </div>
                  <Button
                    type="link"
                    onClick={() => {
                      if (
                        cfg.certificate_pin !== data.settings.certificate_pin
                      ) {
                        change({ certificate_pin: "" });
                        return;
                      }
                      Modal.confirm({
                        title: "取消证书信任？",
                        content:
                          "立即恢复系统证书验证，未保存的修改将被放弃。若系统无法验证该证书，后续备份将失败。",
                        okText: "取消信任",
                        cancelText: "返回",
                        onOk: () =>
                          perform("revoke", {
                            ...data.settings,
                            certificate_pin: "",
                          }),
                      });
                    }}
                  >
                    取消信任
                  </Button>
                </>
              }
            />
          </Form.Item>
        )}
        {plain && (
          <Form.Item>
            <Checkbox
              checked={cfg.allow_http}
              onChange={(e) => change({ allow_http: e.target.checked })}
            >
              我了解 HTTP
              会明文传输账号和登录密码，备份文件也没有传输层保护，仍要使用
              HTTP。建议优先使用 HTTPS。
            </Checkbox>
          </Form.Item>
        )}
        <Form.Item label="用户名" htmlFor="dav-user">
          <Input
            id="dav-user"
            value={cfg.username}
            onChange={(e) => change({ username: e.target.value, password: "" })}
          />
        </Form.Item>
        <Form.Item
          label="应用密码"
          htmlFor="dav-password"
          extra="密码保存在本机数据目录，不包含在备份包内。"
        >
          <Input.Password
            id="dav-password"
            autoComplete="new-password"
            value={cfg.password ?? ""}
            placeholder={same ? "已设置，留空沿用原密码" : "请输入 WebDAV 密码"}
            onChange={(e) => change({ password: e.target.value })}
          />
        </Form.Item>
        <Form.Item
          label="备份加密"
          htmlFor="dav-encrypted"
          extra="使用 ZIP AES-256 加密手动和定时备份中的全部文件内容。文件名和大小仍可见。"
        >
          <Switch
            id="dav-encrypted"
            checked={!!cfg.encrypted}
            onChange={(encrypted) => {
              setConfirmation("");
              change({ encrypted, encryption_password: undefined });
            }}
          />
        </Form.Item>
        {cfg.encrypted ? (
          <div data-ui="backup-encryption">
            <Form.Item
              label="加密密码"
              htmlFor="dav-zip-password"
              validateStatus={tooShort && password ? "error" : undefined}
              help={
                tooShort && password ? "加密密码至少需要 6 个字符" : undefined
              }
              extra="至少 6 个字符，建议使用较长的随机密码。为支持定时备份，密码将保存在本机数据目录。"
            >
              <Input.Password
                id="dav-zip-password"
                autoComplete="new-password"
                value={password}
                placeholder={
                  data.settings.encrypted
                    ? "已设置，留空沿用原加密密码"
                    : "请输入独立的备份加密密码"
                }
                onChange={(e) =>
                  change({ encryption_password: e.target.value })
                }
              />
            </Form.Item>
            <Form.Item
              label="确认加密密码"
              htmlFor="dav-zip-confirm"
              validateStatus={mismatch && confirmation ? "error" : undefined}
              help={
                mismatch && confirmation
                  ? "两次输入的加密密码不一致"
                  : undefined
              }
            >
              <Input.Password
                id="dav-zip-confirm"
                autoComplete="new-password"
                value={confirmation}
                placeholder="请再次输入加密密码"
                onChange={(e) => {
                  setConfirmation(e.target.value);
                  change({});
                }}
              />
            </Form.Item>
            <Form.Item>
              <Alert
                type="warning"
                showIcon
                title="请另行保管加密密码。密码丢失后将无法恢复已加密的备份。"
                description="修改密码只影响新备份。恢复旧备份时，请用 7-Zip 等支持 ZIP AES 的工具，输入备份时使用的密码。"
              />
            </Form.Item>
          </div>
        ) : data.settings.encrypted ? (
          <Form.Item>
            <Alert
              type="warning"
              title="保存后将清除本机加密密码，后续备份不再加密。旧备份仍需原密码才能恢复。"
            />
          </Form.Item>
        ) : null}
        <Form.Item label="定时备份" htmlFor="dav-schedule">
          <Switch
            id="dav-schedule"
            checked={cfg.enabled}
            onChange={(enabled) => change({ enabled })}
          />
        </Form.Item>
        {cfg.enabled && (
          <Form.Item label="执行计划（北京时间）">
            <Space wrap>
              <Select
                aria-label="备份频率"
                style={{ width: 140 }}
                listHeight={320}
                value={cfg.weekday}
                onChange={(weekday) => change({ weekday })}
                options={[
                  "每天",
                  "每周一",
                  "每周二",
                  "每周三",
                  "每周四",
                  "每周五",
                  "每周六",
                  "每周日",
                ].map((label, value) => ({ label, value }))}
              />
              <Input
                aria-label="备份时间"
                type="time"
                value={cfg.run_time}
                onChange={(e) => change({ run_time: e.target.value })}
              />
            </Space>
          </Form.Item>
        )}
        <Form.Item
          label="定时备份保留策略"
          extra="仅在定时备份成功后清理本实例在当前目标的旧定时备份。手动备份永久保留。"
        >
          <Space wrap>
            <Select
              aria-label="保留策略"
              style={{ width: 180 }}
              value={cfg.keep > 0 ? 30 : 0}
              onChange={(keep) => change({ keep })}
              options={[
                { label: "全部保留", value: 0 },
                { label: "保留最近 N 份", value: 30 },
              ]}
            />
            {cfg.keep > 0 && (
              <InputNumber
                aria-label="保留份数"
                min={1}
                max={10000}
                precision={0}
                value={cfg.keep}
                onChange={(keep) => change({ keep: keep ?? 30 })}
              />
            )}
          </Space>
          {count > 0 && (
            <Alert
              type="warning"
              title={"下次定时备份成功后预计清理 " + count + " 份旧备份"}
            />
          )}
        </Form.Item>
        <Space wrap>
          <Button
            disabled={disabled || tooShort || mismatch}
            loading={busy === "test"}
            onClick={() => void perform("test")}
          >
            测试连接
          </Button>
          <Button
            type="primary"
            loading={busy === "save"}
            disabled={disabled || !draft || tooShort || mismatch}
            onClick={() => void perform("save")}
          >
            保存备份设置
          </Button>
          {draft && (
            <Button
              onClick={() => {
                setDraft(undefined);
                setConfirmation("");
                onDirty(false);
              }}
            >
              放弃修改
            </Button>
          )}
        </Space>
      </Form>
      <h3>执行记录</h3>
      <p>仅显示本机记录，远端文件可能已变动。请定期验证备份可恢复。</p>
      {history.data ? (
        history.data.items.length ? (
          history.data.items.map((job) => (
            <p key={job.id} data-slot="backup-job">
              {beijingTime(job.started)} ·{" "}
              {job.kind === "manual" ? "手动" : "定时"} · {job.stage}
              {job.filename?.includes("-encrypted-") && " · 已加密"}
              {job.finished &&
                " · " +
                  Math.ceil(
                    (Date.parse(job.finished) - Date.parse(job.started)) / 1000,
                  ) +
                  " 秒"}
              {job.filename && (
                <>
                  <br />
                  {job.filename} · {((job.size ?? 0) / 1048576).toFixed(2)} MB
                </>
              )}
            </p>
          ))
        ) : (
          "暂无备份记录"
        )
      ) : history.isError ? (
        "加载执行记录失败"
      ) : (
        <Spin />
      )}
      <Pagination
        hideOnSinglePage
        current={page}
        pageSize={10}
        total={history.data?.total}
        onChange={setPage}
        showSizeChanger={false}
      />
    </section>
  );
}
