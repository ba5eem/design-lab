// Takes a square screenshot of every design in designs.json and saves it to
// thumbs/<slug>.webp, then records each image in designs.json as "thumb".
// Run after build-manifest.mjs. Needs Playwright:  npm i --no-save playwright
//
//   node scripts/screenshots.mjs            all designs
//   node scripts/screenshots.mjs silt soundings   just these
import { createServer } from "node:http";
import { readFileSync, writeFileSync, mkdirSync, existsSync, statSync } from "node:fs";
import { join, extname, normalize } from "node:path";
import { createHash } from "node:crypto";
import { chromium } from "playwright";

const root = new URL("..", import.meta.url).pathname;
const VIEW = 1280;      // the page is rendered in a 1280×1280 window…
const OUT = 640;        // …and saved at 640×640, plenty for a tile on a retina screen
const SETTLE_MS = 2500; // let intros and animations get going before the shot
const PARALLEL = 4;

const TYPES = {
  ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css",
  ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif", ".woff2": "font/woff2",
  ".woff": "font/woff", ".glb": "model/gltf-binary", ".gltf": "model/gltf+json", ".mp3": "audio/mpeg",
  ".wav": "audio/wav", ".ogg": "audio/ogg", ".mp4": "video/mp4", ".webm": "video/webm",
};

// A tiny static server for the repo, so designs load exactly as they do on the site.
const server = createServer((req, res) => {
  let path = decodeURIComponent(new URL(req.url, "http://x").pathname);
  let file = normalize(join(root, path));
  if (!file.startsWith(root)) { res.writeHead(403).end(); return; }
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
  if (!existsSync(file)) { res.writeHead(404).end(); return; }
  res.writeHead(200, { "Content-Type": TYPES[extname(file).toLowerCase()] ?? "application/octet-stream" });
  res.end(readFileSync(file));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}/`;

const manifestPath = join(root, "designs.json");
const designs = JSON.parse(readFileSync(manifestPath, "utf8"));
const only = process.argv.slice(2);
const todo = only.length ? designs.filter((d) => only.includes(d.slug)) : designs;
mkdirSync(join(root, "thumbs"), { recursive: true });

const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--autoplay-policy=user-gesture-required"] });
const context = await browser.newContext({ viewport: { width: VIEW, height: VIEW }, reducedMotion: "no-preference" });

// One page that shrinks screenshots to OUT×OUT and encodes them as WebP.
const encoder = await context.newPage();
await encoder.setContent("<canvas></canvas>");
async function toWebp(png) {
  const dataUrl = await encoder.evaluate(async ({ b64, size }) => {
    const img = new Image();
    img.src = "data:image/png;base64," + b64;
    await img.decode();
    const c = document.querySelector("canvas");
    c.width = c.height = size;
    const ctx = c.getContext("2d");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, size, size);
    return c.toDataURL("image/webp", 0.82);
  }, { b64: png.toString("base64"), size: OUT });
  return Buffer.from(dataUrl.split(",")[1], "base64");
}

let failed = 0;
async function shoot(d) {
  const page = await context.newPage();
  const t0 = Date.now();
  try {
    // Some designs never fire "load" (streaming assets, long-running fetches): shoot them anyway.
    await page.goto(base + d.path, { waitUntil: "load", timeout: 30000 })
      .catch(async () => { await page.waitForLoadState("domcontentloaded").catch(() => {}); });
    await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
    await page.evaluate(() => document.fonts && document.fonts.ready).catch(() => {});
    await page.waitForTimeout(SETTLE_MS);
    const webp = await toWebp(await page.screenshot({ type: "png" }));
    const file = `thumbs/${d.slug}.webp`;
    writeFileSync(join(root, file), webp);
    const v = createHash("sha1").update(webp).digest("hex").slice(0, 8);
    d.thumb = `${file}?v=${v}`;
    console.log(`  ✓ ${d.slug.padEnd(34)} ${String(Math.round(webp.length / 1024)).padStart(4)} KB  ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  } catch (e) {
    failed++;
    console.log(`  ✗ ${d.slug}: ${e.message.split("\n")[0]}`);
  } finally {
    await page.close();
  }
}

console.log(`Screenshots of ${todo.length} designs:`);
const queue = [...todo];
await Promise.all(Array.from({ length: PARALLEL }, async () => {
  while (queue.length) await shoot(queue.shift());
}));

// Designs that weren't shot this time keep an existing image if there is one.
for (const d of designs) {
  if (!d.thumb && existsSync(join(root, `thumbs/${d.slug}.webp`))) d.thumb = `thumbs/${d.slug}.webp`;
}
writeFileSync(manifestPath, JSON.stringify(designs, null, 2) + "\n");

await browser.close();
server.close();
if (failed) console.log(`${failed} failed; those tiles show their name instead.`);
