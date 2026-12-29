const MAX_FILE_SIZE = 100 * 1024 * 1024;

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

function safeFileName(name) {
  const normalized = name.normalize("NFKC").replace(/[\u0000-\u001f\u007f]/g, "");
  const base = normalized.replace(/[^\w.-]+/g, "-").replace(/^\.+/, "").slice(0, 120);
  return base || "dosya.zip";
}

function hasZipSignature(bytes) {
  if (bytes.length < 4) return false;
  return (
    (bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) ||
    (bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x05 && bytes[3] === 0x06) ||
    (bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x07 && bytes[3] === 0x08)
  );
}

function toBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;

  for (let index = 0; index < bytes.length; index += chunkSize) {
    const chunk = bytes.subarray(index, index + chunkSize);
    binary += String.fromCharCode(...chunk);
  }

  return btoa(binary);
}

async function uploadToGitHub(env, file, originalName) {
  const repository = env.GITHUB_REPOSITORY;
  const token = env.GITHUB_TOKEN;
  const branch = env.GITHUB_BRANCH || "main";
  const folder = env.UPLOAD_FOLDER || "uploads";

  if (!repository || !token) {
    throw new Error("GitHub yükleme ayarları eksik.");
  }

  const date = new Date();
  const stamp = date.toISOString().replace(/[:.]/g, "-");
  const random = crypto.randomUUID().split("-")[0];
  const fileName = safeFileName(originalName);
  const path = `${folder}/${stamp}-${random}-${fileName}`;
  const bytes = await file.arrayBuffer();
  const content = toBase64(bytes);
  const url = `https://api.github.com/repos/${repository}/contents/${encodeURIComponent(path).replaceAll("%2F", "/")}`;

  const response = await fetch(url, {
    method: "PUT",
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      "user-agent": "anonymous-zip-uploader",
      "x-github-api-version": "2022-11-28",
    },
    body: JSON.stringify({
      message: `Upload ${fileName}`,
      content,
      branch,
    }),
  });

  const result = await response.json();
  if (!response.ok) {
    throw new Error(result.message || "GitHub'a dosya yüklenemedi.");
  }

  return {
    path,
    downloadUrl: result.content?.download_url,
  };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/upload" && request.method === "POST") {
      try {
        const form = await request.formData();
        const file = form.get("file");

        if (!(file instanceof File)) {
          return jsonResponse({ error: "Bir ZIP dosyası seçin." }, 400);
        }
        if (file.size > MAX_FILE_SIZE) {
          return jsonResponse({ error: "Dosya 100 MB sınırını aşıyor." }, 413);
        }
        if (file.size === 0) {
          return jsonResponse({ error: "Dosya boş olamaz." }, 400);
        }
        if (!file.name.toLowerCase().endsWith(".zip")) {
          return jsonResponse({ error: "Yalnızca .zip dosyaları kabul edilir." }, 400);
        }

        const bytes = new Uint8Array(await file.arrayBuffer());
        if (!hasZipSignature(bytes)) {
          return jsonResponse({ error: "Dosya geçerli bir ZIP değil." }, 400);
        }

        const uploaded = await uploadToGitHub(env, new Blob([bytes]), file.name);
        return jsonResponse({ ok: true, ...uploaded });
      } catch (error) {
        return jsonResponse({ error: error.message || "Yükleme başarısız." }, 500);
      }
    }

    if (url.pathname === "/api/upload") {
      return jsonResponse({ error: "Method not allowed." }, 405);
    }

    return env.ASSETS.fetch(request);
  },
};
