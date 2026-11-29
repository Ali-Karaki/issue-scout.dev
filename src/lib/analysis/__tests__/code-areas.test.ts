import { describe, it, expect } from "vitest";
import {
  areaFromLabel,
  areaFromPath,
  areasFromBody,
  detectCodeAreas,
  MAX_CODE_AREAS,
} from "../code-areas";

describe("areaFromLabel", () => {
  it.each([
    ["area: parser", "parser"],
    ["area/kubelet", "kubelet"],
    ["Area: Compiler", "Compiler"],
    ["Component: Hooks", "Hooks"],
    ["component/router", "router"],
    ["comp: cli", "cli"],
    ["pkg: babel-parser", "babel-parser"],
    ["pkg/core", "core"],
    ["package: @scope/name", "@scope/name"],
    ["scope: docs", "docs"],
    ["module: nn", "nn"],
    ["area: ⚙️ build", "build"],
    ["A-diagnostics", "diagnostics"],
    ["A-borrow-checker", "borrow-checker"],
  ])("%s -> %s", (label, expected) => {
    expect(areaFromLabel(label)).toBe(expected);
  });

  it.each([
    "bug",
    "good first issue",
    "type: bug",
    "kind/feature",
    "priority: high",
    "sig/node",
    "a-lowercase-prefix",
    "A-",
    "area:",
    "area: ",
    "areas: foo",
    "subcomponent: x",
    "C-bug",
    "T-compiler",
  ])("ignores %s", (label) => {
    expect(areaFromLabel(label)).toBeNull();
  });

  it("ignores non-strings and very long values", () => {
    expect(areaFromLabel(undefined)).toBeNull();
    expect(areaFromLabel(42)).toBeNull();
    expect(areaFromLabel(`area: ${"x".repeat(60)}`)).toBeNull();
  });
});

describe("areaFromPath", () => {
  it.each([
    ["packages/react-dom/src/client/ReactDOM.js", "packages/react-dom"],
    ["packages/foo", "packages/foo"],
    ["packages/@tanstack/query-core/src/index.ts", "packages/@tanstack/query-core"],
    ["crates/turbo-tasks/src/lib.rs", "crates/turbo-tasks"],
    ["turbopack/crates/turbo-tasks/src/lib.rs", "turbopack/crates/turbo-tasks"],
    ["src/compiler/checker.ts", "src/compiler"],
    ["src/compiler", "src/compiler"],
    ["./src/compiler/checker.ts", "src/compiler"],
    ["lib/internal/fs/utils.js", "lib/internal"],
    ["pkg/scheduler/framework.go", "pkg/scheduler"],
    ["compiler/rustc_parse/src/parser/expr.rs", "compiler/rustc_parse"],
    ["docs/api/hooks.md", "docs/api"],
    ["test/unit/foo.spec.ts", "test/unit"],
  ])("%s -> %s", (path, expected) => {
    expect(areaFromPath(path)).toBe(expected);
  });

  it.each([
    ["absolute unix", "/home/alice/project/src/index.ts"],
    ["home tilde", "~/project/src/index.ts"],
    ["windows", "C:\\Users\\alice\\src\\index.ts"],
    ["windows forward", "C:/Users/alice/src/index.ts"],
    ["users dir", "Users/alice/project/src/a.ts"],
    ["parent relative", "../src/compiler/x.ts"],
    ["node_modules", "node_modules/react/index.js"],
    ["nested node_modules", "packages/foo/node_modules/bar/index.js"],
    ["dist", "dist/index.js"],
    ["installed package dist", "next/dist/server/app-render.js"],
    ["nested dist", "package/dist/index.js"],
    ["cjs build", "react-dom/cjs/react-dom.development.js"],
    ["python site-packages", "lib/site-packages/torch/nn.py"],
    ["build output", "build/static/js/main.js"],
    ["url", "https://example.com/src/compiler/x.ts"],
    ["domain", "github.com/owner/repo"],
    ["owner/repo", "facebook/react"],
    ["owner/repo.js", "vercel/next.js"],
    ["and/or", "and/or"],
    ["client/server", "client/server"],
    ["Cmd/Ctrl", "Cmd/Ctrl"],
    ["fraction", "1/2"],
    ["date", "2024/01/02"],
    ["version path", "src/v2/index.ts"],
    ["single file", "index.ts"],
    ["file in root dir only", "src/index.ts"],
    ["file in packages", "packages/index.ts"],
    ["generic dir without file", "foo/bar/baz"],
    ["generic shallow file", "foo/bar.ts"],
    ["unknown extension", "foo/bar/baz.xyz"],
    ["scoped package", "@babel/parser"],
    ["user app dir", "app/dashboard/page.tsx"],
    ["user src/app", "src/app/page.tsx"],
    ["user src/components", "src/components/Button.tsx"],
    ["dynamic route", "pages/[id]/index.tsx"],
    ["dotted dir", "foo.bar/baz/x.ts"],
    ["empty", ""],
  ])("rejects %s", (_name, path) => {
    expect(areaFromPath(path)).toBeNull();
  });
});

