import {
  createContext,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type ComponentType,
  type ReactNode,
} from "react";
import {
  CloseOutlined,
  PauseOutlined,
  PlayCircleOutlined,
} from "@ant-design/icons";
import type { components } from "../api.generated";
import { query, report, request, type User } from "../api";
import { festivalAt, calendarYear, festivalName } from "./calendar";
import type { Rule } from "./rules";
import { Celebration } from "./Celebration";
import "./festivals.css";

const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
function subscribeMotion(change: () => void) {
  reducedMotion.addEventListener("change", change);
  return () => reducedMotion.removeEventListener("change", change);
}

export type Appearance = components["schemas"]["Appearance"];
export type Status = components["schemas"]["StartupStatus"];
export type Slot = "mark" | "icon" | "scene" | "trim";
export type ArtProps = { slot: Slot; year: number };
const modules = import.meta.glob<{ default: ComponentType<ArtProps> }>(
  "./themes/*.tsx",
);
const defaults: Appearance = { enabled: true, motion: true, dismissed: null };
const guestMotionKey = "knowtrace:guest-festival-motion";
const guestDismissedKey = "knowtrace:guest-festival";

/** 仅手动选择覆盖设备偏好，跳过某次节日仍只影响当前标签页。 */
function readGuestAppearance(): Appearance {
  const guest = { ...defaults };
  try {
    guest.dismissed = sessionStorage.getItem(guestDismissedKey);
    const motion = localStorage.getItem(guestMotionKey);
    if (motion === "play") guest.motion = "always";
    if (motion === "pause") guest.motion = false;
  } catch {
    // 浏览器限制存储时仍允许访客登录。
  }
  return guest;
}

/** 分开保存本次操作，避免关闭节日时覆盖其他标签页的播放选择。 */
function saveGuestPreference(patch: Partial<Appearance>) {
  try {
    if (patch.motion === "always" || patch.motion === false) {
      localStorage.setItem(
        guestMotionKey,
        patch.motion === "always" ? "play" : "pause",
      );
    }
    if (patch.dismissed)
      sessionStorage.setItem(guestDismissedKey, patch.dismissed);
  } catch {
    // 存储不可写时，手动选择仍在当前页面内生效。
  }
}

type State = {
  year: number;
  allowed: boolean;
  appearance: Appearance;
  saving: boolean;
  reduced: boolean;
  playing: boolean;
  setPreviewMotion: (play: boolean) => void;
  save: (patch: Partial<Appearance>) => Promise<void>;
  occasion?: ReturnType<typeof festivalAt>;
  preview?: Rule;
  previewRun: number;
  selectPreview: (rule?: Rule) => void;
  active?: Rule;
  Art?: ComponentType<ArtProps>;
};
const Context = createContext<State | null>(null);
export function useFestivals() {
  const value = useContext(Context);
  if (!value) throw new Error("Missing Festivals provider");
  return value;
}

export function Festivals({
  status,
  me,
  children,
}: {
  status: Status;
  me?: User;
  children: ReactNode;
}) {
  const reduced = useSyncExternalStore(
    subscribeMotion,
    () => reducedMotion.matches,
  );
  const [preview, setPreview] = useState<Rule>();
  const [previewMotion, setPreviewMotion] = useState<boolean>();
  const [previewRun, setPreviewRun] = useState(0);
  function selectPreview(rule?: Rule) {
    setPreview(rule);
    if (!rule) setPreviewMotion(undefined);
    if (rule) setPreviewRun((run) => run + 1);
  }
  const [saving, setSaving] = useState(false);
  const [guest, setGuest] = useState(readGuestAppearance);
  const appearance = me ? (me.appearance ?? defaults) : guest;
  const allowed = status.festivals_enabled;
  const automatic =
    appearance.motion === "always" || (appearance.motion === true && !reduced);
  const previewing = Boolean(me?.is_admin && preview);
  const playing = previewing ? (previewMotion ?? automatic) : automatic;
  const occasion = festivalAt(status.server_time);
  const visible =
    allowed && appearance.enabled && appearance.dismissed !== occasion?.key;
  const active = previewing ? preview : visible ? occasion?.rule : undefined;
  const [loaded, setLoaded] = useState<Pick<State, "Art" | "active">>({});
  useEffect(() => {
    if (!active) return;
    let current = true;
    modules["./themes/" + active.id + ".tsx"]()
      .then(({ default: Art }) => {
        if (current) setLoaded({ Art, active });
      })
      .catch((error) => console.warn("节日装饰加载失败", error));
    return () => {
      current = false;
    };
  }, [active]);
  async function save(patch: Partial<Appearance>) {
    if (saving) return;
    const next = { ...appearance, ...patch };
    if (!me) {
      setGuest(next);
      saveGuestPreference(patch);
      return;
    }
    setSaving(true);
    try {
      const saved = await request<Appearance>(
        "auth/me/appearance",
        "PUT",
        next,
      );
      query.setQueryData<User>(
        ["me"],
        (current) => current && { ...current, appearance: saved },
      );
    } catch (e) {
      report(e);
    } finally {
      setSaving(false);
    }
  }
  const Art = loaded.active === active ? loaded.Art : undefined;
  return (
    <Context.Provider
      value={{
        year: calendarYear(status.server_time),
        allowed,
        appearance,
        saving,
        reduced,
        playing,
        setPreviewMotion,
        save,
        occasion,
        preview,
        previewRun,
        selectPreview,
        active,
        Art,
      }}
    >
      {Art && active && playing && (
        <Celebration
          key={previewing ? previewRun : (me?.id ?? "guest") + occasion?.key}
          rule={active}
          login={!me}
          preview={previewing}
        />
      )}
      {children}
    </Context.Provider>
  );
}

export function Decoration({ slot }: { slot: Slot }) {
  const state = useContext(Context);
  if (!state?.Art || !state.active) return null;
  const { Art, active } = state;
  return (
    <span
      aria-hidden="true"
      className={"festival-art festival-" + slot}
      data-theme={active.id}
    >
      <Art slot={slot} year={state.year} />
    </span>
  );
}

export function Greeting() {
  const { active, Art, year } = useFestivals();
  return active && Art ? (
    <p className="festival-greeting">
      {active.id === "anniversary" && festivalName(active, year) + " · "}
      {active.greeting}
    </p>
  ) : null;
}

/** 桌面插画区与窄屏登录表单共用访客动画控件。 */
export function GuestDismiss() {
  const { occasion, active, save, playing } = useFestivals();
  if (!active || !occasion) return null;
  return (
    <div className="guest-festival" data-ui="guest-festival">
      <button
        type="button"
        onClick={() => void save({ motion: playing ? false : "always" })}
      >
        {playing ? (
          <PauseOutlined aria-hidden />
        ) : (
          <PlayCircleOutlined aria-hidden />
        )}
        {playing ? "暂停动画" : "播放动画"}
      </button>
      <button
        type="button"
        onClick={() => void save({ dismissed: occasion.key })}
      >
        <CloseOutlined aria-hidden />
        关闭本次节日氛围
      </button>
    </div>
  );
}
