// First match wins. Offsets are inclusive, relative to the named calendar day.
// Each id has a matching, independently loaded themes/<id>.tsx.
export const launchYear = 2026;
export const firstCalendarYear = 2000;
export type Rule = {
  id: string;
  name: string;
  greeting: string;
  from?: number;
  to?: number;
  since?: number;
} & (
  | { calendar: "solar" | "lunar"; month: number; day: number }
  | { calendar: "term" }
);

export const rules: Rule[] = [
  {
    id: "spring",
    name: "春节",
    greeting: "新春快乐，愿新岁有所得，所知皆可传。",
    calendar: "lunar",
    month: 1,
    day: 1,
    from: -1,
    to: 5,
  },
  {
    id: "new-year",
    name: "元旦",
    greeting: "新年快乐，翻开新一页，写下第一个好想法。",
    calendar: "solar",
    month: 1,
    day: 1,
  },
  {
    id: "lantern",
    name: "元宵节",
    greeting: "灯火映团圆，愿你碗里有甜，心里有光。",
    calendar: "lunar",
    month: 1,
    day: 15,
  },
  {
    id: "dragon-boat",
    name: "端午节",
    greeting: "粽叶飘香，愿你端午安康。",
    calendar: "lunar",
    month: 5,
    day: 5,
  },
  {
    id: "qixi",
    name: "七夕节",
    greeting: "星河浩瀚，愿你与牵挂的人相见。",
    calendar: "lunar",
    month: 7,
    day: 7,
  },
  {
    id: "moon",
    name: "中秋节",
    greeting: "月满中秋，愿你与家人共享这一刻。",
    calendar: "lunar",
    month: 8,
    day: 15,
  },
  {
    id: "chongyang",
    name: "重阳节",
    greeting: "秋高宜登远，也别忘了给家里打个电话。",
    calendar: "lunar",
    month: 9,
    day: 9,
  },
  {
    id: "valentine",
    name: "情人节",
    greeting: "把藏在心里的那句话，写给想念的人。",
    calendar: "solar",
    month: 2,
    day: 14,
  },
  {
    id: "women",
    name: "妇女节",
    greeting: "愿每一位女性自由书写自己的人生。",
    calendar: "solar",
    month: 3,
    day: 8,
  },
  {
    id: "arbor",
    name: "植树节",
    greeting: "种下一棵树，也记下今天的新发现。",
    calendar: "solar",
    month: 3,
    day: 12,
  },
  {
    id: "backup",
    name: "世界备份日",
    greeting: "今天，给珍贵的知识留一份备份吧。",
    calendar: "solar",
    month: 3,
    day: 31,
  },
  {
    id: "reading",
    name: "世界读书日",
    greeting: "翻开一本好书，和远方的作者聊聊天。",
    calendar: "solar",
    month: 4,
    day: 23,
  },
  {
    id: "labor",
    name: "劳动节",
    greeting: "辛苦了，今天也给自己留点休息的时间。",
    calendar: "solar",
    month: 5,
    day: 1,
  },
  {
    id: "children",
    name: "儿童节",
    greeting: "愿你总有问不完的为什么。",
    calendar: "solar",
    month: 6,
    day: 1,
  },
  {
    id: "teachers",
    name: "教师节",
    greeting: "谢谢那些教我们提问、陪我们找答案的人。",
    calendar: "solar",
    month: 9,
    day: 10,
  },
  {
    id: "national",
    name: "国庆节",
    greeting: "山河锦绣，祝祖国繁荣昌盛。",
    calendar: "solar",
    month: 10,
    day: 1,
    to: 2,
  },
  {
    id: "programmer",
    name: "程序员节",
    greeting: "1024 快乐！愿你的每一次构建都顺利通过。",
    calendar: "solar",
    month: 10,
    day: 24,
  },
  {
    id: "anniversary",
    name: "KnowTrace 周年纪念日",
    greeting: "感谢一路陪伴，愿每一次记录都经得起时间。",
    calendar: "solar",
    month: 12,
    day: 16,
    since: launchYear,
  },
  {
    id: "christmas",
    name: "圣诞节",
    greeting: "圣诞快乐，愿每一份知识都成为礼物。",
    calendar: "solar",
    month: 12,
    day: 25,
    from: -1,
  },
  {
    id: "summer",
    name: "小暑",
    greeting: "一扇清风，一片凉瓜，慢慢读过长夏。",
    calendar: "term",
  },
  {
    id: "autumn",
    name: "立秋",
    greeting: "一叶知秋，愿春天种下的想法渐有收获。",
    calendar: "term",
  },
  {
    id: "winter",
    name: "立冬",
    greeting: "添一件衣，沏一杯茶，安然入冬。",
    calendar: "term",
  },
  {
    id: "solstice",
    name: "冬至",
    greeting: "长夜过后，白昼一天天变长。冬至安好。",
    calendar: "term",
  },
];
