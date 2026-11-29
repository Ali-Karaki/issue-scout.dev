/**
 * Code-area detection from data the issues list call already returns:
 *   1. maintainer labels with an area-like prefix ("area: parser", "pkg/cli"),
 *   2. repo paths / scoped package names mentioned in the issue body.
 *
 * This is a heuristic MVP. Fetching commit history or the repo tree per issue
 * would be more accurate but costs extra API calls per repo/issue.
 * Precision is favoured over recall: when unsure, nothing is reported.
 */

export const MAX_CODE_AREAS = 3;
const MAX_AREA_LENGTH = 48;
const MAX_BODY_SCAN_CHARS = 20_000;

// ---------------------------------------------------------------------------
// Labels
// ---------------------------------------------------------------------------

/**
 * Label prefixes used by real projects for code areas, e.g. Kubernetes
 * `area/kubelet`, React `Component: Hooks`, Babel `pkg: parser`.
 * Separators: ":" or "/" (with optional spaces).
 */
const AREA_LABEL_RE =
  /^\s*(?:area|component|comp|pkg|package|scope|module)\s*(?::|\/)\s*(.+)$/i;
/** rust-lang style `A-diagnostics` (capital A, then a lowercase/digit start). */
const RUST_AREA_LABEL_RE = /^A-([a-z0-9][A-Za-z0-9_.-]*)$/;

function cleanLabelArea(value: string): string | null {
  // Drop leading emoji / punctuation, collapse whitespace.
  const cleaned = value
    .replace(/^[^\p{L}\p{N}@]+/u, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned || cleaned.length > MAX_AREA_LENGTH) return null;
  return cleaned;
}

export function areaFromLabel(label: unknown): string | null {
  if (typeof label !== "string") return null;
  const m = AREA_LABEL_RE.exec(label) ?? RUST_AREA_LABEL_RE.exec(label.trim());
  if (!m) return null;
  return cleanLabelArea(m[1]);
}

