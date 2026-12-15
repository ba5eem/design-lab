// Scans the repo for designs and writes designs.json for the gallery.
// A design is either a top-level *.html file or a folder with an index.html.
// Names starting with "_" or "." are skipped (use "_" for drafts).
// designs.config.json can override any field per design, or hide one:
//   { "night-relay-azure": { "tagline": "A signal-routing experiment" }, "old-thing": { "hidden": true } }
// order.txt sets the order: one name per line; unlisted designs go first, newest first.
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
  const title = decode(html.match(/<title[^>]*>([^<]*)<\/title\s*>/i)?.[1] ?? slug);
  let [name, ...rest] = title.split(/\s+[—–·|•]\s+/);
  // "Cyclebyte — Blueprint" / "Cyclebyte OS": the brand is the studio, so use the part after it.
  if (/^cyclebyte$/i.test(name) && rest.length) name = rest.shift();
  else name = name.replace(/^cyclebyte\s+/i, "");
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

const orderFile = join(root, "order.txt");
const order = existsSync(orderFile)
  ? readFileSync(orderFile, "utf8").split("\n").map((l) => l.trim().replace(/\/$/, "").replace(/\.html$/, ""))
      .filter((l) => l && !l.startsWith("#"))
  : [];
for (const name of order) {
  if (!designs.some((d) => d.slug === name)) console.warn(`order.txt: no design called "${name}"`);
}
const rank = (d) => (order.includes(d.slug) ? order.indexOf(d.slug) : -1);
designs.sort((a, b) => rank(a) - rank(b) || b.added.localeCompare(a.added) || a.slug.localeCompare(b.slug));
designs.forEach((d) => delete d.order);

// categories.txt: "Category name [extra, words]: design, design" per line. Written to
// categories.json (the row of categories, in order), and each design gets its categories.
// A design also joins a category automatically when its file name contains one of the
// category's words, e.g. outset-fitness.html → Fitness, hello-dental.html → [dental].
const catFile = join(root, "categories.txt");
const categories = [];
const stem = (w) => w.toLowerCase().replace(/s$/, "");
const addTo = (d, slug) => { (d.categories ??= []).includes(slug) || d.categories.push(slug); };
if (existsSync(catFile)) {
  for (const raw of readFileSync(catFile, "utf8").split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const at = line.indexOf(":");
    if (at === -1) { console.warn(`categories.txt: no ":" in "${line}"`); continue; }
    let head = line.slice(0, at).trim();
    const extra = (head.match(/\[([^\]]*)\]/)?.[1] ?? "").split(",").map((w) => w.trim()).filter(Boolean);
    const name = head.replace(/\[[^\]]*\]/, "").trim();
    const members = line.slice(at + 1).split(",").map((x) => x.trim().replace(/\/$/, "").replace(/\.html$/, "")).filter(Boolean);
    const slug = name.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    const words = new Set([...name.split(/[^A-Za-z0-9]+/), ...extra]
      .filter((w) => w && !["and", "the", "of"].includes(w.toLowerCase())).map(stem));
    categories.push({ name, slug });
    for (const m of members) {
      const d = designs.find((x) => x.slug === m);
      if (!d) { console.warn(`categories.txt: no design called "${m}" (in ${name})`); continue; }
      addTo(d, slug);
    }
    for (const d of designs) {
      if (d.slug.split(/[-_.]+/).some((t) => words.has(stem(t)))) addTo(d, slug);
    }
  }
}
// featured.txt: "Category: design" per line → the featured row, in that order.
const featured = [];
const featFile = join(root, "featured.txt");
if (existsSync(featFile)) {
  for (const raw of readFileSync(featFile, "utf8").split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || !line.includes(":")) continue;
    const [catName, des] = line.split(":").map((x) => x.trim());
    const slug = des.replace(/\/$/, "").replace(/\.html$/, "");
    const cat = categories.find((c) => c.name.toLowerCase() === catName.toLowerCase())
      ?? categories.find((c) => c.name.toLowerCase().startsWith(catName.toLowerCase().replace(/s$/, "")));
    if (!designs.some((d) => d.slug === slug)) { console.warn(`featured.txt: no design called "${slug}"`); continue; }
    featured.push({ category: cat?.slug ?? "", label: cat?.name ?? catName, slug });
  }
}
writeFileSync(join(root, "featured.json"), JSON.stringify(featured, null, 2) + "\n");
writeFileSync(join(root, "categories.json"), JSON.stringify(categories, null, 2) + "\n");
console.log(`categories.json: ${categories.length} categories`);
writeFileSync(join(root, "designs.json"), JSON.stringify(designs, null, 2) + "\n");
console.log(`designs.json: ${designs.length} designs`);
