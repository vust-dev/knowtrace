import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { dateOnly } from "./datetime";
import { Button, notification, Popover, Tooltip } from "antd";
import {
  LikeOutlined,
  DislikeOutlined,
  LikeFilled,
  DislikeFilled,
} from "@ant-design/icons";
import { achievementArt } from "./achievementArt";
import { act, query, request, useData } from "./api";
import type { components } from "./api.generated";
import { UserAvatar } from "./UserAvatar";
import "./contributions.css";

export type Features = {
  profiles_enabled: boolean;
  badges_enabled: boolean;
  feedback_enabled: boolean;
};
export const FeaturesContext = createContext<Features | undefined>(undefined);
export const medals = {
  first: ["初次落笔", "创建 1 篇文章", "初墨"],
  writer: ["知识积累", "创建 10 篇文章", "书韵"],
  builder: ["知识建造者", "创建 50 篇文章", "荣耀之冠"],
  library: ["知识宝库", "创建 100 篇文章", "藏阁"],
  maintainer: ["精益求精", "修订 20 篇不同文章", "朱批"],
  evergreen: ["常青知识", "同一篇文章的两次贡献相隔至少 90 天", "常青藤"],
  partner: ["协作伙伴", "修订他人创建的 5 篇文章", "合笔"],
  connector: ["触类旁通", "在自己创建的文章中引用 10 篇不同文章", "引枝"],
  hub: ["知识枢纽", "作品被 10 篇不同文章引用", "汇引"],
  appreciated: ["深受认可", "作品累计获得 20 次「有帮助」", "嘉许"],
  reader: ["热心读者", "为 20 篇不同文章提供反馈", "页语"],
  organizer: ["善于总结", "将 10 条备忘转换或追加至文章", "辑录"],
  regular: ["持之以恒", "累计贡献 30 天", "朝夕"],
  dedicated: ["持续耕耘", "累计贡献 100 天", "春耕"],
  anniversary: ["一路同行", "账号注册满 1 年", "岁印"],
} as const;
export type Key = keyof typeof medals;
export type Badge = {
  badge: Key;
  created_at?: string;
  featured: number | null;
  seen?: number;
};
/** 主页和悬浮卡片使用同一套勋章图形。 */
export function Medal({
  kind,
  compact = false,
}: {
  kind: Key;
  compact?: boolean;
}) {
  if (!isMedal(kind)) return null;
  const [name] = medals[kind];
  return (
    <img
      className="medal"
      data-ui="medal"
      src={achievementArt(kind, "medal", compact)}
      alt={name}
      onError={(e) => {
        e.currentTarget.hidden = true;
      }}
    />
  );
}

type ProfileSummary = components["schemas"]["ProfileSummary"];

/** 新版服务端可能返回当前客户端尚未收录的勋章。 */
export function isMedal(key: string): key is Key {
  return Object.hasOwn(medals, key);
}

/** 只展示可见贡献，详细记录留在个人主页。 */
function ProfileCard({ profile, id }: { profile: ProfileSummary; id: string }) {
  const flags = useContext(FeaturesContext);
  const { stats, badges } = profile;
  return (
    <section
      data-ui="profile-card"
      className="profile-card"
      aria-label={profile.username + " 的用户信息"}
    >
      <div className="profile-identity">
        <UserAvatar
          userId={id}
          name={profile.username}
          avatar={profile.avatar}
          frame={flags?.badges_enabled ? profile.avatar_frame : null}
          size={48}
        />
        <div>
          <strong>{profile.username}</strong>
          <small>{dateOnly(profile.created_at)} 加入</small>
        </div>
      </div>
      {flags?.badges_enabled && !!badges?.length && (
        <div className="profile-medals">
          {badges.map(({ badge }) => {
            if (!isMedal(badge)) return null;
            const [name, rule] = medals[badge];
            return (
              <Tooltip
                key={badge}
                title={name + " · " + rule}
                trigger={["hover", "focus"]}
              >
                <span tabIndex={0} aria-label={name + " · " + rule}>
                  <Medal kind={badge} compact />
                </span>
              </Tooltip>
            );
          })}
        </div>
      )}
      <dl data-slot="metrics">
        {(
          [
            ["创建文章", stats.created],
            ["提交修订", stats.revisions],
            ["被引用", stats.cited],
          ] as const
        ).map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <Link to={"/user/" + id}>
        查看个人主页 <span aria-hidden="true">→</span>
      </Link>
    </section>
  );
}

/** 延迟请求并为鼠标跨过浮层间隙留出时间。触屏沿用直接导航。 */
function ProfileLink({ id, children }: { id: string; children: ReactNode }) {
  const [active, setActive] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const viewer = query.getQueryData<{ id: string }>(["me"])?.id;
  const path = "profiles/" + id + "/summary";
  const { data, isError, isFetching } = useQuery({
    queryKey: [path, viewer],
    queryFn: ({ signal }) =>
      request<ProfileSummary>(path, "GET", undefined, signal),
    enabled: active,
    staleTime: 30_000,
    gcTime: 60_000,
  });
  function schedule(open: boolean, delay: number) {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setActive(open), delay);
  }
  useEffect(() => () => window.clearTimeout(timer.current), []);
  useEffect(() => {
    if (!active) return;
    function close(event: KeyboardEvent) {
      if (event.key === "Escape") {
        window.clearTimeout(timer.current);
        setActive(false);
      }
    }
    document.addEventListener("keydown", close);
    return () => document.removeEventListener("keydown", close);
  }, [active]);
  const visible = active && !!data && !isError && !isFetching;
  return (
    <Popover
      trigger={[]}
      placement="bottomLeft"
      open={visible}
      destroyOnHidden
      content={
        visible && (
          <div
            onPointerEnter={() => window.clearTimeout(timer.current)}
            onPointerLeave={() => schedule(false, 200)}
            onFocus={() => window.clearTimeout(timer.current)}
            onBlur={() => schedule(false, 200)}
          >
            <ProfileCard id={id} profile={data} />
          </div>
        )
      }
    >
      <Link
        className="author-link"
        to={"/user/" + id}
        onPointerEnter={(event) => {
          if (event.pointerType === "mouse") schedule(true, 400);
        }}
        onPointerLeave={() => schedule(false, 200)}
        onFocus={(event) => {
          if (event.currentTarget.matches(":focus-visible")) schedule(true, 0);
        }}
        onBlur={() => schedule(false, 200)}
      >
        {children}
      </Link>
    </Popover>
  );
}

