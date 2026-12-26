import { build } from "esbuild";
import { readFile, writeFile, mkdir, copyFile } from "node:fs/promises";
await mkdir("static", { recursive: true });
const options = {
  entryPoints: ["ui/app.mjs"],
  bundle: true,
  format: "iife",
  platform: "browser",
  target: "es2022",
  legalComments: "inline",
  define: { "process.env.NODE_ENV": '"production"' },
};
await build({
  ...options,
  alias: { "jira-host": "./ui/forge.mjs" },
  outfile: "static/dashboard.js",
  minify: true,
});
for (const f of [
  "mark.svg",
  "style.css",
  "inter.woff2",
  "Inter-LICENSE.txt",
  "Lucide-LICENSE.txt",
])
  await copyFile("ui/" + f, "static/" + f);
const html = await readFile("ui/index.html", "utf8");
await writeFile("static/index.html", html);
const demo = await build({
  ...options,
  write: false,
  alias: { "jira-host": "./examples/preview.mjs" },
});
const css = (await readFile("ui/style.css", "utf8")).replace(
  "url(inter.woff2)",
  "url(data:font/woff2;base64," +
    (await readFile("ui/inter.woff2")).toString("base64") +
    ")",
);
const mark =
  "data:image/svg+xml;base64," +
  (await readFile("ui/mark.svg")).toString("base64");
const inline = demo.outputFiles[0].text.replaceAll("</script", "<\\/script");
await writeFile(
  "preview.html",
  html
    .replace(
      '<link rel="stylesheet" href="style.css">',
      () => "<style>" + css + "</style>",
    )
    .replaceAll("mark.svg", mark)
    .replace(
      '<script src="dashboard.js"></script>',
      () => "<script>" + inline + "</script>",
    ),
);
console.log("Built static/ for Forge and a separate offline preview.");
