import { fieldRule, fieldCount } from "../fieldLimits";
import { UserAvatar } from "../UserAvatar";
import { useState } from "react";
import {
  Button,
  Checkbox,
  Form,
  Input,
  Modal,
  Select,
  Popconfirm,
  Table,
  Tag,
  Empty,
} from "antd";
import { UserAddOutlined } from "@ant-design/icons";
import { act, useData, usePasswordPolicy, type Item, type User } from "../api";
import { Handover, type HandoverSpace } from "./Handover";
import { DeleteUser } from "./DeleteUser";
import { Grants, levels, type Role } from "./shared";

type Account = User &
  Pick<Role, "grants"> & {
    direct_grants: Role["grants"];
    handover_spaces: HandoverSpace[];
  };

function EffectiveGrants({
  account,
  spaces,
  roles,
}: {
  account: Account;
  spaces: Item[];
  roles: Role[];
}) {
  return (
    <>
      <Grants role={account} spaces={spaces} />
      {!!Object.keys(account.grants).length && (
        <details className="grant-sources">
          <summary>查看权限来源</summary>
          {Object.keys(account.grants).map((id) => {
            const direct = account.direct_grants[id];
            return (
              <div key={id}>
                <strong>{spaces.find((s) => s.id === id)?.name}</strong>
                {direct && <div>直接授权 · {levels[direct]}</div>}
                {roles
                  .filter((r) => r.grants[id])
                  .map((r) => (
                    <div key={r.id}>
                      角色「{r.name}」 · {levels[r.grants[id]]}
                    </div>
                  ))}
              </div>
            );
          })}
        </details>
      )}
    </>
  );
}
export function Users({ spaces }: { spaces: Item[] }) {
  const passwordPolicy = usePasswordPolicy();
  const users = useData<Account[]>("users");
  const roles = useData<Role[]>("roles") || [];
  const [adding, add] = useState(false);
  const [transfer, setTransfer] = useState<{
    user: Account;
    action?: "禁用";
  }>();
  const [deleting, setDeleting] = useState<User>();
  const [target, assign] = useState<User>();
  const [filter, find] = useState("");
  const [selected, choose] = useState<string[]>([]);
  const assigned = (id: string) => roles.filter((r) => r.user_ids.includes(id));
  function save() {
    if (!target) return;
    const changes = Object.fromEntries(
      roles
        .filter(
          (r) => r.user_ids.includes(target.id) !== selected.includes(r.id),
        )
        .map((r) => [r.id, r.version]),
    );
    void act(
      "users/" + target.id + "/roles",
      "PUT",
      { changes, selected },
      () => assign(undefined),
    );
  }
  return (
    <>
      <div className="center-tools">
        <Input.Search
          allowClear
          placeholder="搜索用户名"
          onChange={(e) => find(e.target.value.trim().toLowerCase())}
        />
        <Button
          type="primary"
          icon={<UserAddOutlined />}
          onClick={() => add(true)}
        >
          新建用户
        </Button>
      </div>
      <p>
        同一空间内，角色和直接授权取最高权限（所有者 ＞ 编辑者 ＞
        只读）。仅显示你拥有的空间。
      </p>
      <Table<Account>
        rowKey="id"
        loading={!users}
        scroll={{ x: 800 }}
        pagination={{ hideOnSinglePage: true }}
        dataSource={users?.filter((u) =>
          u.username.toLowerCase().includes(filter),
        )}
        columns={[
          {
            title: "用户名",
            render: (_, u) => (
              <div className="actions">
                <UserAvatar userId={u.id} name={u.username} avatar={u.avatar} />
                <strong>{u.username}</strong>
              </div>
            ),
          },
          {
            title: "账号状态",
            width: 110,
            render: (_, u) => (
              <Tag color={u.is_active ? "green" : "default"}>
                {u.is_active ? "正常" : "已禁用"}
              </Tag>
            ),
          },
          {
            title: "所属角色",
            render: (_, u) =>
              u.is_admin ? (
                <Tag color="blue">系统管理员</Tag>
              ) : assigned(u.id).length ? (
                <div className="grant-tags">
                  {assigned(u.id).map((r) => (
                    <Tag key={r.id}>{r.name}</Tag>
                  ))}
                </div>
              ) : (
                <small>未分配角色</small>
              ),
          },
          {
            title: "生效空间权限",
            render: (_, u) =>
              u.is_active ? (
                <EffectiveGrants
                  account={u}
                  spaces={spaces}
                  roles={assigned(u.id)}
                />
              ) : (
                <small>已停用</small>
              ),
          },
          {
            title: "操作",
            width: 264,
            render: (_, u) =>
              u.is_admin ? (
                <small>系统账号</small>
              ) : (
                <div className="actions">
                  <Button
                    type="link"
                    onClick={() => {
                      assign(u);
                      choose(assigned(u.id).map((r) => r.id));
                    }}
                  >
                    分配角色
                  </Button>
                  {!!u.handover_spaces.length && (
                    <Button
                      type="link"
                      onClick={() => setTransfer({ user: u })}
                    >
                      交接空间
                    </Button>
                  )}
                  {u.is_active && u.handover_spaces.length ? (
                    <Button
                      type="link"
                      danger
                      onClick={() => setTransfer({ user: u, action: "禁用" })}
                    >
                      禁用
                    </Button>
                  ) : (
                    <Popconfirm
                      title={
                        u.is_active
                          ? "禁用后将立即退出所有会话，确认禁用？"
                          : "确认启用该用户？"
                      }
                      onConfirm={() =>
                        act("users/" + u.id, "PATCH", {
                          is_active: !u.is_active,
                        })
                      }
                    >
                      <Button type="link" danger={u.is_active}>
                        {u.is_active ? "禁用" : "启用"}
                      </Button>
                    </Popconfirm>
                  )}
                  <Button type="link" danger onClick={() => setDeleting(u)}>
                    删除
                  </Button>
                </div>
              ),
          },
        ]}
      />
      {transfer && (
        <Handover
          user={transfer.user}
          spaces={transfer.user.handover_spaces}
          action={transfer.action}
          close={() => setTransfer(undefined)}
        />
      )}
      {deleting && (
        <DeleteUser user={deleting} close={() => setDeleting(undefined)} />
      )}
      <Modal
        title="新建用户"
        open={adding}
        destroyOnHidden
        footer={null}
        onCancel={() => add(false)}
      >
        <Form
          layout="vertical"
          onFinish={({ roleIds = [], ...credentials }) => {
            const role_versions = Object.fromEntries(
              roles
                .filter((r) => roleIds.includes(r.id))
                .map((r) => [r.id, r.version]),
            );
            void act("users", "POST", { ...credentials, role_versions }, () =>
              add(false),
            );
          }}
        >
          <Form.Item
            label="用户名"
            name="username"
            rules={[fieldRule("用户名")]}
          >
            <Input count={fieldCount("用户名")} autoComplete="off" />
          </Form.Item>
          <Form.Item label="初始密码" name="password" {...passwordPolicy}>
            <Input.Password autoComplete="new-password" />
          </Form.Item>
          <Form.Item name="roleIds" label="所属角色（选填）">
            <Select
              mode="multiple"
              placeholder="选择角色，也可以稍后分配"
              options={roles.map((r) => ({ label: r.name, value: r.id }))}
            />
          </Form.Item>
          <Button htmlType="submit" type="primary">
            创建用户
          </Button>
        </Form>
      </Modal>
      <Modal
        title={"分配角色 · " + target?.username}
        open={!!target}
        onOk={save}
        onCancel={() => assign(undefined)}
        okText="保存分配"
        okButtonProps={{ disabled: !roles.length }}
      >
        <p>
          同一空间取最高权限。取消勾选只移除该角色的授权，其他角色和直接授权仍然有效。
        </p>
        {!roles.length && <Empty description="请先在「角色权限」中新建角色" />}
        {roles.map((r) => (
          <div className="center-line" key={r.id}>
            <Checkbox
              checked={selected.includes(r.id)}
              onChange={(e) =>
                choose(
                  e.target.checked
                    ? [...selected, r.id]
                    : selected.filter((id) => id !== r.id),
                )
              }
            >
              {r.name}
            </Checkbox>
            <Grants role={r} spaces={spaces} />
          </div>
        ))}
      </Modal>
    </>
  );
}
