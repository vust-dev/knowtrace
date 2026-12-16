import { workbenchPath } from "../navigation";
// Keep the workbench location local to the current tab and signed-in user.
export function settingsContext(userId: string) {
  const prefix = "knowtrace:" + userId + ":settings:";
  return {
    get from() {
      return workbenchPath(sessionStorage.getItem(prefix + "from") || "");
    },
    get space() {
      return sessionStorage.getItem(prefix + "space") || "";
    },
    selectSpace(id: string) {
      sessionStorage.setItem(prefix + "space", id);
    },
    remember(space: string, from: string) {
      this.selectSpace(space);
      sessionStorage.setItem(prefix + "from", from);
    },
  };
}
