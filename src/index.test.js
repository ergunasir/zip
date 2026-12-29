import test from "node:test";
import assert from "node:assert";
import { readFile } from "node:fs/promises";

test("homepage contains anonymous ZIP uploader", async () => {
  const html = await readFile(new URL("../public/index.html", import.meta.url), "utf8");
  assert.match(html, /ZIP dosyası yükle/);
  assert.match(html, /accept="\.zip/);
  assert.match(html, /\/api\/upload/);
});
