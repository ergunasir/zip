const MAX_FILE_SIZE = 100_000_000;
const encoder = new TextEncoder();

const PAGE = `<!doctype html>
<html lang="tr">
  <head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>ZIP dosyası yükle</title>
    <style>
      body { font: 16px system-ui, sans-serif; max-width: 620px; margin: 3rem auto; padding: 0 1rem; }
      main { border: 1px solid #bbb; border-radius: 12px; padding: 2rem; }
      button { margin-top: 1rem; padding: .7rem 1rem; font: inherit; }
      #status { min-height: 1.5rem; overflow-wrap: anywhere; }
    </style>
  </head>
  <body>
    <main>
      <h1>ZIP dosyası yükle</h1>
      <p>Dosya GitHub deposundaki <code>uploads</code> klasörüne kaydedilir. En fazla 100 MB.</p>
      <form id="form">
        <input id="file" type="file" accept=".zip,application/zip" required>
        <br><button id="submit" type="submit">Yükle</button>
      </form>
      <p id="status" role="status"></p>
    </main>
    <script>
      const form = document.querySelector("#form");
      const input = document.querySelector("#file");
      const button = document.querySelector("#submit");
      const status = document.querySelector("#status");

      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        const file = input.files[0];
        if (!file) return;
        button.disabled = true;
        status.textContent = "Yükleniyor...";
        try {
          const response = await fetch("/api/upload", {
            method: "POST",
            headers: {
              "content-type": "application/zip",
              "x-file-name": encodeURIComponent(file.name)
            },
            body: file
          });
          const result = await response.json();
          if (!response.ok) throw new Error(result.error || "Yükleme başarısız.");
          status.textContent = "Yüklendi: " + result.path;
        } catch (error) {
          status.textContent = "Hata: " + error.message;
        } finally {
          button.disabled = false;
        }
      });
    </script>
  </body>
</html>`;

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

function sanitizeName(name) {
  const cleaned = name
    .normalize("NFKC")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replaceAll("\\", "/")
    .split("/")
    .pop()
    .replace(/[^\w.-]+/g, "-")
    .replace(/^\.+/, "")
    .slice(0, 120);
  return cleaned || "dosya.zip";
}

function streamWithPrefix(prefix, reader) {
  let first = prefix;
  return new ReadableStream({
    async pull(controller) {
      if (first) {
        controller.enqueue(first);
        first = null;
        return;
      }
      const result = await reader.read();
      if (result.done) controller.close();
      else controller.enqueue(result.value);
    },
    cancel(reason) {
      return reader.cancel(reason);
    },
  });
}

function base64JsonStream(prefix, source, suffix) {
  const reader = source.getReader();
  let carry = new Uint8Array(0);
  let stage = 0;

  return new ReadableStream({
    async pull(controller) {
      if (stage === 0) {
        stage = 1;
        controller.enqueue(encoder.encode(prefix));
        return;
      }

      while (true) {
        const { value, done } = await reader.read();
        if (done) {
          if (carry.length) {
            controller.enqueue(encoder.encode(btoa(String.fromCharCode(...carry))));
          }
          stage = 2;
          controller.enqueue(encoder.encode(suffix));
          controller.close();
          return;
        }

        const merged = new Uint8Array(carry.length + value.length);
        merged.set(carry);
        merged.set(value, carry.length);
        const usableLength = merged.length - (merged.length % 3);
        carry = merged.slice(usableLength);

        if (usableLength) {
          const chunk = merged.subarray(0, usableLength);
          let binary = "";
          for (let offset = 0; offset < chunk.length; offset += 0x8000) {
            binary += String.fromCharCode(...chunk.subarray(offset, offset + 0x8000));
          }
          controller.enqueue(encoder.encode(btoa(binary)));
          return;
        }
      }
    },
    cancel(reason) {
      return reader.cancel(reason);
    },
  });
}

