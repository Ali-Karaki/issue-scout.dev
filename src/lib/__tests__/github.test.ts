import { describe, it, expect } from "vitest";
import { extractFromBody, extractFromTitle } from "../github";

describe("extractFromBody", () => {
  it("extracts Closes #123", () => {
    expect(extractFromBody("Closes #123", "owner/repo")).toEqual([123]);
  });

  it("extracts fixes 456", () => {
    expect(extractFromBody("fixes 456", "owner/repo")).toEqual([456]);
  });

  it("extracts refs owner/repo#789 for same repo", () => {
    expect(extractFromBody("refs owner/repo#789", "owner/repo")).toEqual([789]);
  });

  it("extracts Closes:#123 (no space before #)", () => {
    expect(extractFromBody("Closes:#123", "owner/repo")).toEqual([123]);
  });

  it("ignores refs other/repo#999 for different repo", () => {
    expect(extractFromBody("refs other/repo#999", "owner/repo")).toEqual([]);
  });

  it("extracts full issue URLs for the same repo, ignoring case", () => {
    const url = "https://github.com/Owner/Repo/issues/";
    expect(
      extractFromBody(`Fixes ${url}12\nCloses: ${url}34.`, "owner/repo")
    ).toEqual([12, 34]);
  });

  it("extracts GH-123 and markdown-link references", () => {
    expect(extractFromBody("Closes gh-34079", "owner/repo")).toEqual([34079]);
    expect(
      extractFromBody(
        "Closes [#5](https://github.com/owner/repo/issues/5)",
        "owner/repo"
      )
    ).toEqual([5]);
  });

  it("ignores issue URLs of other repos, pull URLs and bare links", () => {
    expect(
      extractFromBody(
        "Fixes https://github.com/other/repo/issues/9, " +
          "refs https://github.com/owner/repo/pull/8, " +
          "see https://github.com/owner/repo/issues/7",
        "owner/repo"
      )
    ).toEqual([]);
  });

  it("returns empty for null", () => {
    expect(extractFromBody(null, "owner/repo")).toEqual([]);
  });

  it("returns empty for undefined", () => {
    expect(extractFromBody(undefined, "owner/repo")).toEqual([]);
  });

  it("extracts multiple references", () => {
    expect(
      extractFromBody("Closes #1 and fixes #2", "owner/repo")
    ).toEqual([1, 2]);
  });
});

describe("extractFromTitle", () => {
  it("extracts #123 from title", () => {
    expect(extractFromTitle("#123")).toEqual([123]);
  });

  it("extracts multiple # refs", () => {
    expect(extractFromTitle("Fix #1 and #2")).toEqual([1, 2]);
  });

  it("returns empty for null", () => {
    expect(extractFromTitle(null)).toEqual([]);
  });

  it("returns empty for undefined", () => {
    expect(extractFromTitle(undefined)).toEqual([]);
  });
});
