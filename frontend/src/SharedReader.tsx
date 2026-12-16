import { useState, useEffect } from "react";
import { useParams } from "react-router";
import { Alert, Button, Input, Spin, Form, Tag } from "antd";
import { LockOutlined } from "@ant-design/icons";
import { Brand } from "./Brand";
import { ApiError, date, request } from "./api";
import { Preview } from "./Preview";

type Snapshot = {
  locked?: false;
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
  return (
    <div className="shared-page">
      <div className="row">
        <Brand />
        <Tag color="green">限时分享</Tag>
      </div>
      <SharedContent key={token} token={token} />
    </div>
  );
}
function SharedContent({ token }: { token: string }) {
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
        setError("分享已过期");
      }
    };
    const timer = setInterval(check, 1000);
    return () => clearInterval(timer);
  }, [snapshot]);
  return (
    <>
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
              autoComplete="current-password"
              autoFocus
            />
          </Form.Item>
          <Button block type="primary" htmlType="submit" loading={busy}>
            查看文章
          </Button>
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
            share={{
              token,
              proof: snapshot.proof,
              downloads: snapshot.downloads,
            }}
          />
        </>
      ) : null}
    </>
  );
}
