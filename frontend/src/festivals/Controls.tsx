import { rules } from "./rules";
import { calendarFor, festivalName } from "./calendar";
import { useState } from "react";
import { Button, Popover, Select, Switch } from "antd";
import { Decoration, Greeting, useFestivals } from "./Festivals";

function Motion() {
  const { appearance, saving, save } = useFestivals();
  return (
    <div className="festival-option">
      节日动画
      <Switch
        aria-label="节日动画"
        checked={appearance.motion}
        disabled={saving || !appearance.enabled}
        onChange={(motion) => void save({ motion })}
      />
    </div>
  );
}

export function FestivalButton({ openProfile }: { openProfile: () => void }) {
  const { year, active, Art, preview, selectPreview, occasion, save, saving } =
    useFestivals();
  if (!active || !Art) return null;
  if (preview)
    return (
      <Button size="small" onClick={() => selectPreview()}>
        退出预览
      </Button>
    );
  return (
    <Popover
      trigger="click"
      placement="bottomRight"
      title={festivalName(active, year) + " · 节日氛围"}
      content={
        <div className="festival-options">
          <Greeting />
          <Motion />
          <Button
            type="link"
            disabled={saving}
            onClick={() => void save({ dismissed: occasion?.key })}
          >
            关闭本次节日氛围
          </Button>
          <Button type="link" onClick={openProfile}>
            前往个人资料
          </Button>
        </div>
      }
    >
      <Button type="text" className="festival-toggle" aria-label="节日氛围">
        <Decoration slot="icon" />
      </Button>
    </Popover>
  );
}

export function AppearanceSettings() {
  const { allowed, appearance, occasion, saving, save } = useFestivals();
  const dismissed = occasion && appearance.dismissed === occasion.key;
  return (
    <section className="narrow">
      <h3>外观与体验</h3>
      {!allowed && <small>管理员已关闭全站节日氛围，个人偏好仍会保留。</small>}
      <div className="center-line">
        节日氛围
        <Switch
          aria-label="节日氛围"
          checked={appearance.enabled}
          disabled={saving}
          onChange={(enabled) => void save({ enabled, dismissed: null })}
        />
      </div>
      <Motion />
      <small>
        按北京时间自动切换。偏好随账号保存，动画遵循设备的减少动态效果设置。
      </small>
      {allowed && appearance.enabled && dismissed && (
        <div>
          <Button
            disabled={saving}
            onClick={() => void save({ dismissed: null })}
          >
            恢复本次{occasion.rule.name}氛围
          </Button>
        </div>
      )}
    </section>
  );
}

export function FestivalPreview() {
  const { year, preview, selectPreview } = useFestivals();
  const calendar = calendarFor(year);
  const [id, choose] = useState(preview?.id ?? rules[0].id);
  const selected = calendar.find((item) => item.rule.id === id)!;
  return (
    <section className="festival-preview">
      <h3>节日主题预览</h3>
      <div className="actions">
        <Select
          aria-label="预览节日"
          value={id}
          onChange={choose}
          showSearch={{ optionFilterProp: "label" }}
          options={calendar.map(({ rule, range }) => ({
            value: rule.id,
            label: range + "　" + rule.name,
          }))}
        />
        <Button onClick={() => selectPreview(selected.rule)}>预览效果</Button>
        {preview && <Button onClick={() => selectPreview()}>退出预览</Button>}
      </div>
      <small>
        {year} 年 · 共 {rules.length} 个主题。
        {selected.overlap && selected.overlap + "。"}
        仅在当前标签页生效。返回工作台可查看实际布局，刷新后退出预览。
      </small>
      {preview && (
        <div className="festival-sample" data-theme={preview.id}>
          <div>
            <strong>{preview.name}</strong>
            <Greeting />
          </div>
          <Decoration slot="scene" />
        </div>
      )}
    </section>
  );
}
