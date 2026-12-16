// SVG images cannot read the page's fonts. Embed only the Noto subsets
// used by this diagram, both for layout and final display.
const embedded = new Map<string, Promise<string>>();

async function fontData(url: string) {
  if (url.startsWith("data:")) return url;
  const response = await fetch(url);
  if (!response.ok) throw new Error("字体加载失败");
  const blob = await response.blob();
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

type Subset = { url: string; range: string };
let subsets: Map<number, Subset> | undefined;

// Read Fontsource's unicode ranges without triggering a browser font download.
// The sandbox needs the bytes, so fetch is the only loader for diagram fonts.
function indexSubsets() {
  const index = new Map<number, Subset>();
  for (const sheet of document.styleSheets) {
    if (sheet.href && new URL(sheet.href).origin !== location.origin) continue;
    for (const rule of sheet.cssRules) {
      if (
        !(rule instanceof CSSFontFaceRule) ||
        !rule.style.fontFamily.includes("Noto Sans SC Variable")
      )
        continue;
      const file = /url\(["']?([^"')]+)/.exec(
        rule.style.getPropertyValue("src"),
      )?.[1];
      if (!file) continue;
      const range = rule.style.getPropertyValue("unicode-range");
      const face = {
        url: new URL(file, sheet.href || document.baseURI).href,
        range,
      };
      for (const [, start, end = start] of range.matchAll(
        /U\+([\da-f]+)(?:-([\da-f]+))?/gi,
      )) {
        const last = parseInt(end, 16);
        for (let cp = parseInt(start, 16); cp <= last; cp++)
          index.set(cp, face);
      }
    }
  }
  return index;
}

async function embed({ url, range }: Subset) {
  if (!embedded.has(url)) {
    embedded.set(
      url,
      fontData(url).catch((error) => {
        embedded.delete(url);
        throw error;
      }),
    );
  }
  const data = await embedded.get(url);
  return `@font-face{font-family:DiagramSans;src:url("${data}");font-weight:100 900;unicode-range:${range}}`;
}

export async function diagramFonts(source: string) {
  if (!/[^\p{ASCII}]/u.test(source)) return "";
  subsets ??= indexSubsets();
  const needed = new Set<Subset>();
  for (const char of source) {
    const cp = char.codePointAt(0)!;
    if (cp < 128) continue;
    const subset = subsets.get(cp);
    if (subset) needed.add(subset);
  }
  return (await Promise.all([...needed].map(embed))).join("\n");
}
