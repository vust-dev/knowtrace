export async function copyReference(
  text: string,
  input?: HTMLInputElement | HTMLTextAreaElement | null,
) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Clipboard permission may be denied even on HTTPS.
    }
  }

  // LAN HTTP may only support synchronous copying during the click.
  const previous = document.activeElement;
  // A modal can trap focus, so use its own visible input when available.
  const field = input ?? document.createElement("textarea");
  if (!input) {
    field.autocomplete = "off";
    field.dataset.bwignore = "true";
    field.readOnly = true;
    field.value = text;
    field.style.cssText =
      "position:fixed;inset:0 auto auto 0;opacity:0;pointer-events:none";
    document.body.append(field);
  }

  // Some browsers return true even when no copy event reaches the selection.
  let copied = false;
  function write(event: ClipboardEvent) {
    if (!event.clipboardData) return;
    event.clipboardData.setData("text/plain", text);
    event.preventDefault();
    copied = true;
  }
  try {
    field.focus({ preventScroll: true });
    field.select();
    if (document.activeElement !== field) return false;
    document.addEventListener("copy", write, { once: true });
    return document.execCommand("copy") && copied;
  } catch {
    return false;
  } finally {
    document.removeEventListener("copy", write);
    if (!input) {
      field.remove();
      if (previous instanceof HTMLElement)
        previous.focus({ preventScroll: true });
    }
  }
}
