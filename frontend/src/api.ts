import { QueryClient, useQuery } from "@tanstack/react-query";
import { message } from "antd";
import type { components } from "./api.generated";
export type Save = components["schemas"]["Save"];
export type User = {
  avatar_frame?: components["schemas"]["Account"]["avatar_frame"];
  appearance?: components["schemas"]["Appearance"];
  avatar?: string | null;
  id: string;
  username: string;
  is_admin: boolean;
  is_active: boolean;
};
export type Item = {
  description?: string;
  sharing_enabled?: boolean;
  is_default?: boolean;
  id: string;
  name: string;
  role: string;
  parent_id: string | null;
  sort_order: number;
  username: string;
};
export type Doc = Save & {
  image_sizes?: Record<string, [number, number]>;
  project_id: string;
  sort_order?: number;
  status: NonNullable<Save["status"]>;
  last_action?: string | null;
  last_actor?: string | null;
  last_actor_id?: string | null;
  last_actor_avatar?: string | null;
  created_by?: string;
  avatar?: string | null;
  creator_id?: string;
  deleted_at?: string | null;
  id: string;
  current_revision_id: string;
  revision_number: number;
  updated_at: string;
  author: string;
  draft?: Save | null;
  draft_meta?: components["schemas"]["DraftMeta"] | null;
  sharing_impact?: components["schemas"]["KnowledgeSource"][];
  reference_impact?: {
    fixed_numbers?: Record<string, number>;
    id: string;
    project: string;
    title: string;
    revision_number: number;
    latest: boolean;
    fixed_revisions: string[];
  }[];
  backlinks: { id: string; title: string }[];
};
export type Revision = Save & {
  image_sizes?: Record<string, [number, number]>;
  created_by: string;
  avatar?: string | null;
  id: string;
  revision_number: number;
  created_at: string;
  author: string;
};
export type Memo = {
  id: string;
  title: string;
  content: string;
  document_id: string;
  status: string;
  updated_at: string;
};
export type FileInfo = {
  id: string;
  original_filename: string;
  created_by: string;
  created_at: string;
  size: number;
  url: string;
  content_type: string;
};
export const query = new QueryClient({
  defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
});
export const api = "/api/v1/";
export class ApiError extends Error {
  constructor(
    public status: number,
    msg: string,
    public certificate?: {
      origin: string;
      subject: string;
      issuer: string;
      from: number;
      until: number;
      fingerprint: string;
      pin: string;
    },
    public code?: string,
  ) {
    super(msg);
  }
}
/** 名称冲突需要保留当前输入，与版本、排序等其他 409 分开处理。 */
export function isNameConflict(error: unknown): error is ApiError {
  return (
    error instanceof ApiError &&
    error.status === 409 &&
    error.code === "NAME_CONFLICT"
  );
}
/** 资源删除或授权失效后，不能再用请求前的缓存展示内容。 */
export function isUnavailable(error: unknown) {
  return (
    error instanceof ApiError && (error.status === 403 || error.status === 404)
  );
}

let endingSession = false;
async function send(
  path: string,
  method = "GET",
  body?: unknown,
  signal?: AbortSignal,
) {
  const file = body instanceof FormData;
  const previous =
    path === "auth/status" && sessionStorage.getItem("knowtrace:account");
  const r = await fetch(api + path, {
    method,
    signal,
    headers: {
      "X-KnowTrace": "1",
      ...(previous ? { "X-KnowTrace-Previous-Account": previous } : {}),
      ...(!file && body ? { "Content-Type": "application/json" } : {}),
    },
    body: file ? body : JSON.stringify(body),
  });
  if (!r.ok) {
    const data = await r.json();
    if (r.status === 401 && !endingSession && !path.startsWith("auth/"))
      location.reload();
    throw new ApiError(
      r.status,
      data.message || "请求失败",
      data.certificate,
      data.code,
    );
  }
  return r;
}
export async function request<T>(...args: Parameters<typeof send>): Promise<T> {
  return (await send(...args)).json();
}

