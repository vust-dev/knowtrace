import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";

for (const name of readdirSync("dist", { recursive: true })) {
  if (!/\.(js|css|html|json)$/.test(name)) continue;
  const path = "dist/" + name;
  const data = readFileSync(path);
  writeFileSync(
    path + ".br",
    brotliCompressSync(data, {
      params: { [constants.BROTLI_PARAM_QUALITY]: 5 },
    }),
  );
  writeFileSync(path + ".gz", gzipSync(data));
}
