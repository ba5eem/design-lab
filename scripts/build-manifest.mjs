// Scans the repo for designs and writes designs.json for the gallery.
// A design is either a top-level *.html file or a folder with an index.html.
// Names starting with "_" or "." are skipped (use "_" for drafts).
// designs.config.json can override any field per design, or hide one:
//   { "night-relay-azure": { "tagline": "A signal-routing experiment" }, "old-thing": { "hidden": true } }
// and pin designs to the front with "order": 1, 2, …
import { readdirSync, readFileSync, statSync, writeFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";

const root = new URL("..", import.meta.url).pathname;
const SKIP = new Set(["index.html", "404.html", "scripts", "node_modules"]);

const meta = (html, name) =>
  html.match(new RegExp(`<meta[^>]+name=["']${name}["'][^>]*content=["']([^"']*)`, "i"))?.[1] ??
  html.match(new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*name=["']${name}["']`, "i"))?.[1] ?? "";

const decode = (s) =>
  s.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
   .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&mdash;/g, "—").replace(/&middot;/g, "·").trim();

function added(path) {
  try {
    const out = execFileSync("git", ["log", "--diff-filter=A", "--follow", "--format=%aI", "--", path],
      { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim().split("\n").pop();
    if (out) return out;
  } catch {}
  return statSync(join(root, path)).mtime.toISOString();
}

const overrides = existsSync(join(root, "designs.config.json"))
  ? JSON.parse(readFileSync(join(root, "designs.config.json"), "utf8")) : {};

const designs = [];
for (const entry of readdirSync(root, { withFileTypes: true })) {
  const n = entry.name;
  if (SKIP.has(n) || n.startsWith(".") || n.startsWith("_")) continue;
  let file, slug;
  if (entry.isFile() && n.endsWith(".html")) { file = n; slug = n.slice(0, -5); }
  else if (entry.isDirectory() && existsSync(join(root, n, "index.html"))) { file = `${n}/index.html`; slug = n; }
  else continue;

  const html = readFileSync(join(root, file), "utf8");
  const title = decode(html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1] ?? slug);
  const [name, ...rest] = title.split(/\s+[—–·|]\s+/);
  const o = overrides[slug] ?? {};
  if (o.hidden) continue;
  designs.push({
    slug,
    path: entry.isDirectory() ? `${n}/` : file,
    name: name || slug,
    tagline: rest.join(" · "),
    description: decode(meta(html, "description")),
    theme: meta(html, "theme-color"),
    added: added(file),
    ...o,
  });
}

// Designs with an "order" (1, 2, …) in designs.config.json come first, in that order;
// the rest follow, newest first; any with "order": "last" go at the very end.
const rank = (d) => (typeof d.order === "number" ? d.order : d.order === "last" ? 2e9 : 1e9);
designs.sort((a, b) => rank(a) - rank(b) || b.added.localeCompare(a.added) || a.slug.localeCompare(b.slug));
writeFileSync(join(root, "designs.json"), JSON.stringify(designs, null, 2) + "\n");
console.log(`designs.json: ${designs.length} designs`);
