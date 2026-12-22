import { FrameDialog } from "./FrameDialog";
import { useContext, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { Button, Result, Spin, Tooltip } from "antd";
import { ArrowLeftOutlined } from "@ant-design/icons";
import { act, date, request, type User } from "./api";
import { dateOnly } from "./datetime";
import { UserAvatar } from "./UserAvatar";
import {
  FeaturesContext,
  isMedal,
  Medal,
  medals,
  type Key,
  type Badge,
} from "./Contributions";

type Profile = User & {
  created_at: string;
  badges?: Badge[];
  progress?: Record<Key, { current: number; goal: number }>;
  stats: {
    created: number;
    revisions: number;
    cited: number;
    active_days: number;
    today: string;
    heatmap: Record<string, number>;
    recent: {
      title: string;
      at: string;
      document_id: string | null;
      memo_id: string | null;
      revision: number | null;
    }[];
  };
};
function BadgeShelf({
  profile,
  open,
}: {
  profile: Profile;
  open: (key: Key) => void;
}) {
  const badges = profile.badges ?? [];
  const selected = badges
    .filter((b) => b.featured && isMedal(b.badge))
    .map((b) => b.badge);
  const own = !!profile.progress;
  return (
    <section>
      <h2>
        成就勋章{" "}
        <small>
          {badges.length} / {Object.keys(medals).length}
        </small>
      </h2>
      {own && (
        <p>
          可在主页顶部展示最多 3 枚已获得的勋章，当前已选 {selected.length} 枚。
        </p>
      )}
      {!own && !badges.length && <p>暂未获得勋章</p>}
      <div className="medal-grid">
        {(Object.keys(medals) as Key[]).map((key) => {
          const badge = badges.find((b) => b.badge === key);
          if (!own && !badge) return null;
          const [name, rule] = medals[key];
          const progress = profile.progress?.[key];
          const pinned = selected.includes(key);
          return (
            <div className={badge ? "earned" : "locked"} key={key}>
              <button
                className="medal-detail"
                aria-label={"查看" + name + "详情"}
                onClick={() => open(key)}
              >
                <Medal kind={key} />
              </button>
              <strong>{name}</strong>
              {own && <small>{rule}</small>}
              {badge?.created_at && (
                <small>{dateOnly(badge.created_at)} 获得</small>
              )}
              {!badge && progress && (
                <small>
                  未解锁 · {progress.current} / {progress.goal}
                </small>
              )}
              {profile.avatar_frame === key && (
                <small className="worn-frame">佩戴中 · {medals[key][2]}</small>
              )}
              {own && badge && (
                <Button
                  size="small"
                  type={pinned ? "primary" : "default"}
                  disabled={!pinned && selected.length >= 3}
                  aria-label={(pinned ? "取消展示" : "展示") + name}
                  onClick={() =>
                    act("auth/me/badges", "PUT", {
                      badges: pinned
                        ? selected.filter((k) => k !== key)
                        : [...selected, key],
                    })
                  }
                >
                  {pinned ? "取消展示" : "展示"}
                </Button>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

function Heatmap({ stats }: { stats: Profile["stats"] }) {
  const scroll = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (scroll.current) scroll.current.scrollLeft = scroll.current.scrollWidth;
  }, [stats.today]);
  const end = Date.parse(stats.today + "T00:00:00Z");
  const days = Array.from(
    { length: 365 },
    (_, i) => new Date(end - (364 - i) * 86400000),
  );
  const padding = (days[0].getUTCDay() + 6) % 7;
  const total = Object.values(stats.heatmap).reduce((a, b) => a + b, 0);
  return (
    <section>
      <h2>
        过去一年 <small>{total} 次贡献</small>
      </h2>
      <div className="heat-scroll" ref={scroll}>
        <div className="heat-grid" aria-label="过去一年贡献热力图">
          {["一", "三", "五", "日"].map((day, i) => (
            <small key={day} style={{ gridColumn: 1, gridRow: i * 2 + 2 }}>
              {day}
            </small>
          ))}
          {days.map((day, i) => {
            const key = day.toISOString().slice(0, 10),
              n = stats.heatmap[key] ?? 0;
            const label = key + " · " + n + " 次贡献";
            const col = Math.floor((i + padding) / 7) + 2;
            return (
              <div
                className="heat-day"
                key={key}
                style={{ gridColumn: col, gridRow: ((i + padding) % 7) + 2 }}
              >
                {day.getUTCDate() <= 7 && day.getUTCDay() === 1 && i < 358 && (
                  <small>{day.getUTCMonth() + 1}月</small>
                )}
                <Tooltip title={label}>
                  <span aria-label={label} data-count={Math.min(4, n)} />
                </Tooltip>
              </div>
            );
          })}
        </div>
      </div>
      <div className="heat-note">
        <small>北京时间，同一篇文章每天计一次，备忘按条计。</small>
        <small>
          少{" "}
          {[0, 1, 2, 3, 4].map((n) => (
            <span key={n} data-count={n} />
          ))}{" "}
          多
        </small>
      </div>
    </section>
  );
}

export default function ContributionPage({ me }: { me: User }) {
  const { id } = useParams();
  const [detail, setDetail] = useState<Key>();
  const navigate = useNavigate();
  const flags = useContext(FeaturesContext);
  const path = "profiles/" + encodeURIComponent(id ?? "");
  const {
    data: p,
    isError,
    isPending,
  } = useQuery({
    queryKey: [path],
    enabled: !!flags?.profiles_enabled,
    queryFn: () => request<Profile>(path),
    gcTime: 0,
  });
  const back = (
    <Button
      icon={<ArrowLeftOutlined />}
      onClick={() =>
        window.history.state?.idx ? navigate(-1) : navigate("/library")
      }
    >
      返回
    </Button>
  );
  if (flags?.profiles_enabled === false || isError)
    return <Result status="404" title="个人主页不可用" extra={back} />;
  if (isPending) return <Spin />;
  const stats = p.stats;
  const own = me.id === id;
  const show = flags?.badges_enabled && !!p.badges;
  return (
    <main className="contributions">
      <div className="row">
        {back}
        <span>个人主页</span>
        {own && <Link to="/settings/profile">编辑个人资料</Link>}
      </div>
      <section className="contributor">
        <UserAvatar
          userId={id}
          name={p.username}
          avatar={p.avatar}
          size={76}
          frame={show ? p.avatar_frame : null}
        />
        <div>
          <h1>{p.username}</h1>
          <small>{dateOnly(p.created_at)} 加入</small>
        </div>
        {show &&
          p.badges
            ?.filter((b) => b.featured)
            .map((b) => (
              <button
                className="medal-detail"
                key={b.badge}
                aria-label={"查看精选" + medals[b.badge][0] + "详情"}
                onClick={() => setDetail(b.badge)}
              >
                <Medal kind={b.badge} compact />
              </button>
            ))}
      </section>
      <div className="metrics">
        {[
          ["创建文章", stats.created],
          ["提交修订", stats.revisions],
          ["被引用次数", stats.cited],
          ["累计贡献天数", stats.active_days],
        ].map(([label, count]) => (
          <div key={label}>
            <strong>{count}</strong>
            {label}
          </div>
        ))}
      </div>
      <small>
        {own ? "统计当前有权访问的空间" : "仅统计双方共有空间的内容"}
        ，修订次数包含首版。被引用次数按来源文章去重。
      </small>
      <Heatmap stats={stats} />
      {show && <BadgeShelf profile={p} open={setDetail} />}
      <section>
        <h2>最近贡献</h2>
        {!stats.recent.length && <p>暂无可见贡献</p>}
        {stats.recent.map((r, i) => (
          <div key={i} className="contribution-row">
            <small>{r.revision ? "R" + r.revision : "备忘"}</small>
            {r.document_id ? (
              <Link to={"/doc/" + r.document_id}>{r.title}</Link>
            ) : (
              <span>{r.title}</span>
            )}
            <small>{date(r.at)}</small>
          </div>
        ))}
      </section>
      {show &&
        detail &&
        id &&
        (own || p.badges?.some((b) => b.badge === detail)) && (
          <FrameDialog
            key={id + detail}
            user={p}
            userId={id}
            own={own}
            badges={p.badges ?? []}
            initial={detail}
            onClose={() => setDetail(undefined)}
          />
        )}
    </main>
  );
}
