import { fieldRule, fieldCount } from "../fieldLimits";
import { useState } from "react";
import {
  Button,
  Form,
  Input,
  Modal,
  Popconfirm,
  Radio,
  Select,
  Table,
  Tag,
  Empty,
} from "antd";
import { PlusOutlined } from "@ant-design/icons";
import { act, useData, type Item, type User } from "../api";
import { Grants, levelOptions, type Role } from "./shared";

export function Roles({ spaces }: { spaces: Item[] }) {
  const users = useData<User[]>("users") || [];
  const roles = useData<Role[]>("roles");
  const [editing, edit] = useState<Role>();
  const owned = spaces.filter((s) => s.role === "owner");
  const [filter, find] = useState("");
  return (
    <>
      <div className="center-tools">
        <Input.Search
          allowClear
          placeholder="搜索角色、用户或空间"
          onChange={(e) => find(e.target.value.trim().toLowerCase())}
        />
        <Button
          type="primary"
          icon={<PlusOutlined />}
          onClick={() =>
            edit({ name: "", id: "", version: 0, grants: {}, user_ids: [] })
          }
        >
          新建角色
        </Button>
      </div>
      <p>
        将用户加入角色后，他们即可访问该角色授权的空间。多项授权同时生效时，取最高权限。
      </p>
      <Table<Role>
        rowKey="id"
        loading={!roles}
        scroll={{ x: 690 }}
        pagination={{ hideOnSinglePage: true }}
        locale={{
          emptyText: (
            <Empty description="暂无角色，创建角色可批量授予空间权限" />
          ),
        }}
        dataSource={roles?.filter((r) =>
          [
            r.name,
            ...users
              .filter((u) => r.user_ids.includes(u.id))
              .map((u) => u.username),
            ...spaces.filter((s) => r.grants[s.id]).map((s) => s.name),
          ].some((s) => s.toLowerCase().includes(filter)),
        )}
        columns={[
          {
            title: "角色名称",
            dataIndex: "name",
            width: "19%",
            render: (name) => <strong>{name}</strong>,
          },
          {
            title: "角色成员",
            width: "26%",
            render: (_, r) =>
              r.user_ids.length ? (
                <div className="grant-tags">
                  {users
                    .filter((u) => r.user_ids.includes(u.id))
                    .map((u) => (
                      <Tag key={u.id}>
                        {u.username}
                        {!u.is_active && "（已禁用）"}
                      </Tag>
                    ))}
                </div>
              ) : (
                <small>暂无成员</small>
              ),
          },
          {
            title: "可访问空间与权限",
            render: (_, role) => <Grants role={role} spaces={spaces} />,
          },
          {
            title: "操作",
            width: 134,
            render: (_, role) => (
              <div className="actions">
                <Button type="link" onClick={() => edit(role)}>
                  编辑
                </Button>
                <Popconfirm
                  title={"删除角色「" + role.name + "」？"}
                  description="该角色的空间授权将立即撤销，其他授权保留。"
                  onConfirm={() =>
                    act(
                      "roles/" + role.id + "?version=" + role.version,
                      "DELETE",
                    )
                  }
                >
                  <Button type="link" danger>
                    删除
                  </Button>
                </Popconfirm>
              </div>
            ),
          },
        ]}
      />
      <Modal
        width={660}
        open={!!editing}
        destroyOnHidden
        title={editing?.id ? "编辑角色" : "新建角色"}
        onCancel={() => edit(undefined)}
        footer={null}
      >
        {editing && (
          <Form
            layout="vertical"
            initialValues={{
              ...editing,
              grants: Object.fromEntries(
                owned.map((s) => [s.id, editing.grants[s.id] || "none"]),
              ),
            }}
            onFinish={(v) => {
              const grants = Object.fromEntries(
                Object.entries(v.grants || {}).filter(
                  ([, level]) => level && level !== "none",
                ),
              );
              void act(
                editing.id ? "roles/" + editing.id : "roles",
                editing.id ? "PUT" : "POST",
                { ...v, grants, version: editing.version },
                () => edit(undefined),
              );
            }}
          >
            <Form.Item
              label="角色名称"
              name="name"
              rules={[fieldRule("角色名称")]}
            >
              <Input
                count={fieldCount("角色名称")}
                placeholder="例如：测试团队"
              />
            </Form.Item>
            <Form.Item name="user_ids" label="角色成员">
              <Select
                mode="multiple"
                showSearch={{ optionFilterProp: "label" }}
                placeholder="搜索并选择用户，可多选"
                options={users
                  .filter((u) => !u.is_admin)
                  .map((u) => ({
                    value: u.id,
                    label: u.username + (u.is_active ? "" : "（已禁用）"),
                  }))}
              />
            </Form.Item>
            <strong>空间访问权限</strong>
            <p>
              只读可查看和搜索，编辑者可维护内容，所有者还可管理项目、成员和空间。
            </p>
            {owned.map((s) => (
              <div className="center-line" key={s.id}>
                <span>{s.name}</span>
                <Form.Item
                  name={["grants", s.id]}

                  noStyle
                >
                  <Radio.Group
                    aria-label={s.name}
                    optionType="button"
                    buttonStyle="solid"
                    options={[
                      { value: "none", label: "无权限" },
                      ...levelOptions,
                    ]}
                  />
                </Form.Item>
              </div>
            ))}
            {!owned.length && (
              <p>暂无可授权的空间。仅可配置你拥有所有者权限的空间。</p>
            )}
            <div className="center-submit">
              <Button onClick={() => edit(undefined)}>取消</Button>
              <Button htmlType="submit" type="primary">
                保存角色
              </Button>
            </div>
          </Form>
        )}
      </Modal>
    </>
  );
}