/** 仅为开启主页且未删除的用户提供预览和导航。 */
export function Author({
  id,
  name,
  avatar,
  size = 20,
}: {
  id?: string;
  name: string;
  avatar?: string | null;
  size?: number;
}) {
  const features = useContext(FeaturesContext);
  const label = (
    <>
      <UserAvatar userId={id} name={name} avatar={avatar} size={size} /> {name}
    </>
  );
  return features?.profiles_enabled && id && !name.endsWith("（已删除）") ? (
    <ProfileLink key={id} id={id}>
      {label}
    </ProfileLink>
  ) : (
    label
  );
}

export function ContributionProvider({ children }: { children: ReactNode }) {
  const flags = useData<Features>("system/info");
  return (
    <FeaturesContext.Provider value={flags}>
      {flags?.badges_enabled && <BadgeNotices />}
      {children}
    </FeaturesContext.Provider>
  );
}

function BadgeNotices() {
  const [api, holder] = notification.useNotification({
    placement: "topRight",
    top: 14,
    pauseOnHover: false,
  });
  const shown = useRef(new Set<Key>());
  const { data } = useQuery({
    queryKey: ["auth/me/badges"],
    queryFn: () => request<Badge[]>("auth/me/badges"),
    refetchInterval: 60000,
  });
  useEffect(() => {
    const fresh =
      data
        ?.filter(
          (b) => isMedal(b.badge) && !b.seen && !shown.current.has(b.badge),
        )
        .map((b) => b.badge) ?? [];
    if (!fresh.length) return;
    fresh.forEach((k) => shown.current.add(k));
    api.success({
      title: "获得新勋章",
      className: "badge-notice",
      closable: false,
      description: fresh.map((k) => medals[k][0]).join("、"),
      duration: 3,
    });
    void request("auth/me/badges/seen", "PUT", { badges: fresh }).catch(() =>
      fresh.forEach((k) => shown.current.delete(k)),
    );
  }, [api, data]);
  return holder;
}

type Feedback = {
  helpful: number;
  improve: number;
  mine: "helpful" | "improve" | null;
  can_vote: boolean;
};
const feedbackOptions = [
  {
    key: "helpful",
    label: "有帮助",
    outline: LikeOutlined,
    filled: LikeFilled,
  },
  {
    key: "improve",
    label: "需要改进",
    outline: DislikeOutlined,
    filled: DislikeFilled,
  },
] as const;

/** 作者不能新增反馈，但成为当前修订作者之前留下的反馈仍可撤销。 */
export function ArticleFeedback({
  doc,
}: {
  doc: { id: string; current_revision_id: string; status: string };
}) {
  const flags = useContext(FeaturesContext);
  const path = "documents/" + doc.id + "/feedback";
  const enabled = flags?.feedback_enabled && doc.status !== "draft";
  const data = useData<Feedback>(enabled ? path : "");
  if (!enabled || !data) return null;
  return (
    <div className="article-feedback" data-ui="article-feedback">
      <strong>这篇文章对你有帮助吗？</strong>
      <div data-slot="feedback-actions">
        {feedbackOptions.map(({ key, label, outline, filled }) => {
          const active = data.mine === key;
          const disabled = !data.can_vote && !active;
          const Icon = active ? filled : outline;
          const button = (
            <Button
              key={key}
              data-slot={key}
              type="text"
              aria-pressed={active}
              disabled={disabled}
              icon={<Icon />}
              onClick={() =>
                act<Feedback>(
                  path,
                  "PUT",
                  {
                    vote: active ? null : key,
                    revision_id: doc.current_revision_id,
                  },
                  (value) => query.setQueryData([path], value),
                )
              }
            >
              {label} {data[key]}
            </Button>
          );
          return disabled ? (
            <Tooltip
              key={key}
              title="作者不能评价自己的文章"
              trigger={["hover", "focus", "click"]}
            >
              <span tabIndex={0}>{button}</span>
            </Tooltip>
          ) : (
            button
          );
        })}
      </div>
    </div>
  );
}
