import "./ShareBranding.css";
import { Input } from "./Fields";
import { useState, useEffect } from "react";
import { useParams } from "react-router";
import { Alert, Button, Spin, Form, Tag } from "antd";
import { LockOutlined } from "@ant-design/icons";
import { ClosedBook } from "./ClosedBook";
import { Brand } from "./Brand";
import { ApiError, date, request, useDataQuery } from "./api";
import type { components } from "./api.generated";
import { External } from "./External";
import { homepage, repository } from "./projectLinks";
import { Preview } from "./Preview";

type Snapshot = {
  locked?: false;
  image_sizes?: Record<string, [number, number]>;
  title: string;
  content: string;
  revision_number: number;
  created_at: string;
  expires_at: string;
  proof: string;
  downloads: boolean;
};

export function SharedReader() {
  const { token = "" } = useParams();
  return <SharedContent key={token} token={token} />;
}
/** 三种分享状态共用品牌入口，关闭推广时保留原本的静态标识。 */
function ShareHeading({ branding }: { branding: boolean }) {
  return (
    <div className="row share-heading" data-ui="share-heading">
      {branding ? (
        <External
          url={homepage}
          label={<Brand />}
          title="访问知迹官网"
          showArrow={false}
        />
      ) : (
        <Brand />
      )}
      <Tag color="green">限时分享</Tag>
    </div>
  );
}

/** 页尾署名独立于正文，窄屏下在语义完整的短语之间换行。 */
function SharePromotion() {
  return (
    <footer className="share-promotion" data-ui="share-promotion">
      <span>
        由{" "}
        <External url={homepage} label="知迹 · KnowTrace" showArrow={false} />{" "}
        提供支持
      </span>{" "}
      <span>
        开源自托管知识库 · <External url={repository} label="GitHub" />
      </span>
    </footer>
  );
}

/** 无效、撤销及到期使用同一提示，不推断链接的具体失效原因。 */
function UnavailableShare({ branding }: { branding: boolean }) {
  return (
    <div className="share-unavailable" data-page="share-unavailable">
      <ShareHeading branding={branding} />
      <section role="status">
        <ClosedBook />
        <h1>书页轻合，余韵未尽</h1>
        <p>这份分享已失效。如需再次阅读，请联系分享者获取新的链接。</p>
      </section>
      <footer>让每一次思考都有迹可循。</footer>
    </div>
  );
}

function SharedContent({ token }: { token: string }) {
  // 分享路由独立于登录页。配置未返回或读取失败时不展示推广，也不阻塞阅读。
  const status =
    useDataQuery<components["schemas"]["StartupStatus"]>("auth/status");
  const branding =
    status.isFetchedAfterMount &&
    status.isSuccess &&
    status.data.share_branding_enabled;
  const [unavailable, setUnavailable] = useState(false);
  const [password, setPassword] = useState("");
  const [locked, setLocked] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(true);
  const [snapshot, setSnapshot] = useState<Snapshot>();
  useEffect(() => {
    let active = true;
    request<Snapshot | { locked: true }>("public/read", "POST", {
      token,
      password,
    })
      .then((result) => {
        if (!active) return;
        if (result.locked) setLocked(true);
        else {
          setLocked(false);
          setSnapshot(result);
        }
      })
      .catch((e) => {
        if (active) {
          if (e instanceof ApiError && e.status === 404) {
            setUnavailable(true);
            return;
          }
          setLocked(e instanceof ApiError && e.status === 403);
          setError(e instanceof ApiError ? e.message : "读取失败，请刷新重试");
        }
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [token, password]);
  useEffect(() => {
    if (!snapshot) return;
    const check = () => {
      if (Date.parse(snapshot.expires_at) <= Date.now()) {
        setSnapshot(undefined);
        setUnavailable(true);
      }
    };
    const timer = setInterval(check, 1000);
    return () => clearInterval(timer);
  }, [snapshot]);
  if (unavailable) return <UnavailableShare branding={branding} />;
  return (
    <div className="shared-page">
      <ShareHeading branding={branding} />
      {error && !locked && <Alert type="warning" title={error} />}
      {locked ? (
        <Form
          className="share-password"
          size="large"
          onFinish={({ code }) => {
            if (code === password && error) return;
            setBusy(true);
            setError("");
            setPassword(code);
          }}
        >
          <h1>
            <LockOutlined />
            此文章需要访问密码
          </h1>
          {error && <Alert type="warning" title={error} />}
          <Form.Item
            name="code"
            rules={[{ required: true, message: "请输入访问密码" }]}
          >
            <Input.Password
              aria-label="访问密码"
              placeholder="请输入访问密码"
              autoFocus
            />
          </Form.Item>
          <Button block type="primary" htmlType="submit" loading={busy}>
            查看文章
          </Button>
          {branding && (
            <p className="share-password-brand" data-ui="share-password-brand">
              知迹 · 开源自托管知识库
            </p>
          )}
        </Form>
      ) : busy ? (
        <Spin />
      ) : snapshot ? (
        <>
          <h1>{snapshot.title}</h1>
          <small>
            R{snapshot.revision_number} · {date(snapshot.created_at)} · 分享至{" "}
            {date(snapshot.expires_at)}
          </small>
          <Preview
            text={snapshot.content}
            sizes={snapshot.image_sizes}
            share={{
              token,
              proof: snapshot.proof,
              downloads: snapshot.downloads,
            }}
          />
          {branding && <SharePromotion />}
        </>
      ) : null}
    </div>
  );
}
