import { describe, it, expect } from "vitest";
import {
  parseRepo,
  getContributeUrl,
  getCodespacesUrl,
  getGithubDevUrl,
  getRepoLinks,
  getIssueLinks,
  safeExternalUrl,
} from "../repo-links";

describe("parseRepo", () => {
  it("accepts plain owner/name strings", () => {
    expect(parseRepo("facebook/react")).toEqual({ owner: "facebook", name: "react" });
    expect(parseRepo("Significant-Gravitas/AutoGPT")).toEqual({
      owner: "Significant-Gravitas",
      name: "AutoGPT",
    });
    expect(parseRepo("vercel/next.js")).toEqual({ owner: "vercel", name: "next.js" });
    expect(parseRepo("a/b_c-d.e")).not.toBeNull();
  });

  it.each([
    "",
    "react",
    "/react",
    "facebook/",
    "facebook/react/issues",
    "face book/react",
    "facebook/re act",
    "-facebook/react",
    "facebook-/react",
    "facebook/..",
    "facebook/.",
    "../etc",
    "facebook/react?x=1",
    "facebook/react#1",
    "https://github.com/facebook/react",
    "facebook/<script>",
    "owner%2Fname/x",
    "a".repeat(40) + "/x",
    "x/" + "a".repeat(101),
  ])("rejects %j", (input) => {
    expect(parseRepo(input)).toBeNull();
  });

  it("rejects non-strings", () => {
    expect(parseRepo(undefined)).toBeNull();
    expect(parseRepo(null)).toBeNull();
    expect(parseRepo(42)).toBeNull();
    expect(parseRepo({ owner: "a", name: "b" })).toBeNull();
  });
});

describe("repo link builders", () => {
  it("builds contribute, Codespaces and github.dev URLs", () => {
    expect(getContributeUrl("facebook/react")).toBe(
      "https://github.com/facebook/react/contribute"
    );
    expect(getCodespacesUrl("facebook/react")).toBe(
      "https://codespaces.new/facebook/react"
    );
    expect(getGithubDevUrl("vercel/next.js")).toBe("https://github.dev/vercel/next.js");
  });

  it("returns null for invalid repos", () => {
    expect(getContributeUrl("bad")).toBeNull();
    expect(getCodespacesUrl("a/b/c")).toBeNull();
    expect(getGithubDevUrl("")).toBeNull();
    expect(getRepoLinks("javascript:alert(1)")).toBeNull();
  });

  it("getRepoLinks returns all links together", () => {
    expect(getRepoLinks("microsoft/vscode")).toEqual({
      contribute: "https://github.com/microsoft/vscode/contribute",
      codespaces: "https://codespaces.new/microsoft/vscode",
      githubDev: "https://github.dev/microsoft/vscode",
      repo: "https://github.com/microsoft/vscode",
    });
  });
});

describe("getIssueLinks", () => {
  it("adds the issue URL to the repo links", () => {
    const links = getIssueLinks({ repo: "facebook/react", number: 123 });
    expect(links?.issue).toBe("https://github.com/facebook/react/issues/123");
    expect(links?.codespaces).toBe("https://codespaces.new/facebook/react");
  });

  it("rejects bad repos or issue numbers", () => {
    expect(getIssueLinks({ repo: "nope", number: 1 })).toBeNull();
    expect(getIssueLinks({ repo: "a/b", number: 0 })).toBeNull();
    expect(getIssueLinks({ repo: "a/b", number: -1 })).toBeNull();
    expect(getIssueLinks({ repo: "a/b", number: 1.5 })).toBeNull();
    expect(getIssueLinks({ repo: "a/b", number: NaN })).toBeNull();
  });
});

describe("safeExternalUrl", () => {
  it("allows http(s) URLs", () => {
    expect(safeExternalUrl("https://example.com/contributing")).toBe(
      "https://example.com/contributing"
    );
    expect(safeExternalUrl("  http://example.com  ")).toBe("http://example.com/");
  });

  it("rejects other schemes, relative and malformed values", () => {
    expect(safeExternalUrl("javascript:alert(1)")).toBeNull();
    expect(safeExternalUrl("data:text/html,hi")).toBeNull();
    expect(safeExternalUrl("/relative")).toBeNull();
    expect(safeExternalUrl("not a url")).toBeNull();
    expect(safeExternalUrl("")).toBeNull();
    expect(safeExternalUrl(undefined)).toBeNull();
    expect(safeExternalUrl(5)).toBeNull();
  });
});
