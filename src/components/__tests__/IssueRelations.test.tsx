import { describe, it, expect } from "vitest";
import { within } from "@testing-library/react";
import { renderWithProviders } from "@/test-utils";
import { IssueRelations } from "../IssueRelations";
import { IssueCard } from "../IssueCard";
import { PROJECTS } from "@/lib/projects.config";
import type { NormalizedIssue } from "@/lib/types";

const base: NormalizedIssue = {
  id: "owner/repo#10",
  number: 10,
  title: "Some issue",
  url: "https://github.com/owner/repo/issues/10",
  repo: "owner/repo",
  project: "tanstack",
  labels: [],
  languages: [],
  state: "open",
  comments: 0,
  updatedAt: "2024-01-15T10:00:00Z",
  createdAt: "2024-01-10T08:00:00Z",
  isBeginnerFriendly: false,
  matchedOpenPrs: 0,
  status: "likely_unclaimed",
  readiness: "high",
  isStale: false,
  explanation: "",
};

describe("IssueRelations", () => {
  it("renders nothing for issues without relation data (old cache)", () => {
    const { container } = renderWithProviders(<IssueRelations issue={base} />);
    expect(container.textContent).toBe("");
  });

  it("renders duplicate and related chips linking to GitHub, capped with +N more", () => {
    const tracked = PROJECTS[0]!;
    const trackedRepo = tracked.repos[0]!;
    const issue: NormalizedIssue = {
      ...base,
      duplicateOf: { repo: "owner/repo", number: 3, reason: "marker" },
      related: [
        { repo: "owner/repo", number: 3, kind: "duplicate" },
        { repo: trackedRepo, number: 7, kind: "reference", crossProject: true, project: tracked.id },
        { repo: "owner/repo", number: 4, kind: "reference" },
        { repo: "x/y", number: 5, kind: "reference" },
      ],
    };
    const { container } = renderWithProviders(<IssueRelations issue={issue} />);
    const c = within(container);
    expect(c.getByRole("link", { name: "Possible duplicate of #3" })).toHaveAttribute(
      "href",
      "https://github.com/owner/repo/issues/3"
    );
    expect(c.getByRole("link", { name: `Related: ${trackedRepo}#7` })).toHaveAttribute(
      "href",
      `https://github.com/${trackedRepo}/issues/7`
    );
    expect(c.getByRole("link", { name: tracked.name })).toHaveAttribute(
      "href",
      `/project/${tracked.id}`
    );
    expect(c.getByText("Related: #4")).toBeInTheDocument();
    expect(c.getByText("+1 more")).toBeInTheDocument();
    // The duplicate target is not repeated as a related chip.
    expect(c.queryByText("Related: #3")).not.toBeInTheDocument();
  });

  it("drops malformed entries; compact shows only the duplicate notice", () => {
    const issue: NormalizedIssue = {
      ...base,
      duplicateOf: { repo: "owner/repo", number: 2, reason: "title" },
      related: [
        { repo: "javascript:alert(1)", number: 1, kind: "reference" },
        { repo: "a/b", number: 9, kind: "reference" },
      ],
    };
    const full = within(renderWithProviders(<IssueRelations issue={issue} />).container);
    expect(full.queryByText(/javascript/)).not.toBeInTheDocument();
    expect(full.getByText("Related: a/b#9")).toBeInTheDocument();

    const compact = within(
      renderWithProviders(<IssueRelations issue={issue} compact />).container
    );
    expect(compact.getByText("Possible duplicate of #2")).toBeInTheDocument();
    expect(compact.queryByText(/Related:/)).not.toBeInTheDocument();
  });

  it("is rendered inside IssueCard", () => {
    const issue: NormalizedIssue = {
      ...base,
      related: [{ repo: "a/b", number: 9, kind: "reference" }],
    };
    const { container } = renderWithProviders(<IssueCard issue={issue} />);
    expect(within(container).getByText("Related: a/b#9")).toBeInTheDocument();
  });
});
