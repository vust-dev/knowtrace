import {
  createContext,
  useContext,
  useEffect,
  useRef,
  type ReactNode,
} from "react";
import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { Button, notification } from "antd";
import {
  BankOutlined,
  BookOutlined,
  CommentOutlined,
  FireOutlined,
  LinkOutlined,
  StarOutlined,
  CalendarOutlined,
  CoffeeOutlined,
  CrownOutlined,
  DeploymentUnitOutlined,
  DislikeOutlined,
  EditOutlined,
  LikeOutlined,
  ReadOutlined,
  RocketOutlined,
  TeamOutlined,
  ThunderboltOutlined,
} from "@ant-design/icons";
import { act, query, request, useData } from "./api";
import { UserAvatar } from "./UserAvatar";
import "./contributions.css";

export type Features = {
  profiles_enabled: boolean;
  badges_enabled: boolean;
  feedback_enabled: boolean;
};
export const FeaturesContext = createContext<Features | undefined>(undefined);
export const medals = {
  first: ["初次落笔", "创建 1 篇文章", EditOutlined, "#138566"],
  writer: ["知识积累", "创建 10 篇文章", BookOutlined, "#337bbd"],
  builder: ["知识建造者", "创建 50 篇文章", CrownOutlined, "#bf7712"],
  library: ["知识宝库", "创建 100 篇文章", BankOutlined, "#ad6421"],
  maintainer: [
    "精益求精",
    "修订 20 篇不同文章",
    ThunderboltOutlined,
    "#7853ba",
  ],
  evergreen: [
    "常青知识",
    "同一篇文章的两次贡献相隔至少 90 天",
    RocketOutlined,
    "#20874c",
  ],
  partner: ["协作伙伴", "修订他人创建的 5 篇文章", TeamOutlined, "#4374b9"],
  connector: [
    "触类旁通",
    "在自己创建的文章中引用 10 篇不同文章",
    LinkOutlined,
    "#176ba3",
  ],
  hub: [
    "知识枢纽",
    "作品被 10 篇不同文章引用",
    DeploymentUnitOutlined,
    "#af537f",
  ],
  appreciated: [
    "深受认可",
    "作品累计获得 20 次「有帮助」",
    StarOutlined,
    "#ce8318",
  ],
  reader: ["热心读者", "为 20 篇不同文章提供反馈", CommentOutlined, "#7354b3"],
  organizer: [
    "善于总结",
    "将 10 条备忘转换或追加至文章",
    ReadOutlined,
    "#138391",
  ],
  regular: ["持之以恒", "累计贡献 30 天", CalendarOutlined, "#da693b"],
  dedicated: ["持续耕耘", "累计贡献 100 天", FireOutlined, "#c54d35"],
  anniversary: ["一路同行", "账号注册满 1 年", CoffeeOutlined, "#99653f"],
} as const;
export type Key = keyof typeof medals;
export type Badge = {
  badge: Key;
  created_at?: string;
  featured: number | null;
  seen?: number;
};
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
      <UserAvatar name={name} avatar={avatar} size={size} /> {name}
    </>
  );
  return features?.profiles_enabled && id && !name.endsWith("（已删除）") ? (
    <Link className="author-link" to={"/user/" + id}>
      {label}
    </Link>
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
        ?.filter((b) => !b.seen && !shown.current.has(b.badge))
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
    <div className="article-feedback">
      <strong>这篇文章对你有帮助吗？</strong>
      {(["helpful", "improve"] as const).map((key) => {
        const active = data.mine === key;
        return (
          <Button
            key={key}
            type={active ? "primary" : "default"}
            aria-pressed={active}
            disabled={!data.can_vote && !active}
            icon={key === "helpful" ? <LikeOutlined /> : <DislikeOutlined />}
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
            {key === "helpful" ? "有帮助" : "需要改进"} {data[key]}
          </Button>
        );
      })}
      {!data.can_vote && <small>作者不能评价自己的文章</small>}
    </div>
  );
}
