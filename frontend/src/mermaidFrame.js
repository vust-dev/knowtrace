/* Runs only in the sandboxed frame. */
let id = 0;
if (window.mermaid)
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: "strict",
    suppressErrorRendering: true,
    htmlLabels: false,
    theme: "base",
    themeVariables: {
      primaryColor: "#e0f4ed",
      primaryTextColor: "#183b33",
      primaryBorderColor: "#30947e",
      lineColor: "#39685e",
      secondaryColor: "#fdf1ce",
      tertiaryColor: "#f1f7f5",
      clusterBkg: "#f5faf8",
      clusterBorder: "#90bbae",
    },
    look: "classic",
    fontFamily: "DiagramSans, system-ui, Microsoft YaHei, sans-serif",
  });
window.onmessage = async ({ source, data, ports }) => {
  if (source !== parent || !ports[0]) return;
  const reply = ports[0];
  if (!window.mermaid)
    return reply.postMessage({ error: "图表组件加载失败，请刷新页面" });
  try {
    const style = document.createElement("style");
    style.textContent = data.fonts;
    document.head.append(style);
    let svg;
    try {
      if (data.fonts)
        await document.fonts.load("16px DiagramSans", data.source);
      ({ svg } = await mermaid.render("chart" + ++id, data.source));
    } finally {
      style.remove();
    }
    const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
    const root = doc.documentElement;
    const box = root.viewBox.baseVal;
    if (box.width && box.height) {
      root.setAttribute("width", box.width);
      root.setAttribute("height", box.height);
    }
    if (data.fonts) {
      const fonts = doc.createElementNS(root.namespaceURI, "style");
      fonts.textContent = data.fonts;
      root.prepend(fonts);
    }
    root.style.backgroundColor = "white";
    reply.postMessage({ svg: new XMLSerializer().serializeToString(root) });
  } catch (e) {
    const line = /line (\d+)/i.exec(e.message)?.[1];
    reply.postMessage({
      error:
        "无法绘制图表，请检查 Mermaid 语法" +
        (line ? "（第 " + line + " 行附近）" : ""),
    });
  }
};
