import { Select, Input } from "./Fields";
import { useState } from "react";
import { Modal, Form } from "antd";
import { options, useData, type Item, type Doc, type Revision } from "./api";

export type Source = { wid: string; pid: string; id: string };
export function ReferencePicker({
  source,
  selection,
  close,
  insert,
}: {
  source: Source;
  selection: string;
  close: () => void;
  insert: (markdown: string) => void;
}) {
  const [wid, setSpace] = useState(source.wid);
  const [pid, setProject] = useState<string | undefined>(source.pid);
  const [id, setDoc] = useState<string>();
  const [rid, setRevision] = useState("");
  const [label, setLabel] = useState(selection);
  const spaces = useData<Item[]>("workspaces");
  const projects = useData<Item[]>("workspaces/" + wid + "/projects");
  const docs = useData<Doc[]>(pid ? "projects/" + pid + "/documents" : "");
  const revisions = useData<Revision[]>(
    id ? "documents/" + id + "/revisions" : "",
  );
  const target = docs?.find((d) => d.id === id);
  const version = revisions?.find((r) => r.id === rid);
  const title = version
    ? version.title + " · R" + version.revision_number
    : target?.title;
  function choose(value?: string) {
    setDoc(value);
    setRevision("");
  }
  return (
    <Modal
      open
      title="引用文章"
      onCancel={close}
      okText="插入引用"
      okButtonProps={{ disabled: !target || (!!rid && !version) }}
      onOk={() => {
        const text = (label.trim() || title || "")
          .replace(/([\\[\]*_`~<>])/g, "\\$1")
          .replace(/[\r\n]+/g, " ");
        insert(
          "[" + text + "](/#/doc/" + id + (rid ? "?revision=" + rid : "") + ")",
        );
      }}
    >
      <Form layout="vertical">
        <Form.Item label="工作空间">
          <Select
            aria-label="引用空间"
            value={wid}
            options={options(spaces || [])}
            onChange={(v) => {
              setSpace(v);
              setProject(undefined);
              choose();
            }}
          />
        </Form.Item>
        <Form.Item label="项目">
          <Select
            aria-label="引用项目"
            placeholder="选择项目"
            value={pid}
            options={options(projects || [])}
            onChange={(v) => {
              setProject(v);
              choose();
            }}
          />
        </Form.Item>
        <Form.Item label="文章">
          <Select
            aria-label="引用文章标题"
            showSearch={{ optionFilterProp: "label" }}
            placeholder="搜索文章标题"
            value={id}
            disabled={!pid}
            loading={!!pid && !docs}
            options={docs
              ?.filter((d) => d.id !== source.id)
              .map((d) => ({ value: d.id, label: d.title }))}
            onChange={choose}
          />
        </Form.Item>
        <Form.Item label="阅读版本">
          <Select
            aria-label="阅读版本"
            value={rid}
            disabled={!id}
            options={[
              { value: "", label: "跟随最新版本" },
              ...(revisions || []).map((r) => ({
                value: r.id,
                label: "固定 R" + r.revision_number + " · " + r.title,
              })),
            ]}
            onChange={setRevision}
          />
        </Form.Item>
        <Form.Item
          label="显示文字（选填）"
          extra="引用不会授予阅读权限。显示文字会成为正文的一部分，分享时也可见。"
        >
          <Input
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder={title || "默认使用文章标题"}
          />
        </Form.Item>
      </Form>
    </Modal>
  );
}
