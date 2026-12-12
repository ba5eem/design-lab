// Takes a square screenshot of every design in designs.json and saves it to
// thumbs/<slug>.webp, then records each image in designs.json as "thumb".
// Run after build-manifest.mjs. Needs Playwright:  npm i --no-save playwright
//
//   node scripts/screenshots.mjs                 designs that are new or changed since their last shot
//   node scripts/screenshots.mjs --all           every design
//   node scripts/screenshots.mjs silt soundings  just these
import { createServer } from "node:http";
import { readFileSync, writeFileSync, mkdirSync, existsSync, statSync, readdirSync } from "node:fs";
import { cpus } from "node:os";
import { join, extname, normalize } from "node:path";
import { createHash } from "node:crypto";
import { chromium } from "playwright";

const root = new URL("..", import.meta.url).pathname;
const VIEW = 1280;      // the page is rendered in a 1280×1280 window…
const OUT = 640;        // …and saved at 640×640, plenty for a tile on a retina screen
const SETTLE_MS = 2500; // let intros and animations get going before the shot
const PARALLEL = Math.max(1, Math.min(4, Math.floor(cpus().length / 2)));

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
const args = process.argv.slice(2);
const all = args.includes("--all");
const only = args.filter((a) => !a.startsWith("--"));
mkdirSync(join(root, "thumbs"), { recursive: true });

// Fingerprint each design's files, so unchanged designs keep their existing shot.
const hashesPath = join(root, "thumbs", "hashes.json");
const hashes = existsSync(hashesPath) ? JSON.parse(readFileSync(hashesPath, "utf8")) : {};
function fingerprint(d) {
  const h = createHash("sha1");
  const walk = (p) => {
    if (statSync(p).isDirectory()) for (const f of readdirSync(p).sort()) walk(join(p, f));
    else h.update(p.slice(root.length)).update(readFileSync(p));
  };
  walk(join(root, d.path.replace(/\/$/, "")));
  return h.digest("hex").slice(0, 12);
}
for (const d of designs) d._hash = fingerprint(d);
const todo = designs.filter((d) =>
  only.length ? only.includes(d.slug)
  : all || hashes[d.slug] !== d._hash || !existsSync(join(root, `thumbs/${d.slug}.webp`)));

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
async function shoot(d, timeout = 30000) {
  const page = await context.newPage();
  page.setDefaultTimeout(timeout);
  const t0 = Date.now();
  try {
    // Some designs never fire "load" (streaming assets, long-running fetches): shoot them anyway.
    await page.goto(base + d.path, { waitUntil: "load", timeout: 30000 })
      .catch(async () => { await page.waitForLoadState("domcontentloaded").catch(() => {}); });
    await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
    await page.evaluate(() => document.fonts && document.fonts.ready).catch(() => {});
    // A design can ask, in designs.config.json, to wait for something to appear before the
    // shot ("shotReady": a CSS selector) and/or for longer ("shotWait": milliseconds).
    if (d.shotReady) await page.waitForSelector(d.shotReady, { state: "attached", timeout: 90000 }).catch(() => {});
    await page.waitForTimeout(d.shotWait ?? SETTLE_MS);
    // Freeze animation loops so the page is idle for the shot. Busy canvas/WebGL loops
    // can otherwise keep the renderer too busy to take a screenshot on slow machines.
    await page.evaluate(() => { window.requestAnimationFrame = () => 0; }).catch(() => {});
    await page.waitForTimeout(150);
    const webp = await toWebp(await page.screenshot({ type: "png" }));
    const file = `thumbs/${d.slug}.webp`;
    writeFileSync(join(root, file), webp);
    const v = createHash("sha1").update(webp).digest("hex").slice(0, 8);
    d.thumb = `${file}?v=${v}`;
    hashes[d.slug] = d._hash;
    console.log(`  ✓ ${d.slug.padEnd(34)} ${String(Math.round(webp.length / 1024)).padStart(4)} KB  ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    return true;
  } catch (e) {
    console.log(`  ✗ ${d.slug}: ${e.message.split("\n")[0]}`);
    return false;
  } finally {
    await page.close();
  }
}

console.log(`Screenshots of ${todo.length} of ${designs.length} designs (${PARALLEL} at a time):`);
const queue = [...todo], retry = [];
await Promise.all(Array.from({ length: PARALLEL }, async () => {
  while (queue.length) { const d = queue.shift(); if (!(await shoot(d))) retry.push(d); }
}));
// Heavy designs can starve each other when shot side by side: try those again one at a time.
if (retry.length) console.log(`Retrying ${retry.length} on their own:`);
for (const d of retry) if (!(await shoot(d, 90000))) failed++;

// Designs that weren't shot this time keep their existing image.
for (const d of designs) {
  const file = `thumbs/${d.slug}.webp`;
  if (!d.thumb && existsSync(join(root, file))) {
    d.thumb = `${file}?v=${createHash("sha1").update(readFileSync(join(root, file))).digest("hex").slice(0, 8)}`;
  }
  delete d._hash;
}
writeFileSync(hashesPath, JSON.stringify(hashes, null, 2) + "\n");
writeFileSync(manifestPath, JSON.stringify(designs, null, 2) + "\n");

await browser.close();
server.close();
if (failed) console.log(`${failed} failed; those tiles show their name instead.`);