/** 只保存服务端交付的文件，错误响应沿用登录失效与 API 错误处理。 */
export async function downloadArticle(doc: Doc, workspace: string) {
  const body: components["schemas"]["DocumentExport"] = {
    workspace_id: workspace,
    project_id: doc.project_id,
    revision_id: doc.current_revision_id,
  };
  const response = await send("documents/" + doc.id + "/export", "POST", body);
  const name = response.headers
    .get("content-disposition")
    ?.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  const type = response.headers.get("content-type")?.split(";")[0];
  if (!name || (type !== "application/zip" && type !== "text/markdown"))
    throw new Error("下载响应无效，请刷新后重试");
  const link = document.createElement("a");
  link.download = decodeURIComponent(name);
  link.href = URL.createObjectURL(await response.blob());
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}
export async function readPage<T>(path: string) {
  const response = await send(path);
  return {
    rows: (await response.json()) as T[],
    total: Number(response.headers.get("X-Total-Count")),
  };
}
export function read<T>(path: string) {
  return request<T>(path);
}
export function useDataQuery<T>(path: string) {
  return useQuery({
    queryKey: [path],
    enabled: !!path,
    queryFn: () => read<T>(path),
  });
}
/** 共享内容切回标签时立即复核，网络失败时不继续展示本地旧副本。 */
export function useSharedQuery<T>(path: string) {
  const result = useQuery({
    queryKey: [path],
    enabled: !!path,
    queryFn: () => read<T>(path),
    refetchOnWindowFocus: "always",
    refetchInterval: 30000,
    gcTime: 0,
  });
  return {
    isError: result.isError,
    data:
      result.isError || !result.isFetchedAfterMount ? undefined : result.data,
  };
}
export function useData<T>(path: string) {
  return useDataQuery<T>(path).data;
}
export function usePasswordPolicy() {
  const info = useData<{
    min_password_length: number;
    reject_weak_passwords: boolean;
  }>("system/info");
  const min = info?.min_password_length;
  return {
    extra: min
      ? `至少 ${min} 个字符${info.reject_weak_passwords ? "，避免常见密码、重复字符或使用用户名" : ""}`
      : undefined,
    rules: [
      { required: true, message: "请输入密码" },
      {
        validator: async (_: unknown, value?: string) => {
          if (min && value && Array.from(value).length < min)
            throw new Error(`密码至少需要 ${min} 个字符`);
        },
      },
    ],
  };
}
export function useAttachmentRules() {
  const info = useData<{
    attachment_extensions: string[];
    max_upload_size_mb: number;
  }>("system/info");
  const formats = info?.attachment_extensions;
  if (!formats) return;
  return {
    accept: formats.join(","),
    hint:
      "可一次选择多个文件。支持 " +
      formats.map((ext) => ext.slice(1).toUpperCase()).join("、") +
      "，单个文件不超过 " +
      info.max_upload_size_mb +
      " MB。非图片附件仅供下载。",
  };
}
export function report(error: unknown) {
  message.error(error instanceof Error ? error.message : "操作失败");
}
// A normal mutation refetches protected queries. After logout their 401s
// could reload the old article before the URL has been cleared.
export async function endSession(passwords?: {
  old_password: string;
  password: string;
}) {
  if (endingSession) return;
  endingSession = true;
  try {
    if (passwords) {
      await request("auth/me", "PATCH", passwords);
    } else {
      await request("auth/logout", "POST");
      for (const key of Object.keys(sessionStorage)) {
        if (key.startsWith("knowtrace:")) sessionStorage.removeItem(key);
      }
    }
    window.history.replaceState(null, "", location.pathname);
    location.reload();
  } catch (error) {
    endingSession = false;
    report(error);
  }
}

export async function act<T = unknown>(
  path: string,
  method: string,
  body?: unknown,
  done?: (data: T) => void,
  onError: (error: unknown) => void = report,
) {
  try {
    const data = await request<T>(path, method, body);
    await query.invalidateQueries();
    done?.(data);
  } catch (error) {
    onError(error);
  }
}
export { date } from "./datetime";
/** 同名项在选择时附带标识，写操作仍使用原始名称和资源 ID。 */
export function resourceLabels<T extends { id: string; name: string }>(
  items: T[],
  key: (item: T) => string = (item) => item.name,
) {
  const seen = new Map<string, string>();
  const duplicates = new Set<string>();
  for (const item of items) {
    const name = key(item);
    if (seen.has(name) && seen.get(name) !== item.id) duplicates.add(name);
    seen.set(name, item.id);
  }
  return (item: T) =>
    duplicates.has(key(item)) ? item.name + " · " + item.id : item.name;
}
export const statuses = {
  draft: "草稿",
  active: "有效",
  deprecated: "已废弃",
  archived: "已归档",
};
/** 引用和共享选择器可能同时列出不同范围内的同名资源。 */
export function options(items: Item[]) {
  const label = resourceLabels(items);
  return items.map((i) => ({ label: label(i), value: i.id }));
}

// The API represents the project root with null. Select needs a string value.
export const folderOptions = (folders: Item[]) => [
  { label: "根目录", value: "" },
  ...options(folders),
];
