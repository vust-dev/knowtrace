import type { Save } from "./api";

export function localDrafts(userId: string, root: string) {
  const prefix = "knowtrace:" + userId + ":" + root;
  const drafts: { key: string; draft: Save }[] = [];
  for (const key of Object.keys(sessionStorage)) {
    if (!key.startsWith(prefix) || key.endsWith(":uploads")) continue;
    let draft;
    try {
      draft = JSON.parse(sessionStorage.getItem(key) || "null");
    } catch {
      continue;
    }
    if (typeof draft?.content === "string") drafts.push({ key, draft });
  }
  return drafts;
}

// Only remove Markdown links targeting the deleted upload, including repeated uses.
export function stripUpload(content: string, id: string) {
  return content.replace(
    /!?\[[^\]\n]*\]\(\/api\/v1\/attachments\/([\da-f-]+)\/content\)/gi,
    (link, target) => (target === id ? "" : link),
  );
}

export function removeDraftUpload(userId: string, root: string, id: string) {
  for (const { key, draft } of localDrafts(userId, root)) {
    const content = stripUpload(draft.content, id);
    if (content !== draft.content)
      sessionStorage.setItem(key, JSON.stringify({ ...draft, content }));
  }
}

export function onUploadRemoved(
  userId: string | undefined,
  receive: (root: string, id: string) => void,
) {
  if (!userId || typeof BroadcastChannel === "undefined") return;
  const channel = new BroadcastChannel("knowtrace:uploads:" + userId);
  channel.onmessage = ({ data }) => receive(data.root, data.id);
  return () => channel.close();
}
