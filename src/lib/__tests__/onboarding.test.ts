import { describe, it, expect } from "vitest";
import { getOnboardingView } from "../onboarding";
import type { ProjectConfig } from "../projects.config";

describe("getOnboardingView", () => {
  it("falls back to generic links when no override is configured", () => {
    const view = getOnboardingView({ repos: ["facebook/react"] });
    expect(view.workflow).toBeNull();
    expect(view.guideUrl).toBeNull();
    expect(view.notes).toBeNull();
    expect(view.repos).toHaveLength(1);
    expect(view.repos[0]!.links.contribute).toBe(
      "https://github.com/facebook/react/contribute"
    );
  });

  it("lists every valid repo once and drops invalid ones", () => {
    const view = getOnboardingView({
      repos: ["a/one", "bad", "a/two", "A/One", "a/b/c"],
    });
    expect(view.repos.map((r) => r.repo)).toEqual(["a/one", "a/two"]);
  });

  it("handles empty or missing repos", () => {
    expect(getOnboardingView({ repos: [] }).repos).toEqual([]);
    expect(
      getOnboardingView({ repos: undefined as unknown as string[] }).repos
    ).toEqual([]);
  });

  it("uses a configured override", () => {
    const view = getOnboardingView({
      repos: ["a/b"],
      onboarding: {
        workflow: "docs-first",
        guideUrl: "https://example.com/guide",
        notes: "  Read the guide.  ",
      },
    });
    expect(view.workflow?.id).toBe("docs-first");
    expect(view.workflow?.label).toBe("Docs-first");
    expect(view.guideUrl).toBe("https://example.com/guide");
    expect(view.notes).toBe("Read the guide.");
  });

  it("drops malformed override fields", () => {
    const view = getOnboardingView({
      repos: ["a/b"],
      onboarding: {
        workflow: "yolo",
        guideUrl: "javascript:alert(1)",
        notes: "   ",
      } as unknown as ProjectConfig["onboarding"],
    });
    expect(view.workflow).toBeNull();
    expect(view.guideUrl).toBeNull();
    expect(view.notes).toBeNull();
  });

  it("does not treat inherited keys as workflows", () => {
    const view = getOnboardingView({
      repos: ["a/b"],
      onboarding: { workflow: "toString" } as unknown as ProjectConfig["onboarding"],
    });
    expect(view.workflow).toBeNull();
  });

  it("truncates very long notes", () => {
    const view = getOnboardingView({
      repos: ["a/b"],
      onboarding: { notes: "x".repeat(2000) },
    });
    expect(view.notes!.length).toBe(500);
    expect(view.notes!.endsWith("…")).toBe(true);
  });
});
