
/*
  Replace this with your deployed Cloudflare Worker URL.
  Example: https://kevin-extractor.YOUR-SUBDOMAIN.workers.dev
*/
const API = "YOUR_CLOUDFLARE_WORKER_URL";

const $ = id => document.getElementById(id);

let extractedAssets = [];
let originalURL = "";

function setStatus(message) {
  $("status").textContent = message;
}

function validURL(value) {
  const url = new URL(value);

  if (!["http:", "https:"].includes(url.protocol)) {
    throw new Error("Only HTTP and HTTPS URLs are allowed.");
  }

  return url.href;
}

async function apiRequest(path, url) {
  const endpoint = new URL(path, API);
  endpoint.searchParams.set("url", url);

  const response = await fetch(endpoint);

  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.error || "Server request failed.");
  }

  return response;
}

$("extractBtn").addEventListener("click", async () => {
  const button = $("extractBtn");

  try {
    if (!API.startsWith("https://")) {
      throw new Error("Configure your Cloudflare Worker URL first.");
    }

    const url = validURL($("website").value.trim());

    button.disabled = true;
    setStatus("Connecting to the extraction server...");

    const response = await apiRequest("/extract", url);
    const data = await response.json();

    $("htmlCode").value = data.html;
    extractedAssets = data.assets || [];
    originalURL = url;

    renderAssets();

    setStatus(
      "Success! HTML retrieved. Found " +
      extractedAssets.length + " linked assets."
    );

  } catch (error) {
    setStatus("Error: " + error.message);
  } finally {
    button.disabled = false;
  }
});

function renderAssets() {
  const area = $("assets");
  area.replaceChildren();

  if (!extractedAssets.length) {
    area.textContent = "No external CSS or JS assets found.";
    return;
  }

  extractedAssets.forEach((asset, index) => {
    const link = document.createElement("a");
    link.className = "asset";
    link.href = asset.url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = (index + 1) + ". " + asset.url;

    const type = document.createElement("small");
    type.textContent = asset.type.toUpperCase();
    link.appendChild(type);

    area.appendChild(link);
  });
}

$("copyBtn").addEventListener("click", async () => {
  const code = $("htmlCode").value;

  if (!code) return setStatus("No HTML to copy.");

  try {
    await navigator.clipboard.writeText(code);
    setStatus("HTML copied successfully.");
  } catch {
    $("htmlCode").select();
    setStatus("Select the code and copy it manually.");
  }
});

$("downloadBtn").addEventListener("click", () => {
  downloadFile(
    $("htmlCode").value,
    "index.html",
    "text/html"
  );
});

function downloadFile(content, name, type) {
  if (!content) {
    setStatus("No content available.");
    return;
  }

  const blob = new Blob([content], {type});
  const link = document.createElement("a");
  const objectURL = URL.createObjectURL(blob);

  link.href = objectURL;
  link.download = name;
  link.click();

  setTimeout(() => URL.revokeObjectURL(objectURL), 1000);
}

$("previewBtn").addEventListener("click", () => {
  const code = $("htmlCode").value;

  if (!code) return setStatus("No HTML to preview.");

  $("preview").srcdoc = code;
});

$("zipBtn").addEventListener("click", async () => {
  if (!window.JSZip) {
    return setStatus("ZIP library failed to load.");
  }

  const html = $("htmlCode").value;

  if (!html) return setStatus("Extract a website first.");

  const button = $("zipBtn");
  button.disabled = true;

  try {
    const zip = new JSZip();

    zip.file("index.html", html);

    for (const asset of extractedAssets) {
      try {
        const response = await apiRequest("/asset", asset.url);
        const content = await response.text();

        if (content.length > 2 * 1024 * 1024) continue;

        const name = asset.type + "/" +
          (asset.name || "asset-" + Math.random());

        zip.file(name, content);
      } catch (error) {
        console.warn("Asset skipped:", asset.url, error);
      }
    }

    zip.file("README.txt",
      "Extracted by KEVIN TAAKE 🇰🇮\n" +
      "Only publicly accessible source files are included.\n"
    );

    const blob = await zip.generateAsync({type:"blob"});

    const link = document.createElement("a");
    const objectURL = URL.createObjectURL(blob);

    link.href = objectURL;
    link.download = "kevin-website-project.zip";
    link.click();

    setTimeout(() => URL.revokeObjectURL(objectURL), 1000);

    setStatus("ZIP project downloaded.");

  } catch (error) {
    setStatus("ZIP error: " + error.message);
  } finally {
    button.disabled = false;
  }
});
