import { describe, it, expect } from "vitest";
import { within } from "@testing-library/react";
import { renderWithProviders } from "@/test-utils";
import { GetStartedPanel } from "../GetStartedPanel";
import { DigestFeedLink } from "../DigestFeedLink";
import { CodespacesLink } from "../CodespacesLink";
import type { ProjectConfig } from "@/lib/projects.config";

describe("GetStartedPanel", () => {
  it("renders generic links for a single-repo project", () => {
    const { container } = renderWithProviders(
      <GetStartedPanel project={{ repos: ["facebook/react"] }} />
    );
    const c = within(container);
    expect(c.getByText("Get started")).toBeInTheDocument();
    expect(c.getByRole("link", { name: /Contributing guide for facebook\/react/i })).toHaveAttribute(
      "href",
      "https://github.com/facebook/react/contribute"
    );
    expect(c.getByRole("link", { name: /Open facebook\/react in Codespaces/i })).toHaveAttribute(
      "href",
      "https://codespaces.new/facebook/react"
    );
    expect(c.getByRole("link", { name: /Edit facebook\/react in github.dev/i })).toHaveAttribute(
      "href",
      "https://github.dev/facebook/react"
    );
    expect(c.queryByText("Docs-first")).not.toBeInTheDocument();
    expect(c.queryByText(/Project onboarding guide/)).not.toBeInTheDocument();
  });

  it("is collapsed by default", () => {
    const { container } = renderWithProviders(
      <GetStartedPanel project={{ repos: ["a/b"] }} />
    );
    expect(container.querySelector("details")?.hasAttribute("open")).toBe(false);
  });

  it("lists each repo for multi-repo projects", () => {
    const { container } = renderWithProviders(
      <GetStartedPanel project={{ repos: ["a/one", "a/two"] }} />
    );
    const c = within(container);
    expect(c.getByText("a/one")).toBeInTheDocument();
    expect(c.getByText("a/two")).toBeInTheDocument();
    expect(c.getAllByRole("link", { name: /in Codespaces/i })).toHaveLength(2);
  });

  it("shows configured workflow, notes and guide", () => {
    const project: Pick<ProjectConfig, "repos" | "onboarding"> = {
      repos: ["a/b"],
      onboarding: {
        workflow: "code-first",
        guideUrl: "https://example.com/guide",
        notes: "Run the setup script.",
      },
    };
    const { container } = renderWithProviders(<GetStartedPanel project={project} />);
    const c = within(container);
    expect(c.getAllByText("Code-first").length).toBeGreaterThan(0);
    expect(c.getByText("Run the setup script.")).toBeInTheDocument();
    expect(c.getByRole("link", { name: /Project onboarding guide/i })).toHaveAttribute(
      "href",
      "https://example.com/guide"
    );
  });

  it("renders nothing when there are no valid repos and no override", () => {
    const { container } = renderWithProviders(
      <GetStartedPanel project={{ repos: ["not a repo"] }} />
    );
    expect(container.querySelector("details")).toBeNull();
  });
});

describe("DigestFeedLink", () => {
  it("carries the current filters", () => {
    const { container } = renderWithProviders(
      <DigestFeedLink projects={["p1"]} tech={["Go"]} beginner />
    );
    expect(within(container).getByRole("link", { name: /Digest feed/i })).toHaveAttribute(
      "href",
      "/api/digest?project=p1&tech=Go&beginner=1"
    );
  });

  it("links to the unfiltered feed by default", () => {
    const { container } = renderWithProviders(<DigestFeedLink />);
    expect(within(container).getByRole("link", { name: /Digest feed/i })).toHaveAttribute(
      "href",
      "/api/digest"
    );
  });
});

describe("CodespacesLink", () => {
  it("links to codespaces.new for a valid repo", () => {
    const { container } = renderWithProviders(<CodespacesLink repo="vercel/next.js" />);
    expect(within(container).getByRole("link")).toHaveAttribute(
      "href",
      "https://codespaces.new/vercel/next.js"
    );
  });

  it("renders nothing for an invalid repo", () => {
    const { container } = renderWithProviders(<CodespacesLink repo="" />);
    expect(container.querySelector("a")).toBeNull();
  });
});
