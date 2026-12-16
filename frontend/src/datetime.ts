import dayjs from "dayjs";
import utc from "dayjs/plugin/utc";

dayjs.extend(utc);
export const DATE = "YYYY-MM-DD";
export const DATE_MINUTE = DATE + " HH:mm";
const DATE_TIME = DATE_MINUTE + ":ss";
export const dateOnly = (value: string | Date) => dayjs(value).format(DATE);
export const date = (value: string) => dayjs(value).format(DATE_TIME);
export const beijingTime = (value: string) =>
  dayjs(value).utcOffset(8).format(DATE_TIME);