async function upload(request, env) {
  const length = Number(request.headers.get("content-length"));
  if (!Number.isSafeInteger(length) || length < 4) {
    return json({ error: "Dosya boyutu okunamadı veya dosya boş." }, 400);
  }
  if (length > MAX_FILE_SIZE) {
    return json({ error: "Dosya 100 MB sınırını aşıyor." }, 413);
  }

  let originalName;
  try {
    originalName = decodeURIComponent(request.headers.get("x-file-name") || "");
  } catch {
    return json({ error: "Dosya adı geçersiz." }, 400);
  }
  if (!originalName.toLowerCase().endsWith(".zip")) {
    return json({ error: "Yalnızca .zip dosyaları kabul edilir." }, 400);
  }

  const token = env.GITHUB_TOKEN;
  const repository = env.GITHUB_REPOSITORY;
  const branch = env.GITHUB_BRANCH || "main";
  if (!token || !repository) {
    return json({ error: "Yükleme servisi henüz yapılandırılmamış." }, 503);
  }
  if (!request.body) {
    return json({ error: "Dosya içeriği alınamadı." }, 400);
  }

  const reader = request.body.getReader();
  const firstChunks = [];
  let firstLength = 0;
  while (firstLength < 4) {
    const part = await reader.read();
    if (part.done) return json({ error: "ZIP dosyası geçersiz." }, 400);
    firstChunks.push(part.value);
    firstLength += part.value.length;
  }

  const firstBytes = new Uint8Array(firstLength);
  let offset = 0;
  for (const chunk of firstChunks) {
    firstBytes.set(chunk, offset);
    offset += chunk.length;
  }
  const validSignature =
    (firstBytes[0] === 0x50 && firstBytes[1] === 0x4b &&
      firstBytes[2] === 0x03 && firstBytes[3] === 0x04) ||
    (firstBytes[0] === 0x50 && firstBytes[1] === 0x4b &&
      firstBytes[2] === 0x05 && firstBytes[3] === 0x06) ||
    (firstBytes[0] === 0x50 && firstBytes[1] === 0x4b &&
      firstBytes[2] === 0x07 && firstBytes[3] === 0x08);
  if (!validSignature) return json({ error: "Dosya geçerli bir ZIP değil." }, 400);

  const originalStream = streamWithPrefix(firstBytes, reader);
  const fileName = sanitizeName(originalName);
  const path = `uploads/${new Date().toISOString().replace(/[:.]/g, "-")}-${crypto.randomUUID().slice(0, 8)}-${fileName}`;
  const message = `Upload ${fileName}`;
  const prefix = `{"message":${JSON.stringify(message)},"content":"`;
  const suffix = `","branch":${JSON.stringify(branch)}}`;
  const encodedLength = 4 * Math.ceil(length / 3);
  const bodyLength =
    encoder.encode(prefix).length + encodedLength + encoder.encode(suffix).length;
  const apiUrl =
    `https://api.github.com/repos/${repository}/contents/` +
    encodeURIComponent(path).replaceAll("%2F", "/");

  const response = await fetch(apiUrl, {
    method: "PUT",
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      "content-length": String(bodyLength),
      "user-agent": "anonymous-zip-uploader",
      "x-github-api-version": "2022-11-28",
    },
    body: base64JsonStream(prefix, originalStream, suffix),
  });
  const result = await response.json();
  if (!response.ok) {
    return json({ error: result.message || "GitHub dosyayı kabul etmedi." }, 502);
  }

  return json({ ok: true, path, downloadUrl: result.content?.download_url });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api/upload") {
      if (request.method !== "POST") {
        return json({ error: "Method not allowed." }, 405);
      }
      try {
        return await upload(request, env);
      } catch (error) {
        return json({ error: error.message || "Yükleme başarısız." }, 500);
      }
    }

    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method not allowed.", { status: 405 });
    }
    return new Response(request.method === "HEAD" ? null : PAGE, {
      headers: {
        "content-type": "text/html; charset=utf-8",
        "x-content-type-options": "nosniff",
        "referrer-policy": "no-referrer",
        "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; form-action 'self'; base-uri 'none'",
      },
    });
  },
};