describe("areasFromBody", () => {
  const repo = "babel/babel";

  it("returns [] for empty or non-string bodies", () => {
    expect(areasFromBody("", repo)).toEqual([]);
    expect(areasFromBody("   ", repo)).toEqual([]);
    expect(areasFromBody(null, repo)).toEqual([]);
    expect(areasFromBody(undefined, repo)).toEqual([]);
    expect(areasFromBody({}, repo)).toEqual([]);
  });

  it("finds backticked and bare paths in prose", () => {
    const body =
      "The bug is in `packages/babel-parser/src/tokenizer/index.ts:120:5`. Also see packages/babel-traverse/src/path.ts.";
    expect(areasFromBody(body, repo)).toEqual([
      "packages/babel-parser",
      "packages/babel-traverse",
    ]);
  });

  it("ranks by frequency", () => {
    const body =
      "See packages/a/x.ts, packages/b/y.ts and packages/b/z.ts (also packages/b/w.ts).";
    expect(areasFromBody(body, repo)).toEqual(["packages/b", "packages/a"]);
  });

  it("extracts paths from same-repo blob links only", () => {
    const body = [
      "https://github.com/babel/babel/blob/main/packages/babel-core/src/index.ts#L10-L20",
      "https://github.com/other/repo/blob/main/packages/evil/src/x.ts",
      "[link](https://github.com/Babel/Babel/tree/v7/packages/babel-cli)",
    ].join("\n");
    expect(areasFromBody(body, repo)).toEqual([
      "packages/babel-core",
      "packages/babel-cli",
    ]);
  });

  it("detects scoped packages owned by the repo org", () => {
    const body =
      "Using `@babel/parser` 7.24 with @types/node and @someone/else. Also @babel/core.";
    expect(areasFromBody(body, repo)).toEqual(["@babel/parser", "@babel/core"]);
  });

  it("matches scope as prefix of owner (vuejs -> @vue)", () => {
    expect(areasFromBody("Broken in @vue/compiler-sfc", "vuejs/core")).toEqual([
      "@vue/compiler-sfc",
    ]);
  });

  it("does not match @types against a repo whose name starts with 'types'", () => {
    expect(areasFromBody("Using @types/node 20", "microsoft/TypeScript")).toEqual([]);
    expect(
      areasFromBody("Try `@typescript/native-preview`", "microsoft/TypeScript")
    ).toEqual(["@typescript/native-preview"]);
  });

  it("accepts a version suffix on scoped packages", () => {
    expect(areasFromBody("Broke in @babel/core@7.24.0", repo)).toEqual([
      "@babel/core",
    ]);
  });

  it("ignores GitHub team mentions that share the package syntax", () => {
    expect(
      areasFromBody(
        "cc @kubernetes/sig-node-bugs @kubernetes/release-team-release-signal",
        "kubernetes/kubernetes"
      )
    ).toEqual([]);
    // In inline code it's clearly a package name.
    expect(areasFromBody("`@babel/triage-bugs` is wrong", repo)).toEqual([
      "@babel/triage-bugs",
    ]);
  });

  it("ignores code blocks, stack traces, quotes and comments", () => {
    const body = [
      "```",
      "packages/inside-code/src/x.ts",
      "```",
      "    at Object.<anonymous> (packages/frame/src/x.js:1:2)",
      "at foo (src/frame/x.js:1:2)",
      'File "lib/python/x.py", line 3',
      "> quoted packages/quoted/src/x.ts",
      "<!-- template: packages/template/src/x.ts -->",
      "~~~",
      "packages/tilde-code/x.ts",
      "~~~",
    ].join("\n");
    expect(areasFromBody(body, repo)).toEqual([]);
  });

  it("ignores URLs, emails, versions, dates and user paths in prose", () => {
    const body = [
      "Docs at https://babeljs.io/docs/packages/foo/bar.ts and www.example.com/src/compiler/x.ts",
      "Email me at someone@example.com/src/x.ts",
      "Released 2024/01/02, version 7.24.0/7.25.1, ratio 1/2, and/or client/server.",
      "My file: /Users/alice/project/src/compiler/x.ts and C:\\Users\\bob\\src\\a.ts",
      "Also ~/work/src/foo/bar.ts and node_modules/@babel/core/lib/index.js",
      "webpack-internal:///./src/compiler/x.js",
    ].join("\n");
    expect(areasFromBody(body, repo)).toEqual([]);
  });

  it("ignores reporter app files (framework repros)", () => {
    const body = "In app/page.tsx and src/app/layout.tsx and src/components/Nav.tsx it fails";
    expect(areasFromBody(body, "vercel/next.js")).toEqual([]);
  });

  it("only scans the start of huge bodies", () => {
    const body = "x ".repeat(15_000) + " packages/late/src/x.ts";
    expect(areasFromBody(body, repo)).toEqual([]);
  });
});

describe("detectCodeAreas", () => {
  it("returns undefined when nothing found or inputs missing", () => {
    expect(detectCodeAreas({ repo: "a/b" })).toBeUndefined();
    expect(detectCodeAreas({ labels: [], body: "", repo: "a/b" })).toBeUndefined();
    expect(
      detectCodeAreas({ labels: "area: x", body: 5, repo: "a/b" })
    ).toBeUndefined();
  });

  it("puts label areas before body areas and dedupes case-insensitively", () => {
    expect(
      detectCodeAreas({
        labels: ["bug", "area: Packages/Foo", "pkg: cli"],
        body: "See packages/foo/src/x.ts and packages/bar/src/y.ts",
        repo: "a/b",
      })
    ).toEqual(["Packages/Foo", "cli", "packages/bar"]);
  });

  it(`caps at ${MAX_CODE_AREAS}`, () => {
    const result = detectCodeAreas({
      labels: ["area: a", "area: b", "area: c", "area: d"],
      body: "packages/e/x.ts",
      repo: "a/b",
    });
    expect(result).toEqual(["a", "b", "c"]);
  });
});
