import "./build.mjs";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
const html = await readFile("preview.html");
const server = createServer((req, res) => {
  if (req.url !== "/") {
    res.writeHead(404);
    res.end();
    return;
  }
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  res.end(html);
});
server.listen(0, "127.0.0.1", () =>
  console.log(
    "Offline sample at http://127.0.0.1:" + server.address().port + "/",
  ),
);
