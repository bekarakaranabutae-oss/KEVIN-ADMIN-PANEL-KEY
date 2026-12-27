
const MAX_HTML = 2 * 1024 * 1024;
const MAX_ASSET = 2 * 1024 * 1024;

function cors() {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Cache-Control": "no-store"
  };
}

function reply(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...cors(),
      "Content-Type": "application/json"
    }
  });
}

function validHost(host) {
  const h = host.toLowerCase().replace(/^\[|\]$/g, "");

  if (
    h === "localhost" ||
    h.endsWith(".localhost") ||
    h.endsWith(".local") ||
    h.endsWith(".internal") ||
    h === "metadata.google.internal"
  ) return false;

  if (h.includes(":")) {
    // Reject IPv6 literals to avoid local/private destinations.
    return false;
  }

  if (/^\d+\.\d+\.\d+\.\d+$/.test(h)) {
    const p = h.split(".").map(Number);

    if (p.some(x => x < 0 || x > 255)) return false;

    const [a,b] = p;

    if (
      a === 0 || a === 10 || a === 127 ||
      a >= 224 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 198 && (b === 18 || b === 19))
    ) return false;
  }

  return true;
}

function validate(value) {
  const u = new URL(value);

  if (!["http:", "https:"].includes(u.protocol)) {
    throw new Error("Only HTTP and HTTPS are supported.");
  }

  if (u.username || u.password) {
    throw new Error("URLs containing credentials are not allowed.");
  }

  if (!validHost(u.hostname)) {
    throw new Error("This destination is not allowed.");
  }

  return u;
}

async function safeFetch(input, maxBytes) {
  let url = validate(input);

  for (let i = 0; i < 5; i++) {
    const response = await fetch(url.href, {
      redirect: "manual",
      signal: AbortSignal.timeout(15000),
      headers: {
        "Accept": "text/html, text/css, application/javascript, text/plain"
      }
    });

    if ([301,302,303,307,308].includes(response.status)) {
      const location = response.headers.get("Location");

      if (!location) throw new Error("Invalid redirect.");

      url = validate(new URL(location, url).href);
      continue;
    }

    if (!response.ok) {
      throw new Error("Website returned HTTP " + response.status);
    }

    const length = Number(response.headers.get("Content-Length") || 0);

    if (length > maxBytes) {
      throw new Error("File exceeds the allowed size.");
    }

    const reader = response.body.getReader();
    const chunks = [];
    let total = 0;

    while (true) {
      const {done, value} = await reader.read();
      if (done) break;

      total += value.length;

      if (total > maxBytes) {
        await reader.cancel();
        throw new Error("Response exceeds size limit.");
      }

      chunks.push(value);
    }

    const bytes = new Uint8Array(total);
    let offset = 0;

    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }

    return {
      url: url.href,
      text: new TextDecoder().decode(bytes),
      contentType: response.headers.get("Content-Type") || ""
    };
  }

  throw new Error("Too many redirects.");
}

function getAssets(html, base) {
  const assets = [];
  const seen = new Set();

  const patterns = [
    {
      type: "css",
      regex: /<link\b[^>]*>/gi
    },
    {
      type: "js",
      regex: /<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*>/gi
    }
  ];

  for (const p of patterns) {
    let match;

    while ((match = p.regex.exec(html)) !== null) {
      let raw = "";

      if (p.type === "js") {
        raw = match[1];
      } else {
        const tag = match[0];

        if (!/\brel\s*=\s*["'][^"']*stylesheet[^"']*["']/i.test(tag)) {
          continue;
        }

        const href = tag.match(/\bhref\s*=\s*["']([^"']+)["']/i);
        if (!href) continue;

        raw = href[1];
      }

      try {
        const url = new URL(raw, base).href;

        if (
          !["http:", "https:"].includes(new URL(url).protocol) ||
          seen.has(url)
        ) continue;

        seen.add(url);

        assets.push({
          type: p.type,
          url,
          name: decodeURIComponent(
            new URL(url).pathname.split("/").pop() || "asset"
          )
        });

        if (assets.length >= 40) return assets;
      } catch {}
    }
  }

  return assets;
}

export default {
  async fetch(request) {
    if (request.method === "OPTIONS") {
      return new Response(null, {headers: cors()});
    }

    if (request.method !== "GET") {
      return reply({error: "Method not allowed."}, 405);
    }

    try {
      const incoming = new URL(request.url);
      const target = incoming.searchParams.get("url");

      if (!target) {
        return reply({error: "Missing URL parameter."}, 400);
      }

      if (incoming.pathname === "/extract") {
        const result = await safeFetch(target, MAX_HTML);

        if (!/html/i.test(result.contentType) &&
            !/<(?:!doctype\s+html|html)\b/i.test(result.text)) {
          return reply({error: "No HTML document found."}, 422);
        }

        return reply({
          html: result.text,
          finalURL: result.url,
          assets: getAssets(result.text, result.url)
        });
      }

      if (incoming.pathname === "/asset") {
        const result = await safeFetch(target, MAX_ASSET);

        return new Response(result.text, {
          headers: {
            ...cors(),
            "Content-Type": "text/plain; charset=utf-8"
          }
        });
      }

      return reply({error: "Endpoint not found."}, 404);

    } catch (error) {
      return reply({error: error.message || "Extraction failed."}, 400);
    }
  }
};
