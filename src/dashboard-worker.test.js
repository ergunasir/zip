import test from "node:test";
import assert from "node:assert/strict";
import worker from "./dashboard-worker.js";

test("dashboard worker serves the ZIP upload page", async () => {
  const response = await worker.fetch(
    new Request("https://example.com/"),
    {},
  );

  assert.equal(response.status, 200);
  assert.match(await response.text(), /ZIP dosyası yükle/);
  assert.equal(response.headers.get("content-type"), "text/html; charset=utf-8");
});

test("upload endpoint rejects methods other than POST", async () => {
  const response = await worker.fetch(
    new Request("https://example.com/api/upload"),
    {},
  );

  assert.equal(response.status, 405);
});

test("upload endpoint rejects non-ZIP file names", async () => {
  const response = await worker.fetch(
    new Request("https://example.com/api/upload", {
      method: "POST",
      headers: {
        "content-length": "4",
        "x-file-name": "not-a-zip.txt",
      },
      body: new Uint8Array([0x50, 0x4b, 0x03, 0x04]),
    }),
    {},
  );

  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /Yalnızca/);
});

test("upload endpoint requires GitHub configuration", async () => {
  const response = await worker.fetch(
    new Request("https://example.com/api/upload", {
      method: "POST",
      headers: {
        "content-length": "4",
        "x-file-name": "sample.zip",
      },
      body: new Uint8Array([0x50, 0x4b, 0x03, 0x04]),
    }),
    {},
  );

  assert.equal(response.status, 503);
  assert.match((await response.json()).error, /yapılandırılmamış/);
});

test("upload endpoint streams a valid ZIP to GitHub as base64", async () => {
  const originalFetch = globalThis.fetch;
  const zipBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00, 0xff, 0x7f]);
  let githubRequest;

  globalThis.fetch = async (url, init) => {
    const body = Buffer.from(await new Response(init.body).arrayBuffer());
    githubRequest = { url, headers: init.headers, body };
    return new Response(
      JSON.stringify({ content: { download_url: "https://example.com/file.zip" } }),
      { status: 201, headers: { "content-type": "application/json" } },
    );
  };

  try {
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(zipBytes.slice(0, 5));
        controller.enqueue(zipBytes.slice(5));
        controller.close();
      },
    });
    const response = await worker.fetch(
      new Request("https://example.com/api/upload", {
        method: "POST",
        headers: {
          "content-length": String(zipBytes.length),
          "x-file-name": "archive.zip",
        },
        body,
        duplex: "half",
      }),
      {
        GITHUB_TOKEN: "test-token",
        GITHUB_REPOSITORY: "ergunasir/zip",
        GITHUB_BRANCH: "main",
      },
    );

    assert.equal(response.status, 200);
    assert.equal((await response.json()).ok, true);
    assert.match(githubRequest.url, /\/contents\/uploads\//);
    assert.equal(
      Number(githubRequest.headers["content-length"]),
      githubRequest.body.length,
    );
    const payload = JSON.parse(githubRequest.body.toString("utf8"));
    const decoded = Uint8Array.from(atob(payload.content), (char) => char.charCodeAt(0));
    assert.deepEqual(decoded, zipBytes);
    assert.equal(payload.branch, "main");
  } finally {
    globalThis.fetch = originalFetch;
  }
});
