import { Select } from "../Fields";
import { Celebration } from "./Celebration";
import { rules } from "./rules";
import { calendarFor, festivalName } from "./calendar";
import { useState } from "react";
import { Button, Popover, Switch } from "antd";
import { Decoration, Greeting, useFestivals } from "./Festivals";

function Motion() {
  const { appearance, saving, save, reduced } = useFestivals();
  const mode =
    appearance.motion === true
      ? "system"
      : appearance.motion === false
        ? "off"
        : "always";
  return (
    <>
      <div className="festival-option">
        节日动画
        <Select
          aria-label="节日动画"
          value={mode}
          disabled={saving || !appearance.enabled}
          options={[
            { value: "system", label: "跟随系统" },
            { value: "always", label: "始终开启" },
            { value: "off", label: "始终关闭" },
          ]}
          onChange={(value) =>
            void save({
              motion: value === "always" ? "always" : value === "system",
            })
          }
        />
      </div>
      {appearance.enabled && reduced && mode === "system" && (
        <small>
          浏览器报告了「减少动态效果」偏好。选择「始终开启」可在此账号下播放动画。
        </small>
      )}
    </>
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
        按北京时间切换节日，偏好随账号保存。编辑、全屏和后台时暂停动画。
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
  const {
    year,
    preview,
    previewRun,
    selectPreview,
    playing,
    setPreviewMotion,
    reduced,
    appearance,
  } = useFestivals();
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
        仅当前标签页可见，刷新后退出。
      </small>
      {preview && !playing && (
        <small>
          {reduced && appearance.motion === true
            ? "浏览器报告了「减少动态效果」偏好。"
            : "当前仅显示静态装饰。"}
          点击「播放预览动画」可临时开启。
        </small>
      )}
      {preview && (
        <div className="festival-sample" data-theme={preview.id}>
          <div>
            <strong>{preview.name}</strong>
            <Greeting />
            <Button size="small" onClick={() => setPreviewMotion(!playing)}>
              {playing ? "暂停预览动画" : "播放预览动画"}
            </Button>
          </div>
          {playing && (
            <Celebration
              key={previewRun}
              rule={preview}
              login={false}
              preview
            />
          )}
          <Decoration slot="scene" />
        </div>
      )}
    </section>
  );
}
