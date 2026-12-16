import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ComponentType,
  type ReactNode,
} from "react";
import type { components } from "../api.generated";
import { query, report, request, type User } from "../api";
import { festivalAt, calendarYear, festivalName } from "./calendar";
import type { Rule } from "./rules";
import "./festivals.css";

export type Appearance = components["schemas"]["Appearance"];
export type Status = components["schemas"]["StartupStatus"];
export type Slot = "mark" | "icon" | "scene" | "trim";
export type ArtProps = { slot: Slot; year: number };
const modules = import.meta.glob<{ default: ComponentType<ArtProps> }>(
  "./themes/*.tsx",
);
const defaults: Appearance = { enabled: true, motion: true, dismissed: null };
type State = {
  year: number;
  allowed: boolean;
  appearance: Appearance;
  saving: boolean;
  save: (patch: Partial<Appearance>) => Promise<void>;
  occasion?: ReturnType<typeof festivalAt>;
  preview?: Rule;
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
  const [preview, selectPreview] = useState<Rule>();
  const [saving, setSaving] = useState(false);
  const [guest, setGuest] = useState<Appearance>(() => ({
    ...defaults,
    dismissed: sessionStorage.getItem("knowtrace:guest-festival"),
  }));
  const appearance = me ? (me.appearance ?? defaults) : guest;
  const allowed = status.festivals_enabled;
  const occasion = festivalAt(status.server_time);
  const visible =
    allowed && appearance.enabled && appearance.dismissed !== occasion?.key;
  const active =
    me?.is_admin && preview ? preview : visible ? occasion?.rule : undefined;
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
      if (next.dismissed)
        sessionStorage.setItem("knowtrace:guest-festival", next.dismissed);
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
        save,
        occasion,
        preview,
        selectPreview,
        active,
        Art,
      }}
    >
      {Art && appearance.motion && <Celebration />}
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

function Celebration() {
  const { active, preview, occasion } = useFestivals();
  const [paused, setPaused] = useState(document.hidden);
  useEffect(() => {
    const visibility = () => setPaused(document.hidden);
    document.addEventListener("visibilitychange", visibility);
    return () => document.removeEventListener("visibilitychange", visibility);
  }, []);
  if (!active) return null;
  return (
    <span
      key={preview?.id ?? occasion?.key}
      aria-hidden="true"
      className="festival-shower"
      data-paused={paused}
      data-theme={active.id}
    >
      {Array.from({ length: 22 }, (_, i) => (
        <i
          key={i}
          style={{
            left: ((i * 37) % 100) + "%",
            animationDelay: ((i * 137) % 1500) + "ms",
          }}
        />
      ))}
    </span>
  );
}

export function GuestDismiss() {
  const { occasion, active, save } = useFestivals();
  if (!active || !occasion) return null;
  return (
    <button
      type="button"
      className="guest-dismiss"
      onClick={() => void save({ dismissed: occasion.key })}
    >
      关闭本次节日氛围
    </button>
  );
}