export function areasFromLabels(labels: unknown): string[] {
  if (!Array.isArray(labels)) return [];
  const out: string[] = [];
  for (const l of labels) {
    const area = areaFromLabel(l);
    if (area) out.push(area);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Body paths
// ---------------------------------------------------------------------------

/** Dirs whose children are packages: `packages/foo`, `crates/bar`. Case-sensitive. */
const MONOREPO_ROOTS = new Set([
  "packages",
  "crates",
  "libs",
  "modules",
  "plugins",
  "extensions",
]);

/** Generic source roots: `src/compiler/x.ts` -> `src/compiler`. Case-sensitive. */
const SOURCE_ROOTS = new Set(["src", "lib", "source", "internal", "pkg", "cmd"]);

/** First segments that are build output, deps, or OS dirs (case-insensitive). */
const DENIED_FIRST_SEGMENTS = new Set([
  "node_modules",
  "dist",
  "build",
  "out",
  "target",
  "coverage",
  "vendor",
  "tmp",
  "temp",
  "home",
  "users",
  "usr",
  "var",
  "etc",
  "opt",
  "private",
  "library",
  "system",
  "windows",
  "appdata",
  "mnt",
  "proc",
  "dev",
  "bin",
  "sbin",
]);

/** Dependency / compiled-output dirs, rejected at any depth. */
const BUILD_OUTPUT_SEGMENTS = new Set([
  "node_modules",
  "dist",
  "cjs",
  "esm",
  "umd",
  "site-packages",
]);

/**
 * Dirs that usually come from a reporter's own app (framework repro code),
 * not from the repo being reported against: `app/page.tsx`, `src/pages/x`.
 */
const APP_SCAFFOLD_DIRS = new Set([
  "app",
  "pages",
  "components",
  "routes",
  "views",
  "assets",
  "styles",
  "public",
  "static",
]);

const CODE_EXTENSIONS = new Set([
  "ts", "tsx", "mts", "cts", "js", "jsx", "mjs", "cjs", "vue", "svelte",
  "astro", "py", "pyi", "rs", "go", "java", "kt", "kts", "scala", "c", "cc",
  "cpp", "cxx", "h", "hh", "hpp", "cs", "fs", "rb", "php", "swift", "m", "mm",
  "dart", "lua", "zig", "ex", "exs", "erl", "hs", "ml", "clj", "jl", "r",
  "sh", "bash", "ps1", "css", "scss", "sass", "less", "html", "json",
  "jsonc", "yaml", "yml", "toml", "md", "mdx", "proto", "graphql", "sql",
  "wasm", "wat", "gradle",
]);

const SEGMENT_RE = /^@?[A-Za-z0-9_][A-Za-z0-9_.-]*$/;
const FILE_SEGMENT_RE = /^[A-Za-z0-9_][A-Za-z0-9_.-]*\.([A-Za-z0-9]+)$/;

/** Remove noise: HTML comments, fenced code (logs, repros, stack traces), quotes. */
function stripNoise(body: string): string {
  return body
    .replace(/<!--[\s\S]*?(?:-->|$)/g, " ")
    .replace(/```[\s\S]*?(?:```|$)/g, " ")
    .replace(/~~~[\s\S]*?(?:~~~|$)/g, " ")
    .split(/\r?\n/)
    .filter((line) => {
      const t = line.trim();
      if (t.startsWith(">")) return false; // quoted text
      if (/^at\s/.test(t)) return false; // JS stack frame
      if (/^File\s+"/.test(t)) return false; // Python traceback
      return true;
    })
    .join("\n");
}

function hasCodeExtension(segment: string): boolean {
  const m = FILE_SEGMENT_RE.exec(segment);
  return !!m && CODE_EXTENSIONS.has(m[1].toLowerCase());
}

function isVersionOrNumber(segment: string): boolean {
  return /^v?\d+(?:[._-]\d+)*$/i.test(segment);
}

function finish(parts: string[]): string | null {
  const area = parts.join("/");
  return area.length > MAX_AREA_LENGTH ? null : area;
}

/**
 * Normalise a repo-relative path to an area (`packages/foo`, `src/compiler`),
 * or null if it doesn't confidently look like a path inside the repo.
 */
export function areaFromPath(path: string): string | null {
  if (typeof path !== "string") return null;
  let p = path.trim();
  if (p.startsWith("./")) p = p.slice(2);
  if (!p || p.startsWith("/") || p.startsWith("~") || p.startsWith("../")) {
    return null;
  }
  if (p.includes("\\") || p.includes("://") || /^[A-Za-z]:/.test(p)) {
    return null;
  }
  p = p.replace(/\/+$/, "");

  const segments = p.split("/");
  if (segments.length < 2) return null;
  if (segments.some((s) => !SEGMENT_RE.test(s))) return null;
  // Installed/compiled output anywhere in the path (`next/dist/server/x.js`).
  if (segments.some((s) => BUILD_OUTPUT_SEGMENTS.has(s.toLowerCase()))) {
    return null;
  }
  if (segments.some(isVersionOrNumber)) return null; // dates, fractions, versions

  const first = segments[0];
  if (first.startsWith("@") || first.includes(".")) return null; // packages, domains
  if (DENIED_FIRST_SEGMENTS.has(first.toLowerCase())) return null;
  if (APP_SCAFFOLD_DIRS.has(first.toLowerCase())) return null;

  const last = segments[segments.length - 1];
  const lastIsFile = hasCodeExtension(last);
  const dirs = lastIsFile ? segments.slice(0, -1) : segments;
  // Dots in directory names are rare in source trees but common in domains
  // and version strings.
  if (dirs.some((d) => d.includes("."))) return null;

  // Monorepo root within the first 3 dirs: `packages/foo`, `turbopack/crates/x`.
  const rootIdx = dirs.findIndex((d, i) => i < 3 && MONOREPO_ROOTS.has(d));
  if (rootIdx >= 0) {
    let end = rootIdx + 2; // root + package
    if (dirs[rootIdx + 1]?.startsWith("@")) end += 1; // packages/@scope/name
    if (dirs.length < end) return null;
    return finish(dirs.slice(0, end));
  }
  if (dirs.some((d) => d.startsWith("@"))) return null;

  if (SOURCE_ROOTS.has(first)) {
    // Need a sub-directory: `src/compiler/x.ts` or bare `src/compiler`.
    if (dirs.length < 2) return null;
    if (APP_SCAFFOLD_DIRS.has(dirs[1].toLowerCase())) return null;
    return finish(dirs.slice(0, 2));
  }

  // Other top-level dirs (e.g. `compiler/rustc_parse/src/lib.rs`): require a
  // real source file and some depth, so prose like "and/or", "client/server"
  // or `owner/repo` never qualifies.
  if (!lastIsFile || dirs.length < 2) return null;
  return finish(dirs.slice(0, 2));
}

/** Trim sentence punctuation, `:line:col` and `#L10-L20` suffixes. */
function trimPathToken(t: string): string {
  return t
    .replace(/[.:!?]+$/, "")
    .replace(/(?::\d+){1,2}$/, "")
    .replace(/#L\d+(?:-L?\d+)?$/i, "")
    .replace(/[.:!?]+$/, "");
}

/**
 * Same-repo GitHub blob/tree links, e.g.
 * https://github.com/owner/repo/blob/main/packages/foo/src/x.ts#L10
 */
function pathsFromRepoUrls(text: string, repo: string): string[] {
  const out: string[] = [];
  const re =
    /https?:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/(?:blob|tree)\/[^/\s)]+\/([^\s)#?"'<>\]]+)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (m[1].toLowerCase() !== repo.toLowerCase()) continue;
    out.push(trimPathToken(decodeURIComponentSafe(m[2])));
  }
  return out;
}

/** Bare (non-URL) tokens that might be paths. */
function pathTokens(text: string): string[] {
  const noUrls = text
    .replace(/[a-z][a-z0-9+.-]*:\/\/\S+/gi, " ")
    .replace(/\bwww\.\S+/gi, " ");
  return noUrls
    .split(/[\s`'"()[\]{}<>,;|*]+/)
    .map(trimPathToken)
    .filter(
      (t) =>
        t.includes("/") &&
        !/[^/]@/.test(t) && // emails, user@host
        t.length < 200
    );
}

/**
 * `@org/team` is also GitHub's team-mention syntax (`@kubernetes/sig-node-bugs`).
 * Outside inline code, names that look like teams are not treated as packages.
 */
const TEAM_NAME_RE =
  /(?:^|-)(?:team|teams|sig|wg|maintainers|reviewers|approvers|owners|admins|triage|bugs|leads|committers|members|contributors)(?:-|$)/;

/** Scoped npm packages owned by this repo's org: `@babel/parser` in babel/babel. */
function packageAreas(text: string, repo: string): string[] {
  const [owner = "", name = ""] = repo.toLowerCase().split("/");
  const out: string[] = [];
  const re =
    /(?:^|[\s`'"(])(@[a-z0-9][a-z0-9._-]*)\/([a-z0-9][a-z0-9._-]*)(?=$|[\s`'"),.:;!?@])/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const scope = m[1].slice(1).toLowerCase();
    // Exact owner/repo name, or owner prefix (`@vue` for vuejs/core). Not a
    // repo-name prefix: `@types` must not match microsoft/TypeScript.
    const ownsScope =
      scope === owner ||
      scope === name ||
      (scope.length >= 3 && owner.startsWith(scope));
    if (!ownsScope) continue;
    const pkgName = m[2].replace(/\.+$/, "").toLowerCase();
    const inInlineCode = m[0].startsWith("`");
    if (!inInlineCode && TEAM_NAME_RE.test(pkgName)) continue;
    const pkg = `@${scope}/${pkgName}`;
    if (pkg.length <= MAX_AREA_LENGTH) out.push(pkg);
  }
  return out;
}

function decodeURIComponentSafe(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** Unique (case-insensitive), most frequent first, ties by first appearance. */
function rankByFrequency(items: string[]): string[] {
  const counts = new Map<string, { value: string; count: number; first: number }>();
  items.forEach((value, i) => {
    const key = value.toLowerCase();
    const entry = counts.get(key);
    if (entry) entry.count += 1;
    else counts.set(key, { value, count: 1, first: i });
  });
  return [...counts.values()]
    .sort((a, b) => b.count - a.count || a.first - b.first)
    .map((e) => e.value);
}

export function areasFromBody(body: unknown, repo: string): string[] {
  if (typeof body !== "string" || !body.trim()) return [];
  const text = stripNoise(body.slice(0, MAX_BODY_SCAN_CHARS));
  const safeRepo = typeof repo === "string" ? repo : "";

  const found: string[] = [];
  for (const p of pathsFromRepoUrls(text, safeRepo)) {
    const area = areaFromPath(p);
    if (area) found.push(area);
  }
  for (const t of pathTokens(text)) {
    const area = areaFromPath(t);
    if (area) found.push(area);
  }
  found.push(...packageAreas(text, safeRepo));
  return rankByFrequency(found);
}

// ---------------------------------------------------------------------------
// Combined
// ---------------------------------------------------------------------------

export interface CodeAreaInput {
  labels?: unknown;
  body?: unknown;
  repo: string;
}

/**
 * Up to MAX_CODE_AREAS areas: label-derived first (maintainer-curated), then
 * body-derived. Returns undefined when nothing is found so cached payloads
 * stay small.
 */
export function detectCodeAreas(input: CodeAreaInput): string[] | undefined {
  const seen = new Set<string>();
  const out: string[] = [];
  const add = (area: string) => {
    const key = area.toLowerCase();
    if (seen.has(key) || out.length >= MAX_CODE_AREAS) return;
    seen.add(key);
    out.push(area);
  };
  areasFromLabels(input.labels).forEach(add);
  if (out.length < MAX_CODE_AREAS) {
    areasFromBody(input.body, input.repo).forEach(add);
  }
  return out.length > 0 ? out : undefined;
}
