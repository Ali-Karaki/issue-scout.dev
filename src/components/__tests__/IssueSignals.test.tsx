import { describe, it, expect } from "vitest";
import { within } from "@testing-library/react";
import { renderWithProviders } from "@/test-utils";
import { IssueCard } from "../IssueCard";
import { IssuesTable } from "../issues-table/IssuesTable";
import { AssignedBadge, CodeAreaChips } from "../IssueSignals";
import type { NormalizedIssue } from "@/lib/types";

const baseIssue: NormalizedIssue = {
  id: "owner/repo#7",
  number: 7,
  title: "Parser crash",
  url: "https://github.com/owner/repo/issues/7",
  repo: "owner/repo",
  project: "tanstack",
  labels: ["bug"],
  languages: [],
  state: "open",
  comments: 1,
  updatedAt: "2024-01-15T10:00:00Z",
  createdAt: "2024-01-10T08:00:00Z",
  isBeginnerFriendly: false,
  matchedOpenPrs: 0,
  status: "possible_wip",
  readiness: "medium",
  isStale: false,
  explanation: "Some explanation",
};

const withSignals: NormalizedIssue = {
  ...baseIssue,
  wipSignals: { assignees: ["alice", "bob"] },
  codeAreas: ["packages/core", "parser"],
};

describe("AssignedBadge", () => {
  it("renders nothing without assignees", () => {
    const { container } = renderWithProviders(<AssignedBadge />);
    expect(container).toBeEmptyDOMElement();
    const { container: c2 } = renderWithProviders(
      <AssignedBadge wipSignals={{ assignees: [], authorClaim: true }} />
    );
    expect(c2).toBeEmptyDOMElement();
  });

  it("renders Assigned with accessible assignee list", () => {
    const { container } = renderWithProviders(
      <AssignedBadge wipSignals={{ assignees: ["alice"], assigneeCount: 4 }} />
    );
    expect(container.textContent).toBe("Assigned to @alice and 3 more");
  });
});

describe("CodeAreaChips", () => {
  it("renders nothing when missing, empty or malformed", () => {
    for (const codeAreas of [undefined, [], ["", 5] as unknown as string[], "x" as unknown as string[]]) {
      const { container } = renderWithProviders(<CodeAreaChips codeAreas={codeAreas} />);
      expect(container).toBeEmptyDOMElement();
    }
  });

  it("renders one chip per area", () => {
    const { container } = renderWithProviders(
      <CodeAreaChips codeAreas={["packages/core", "parser"]} />
    );
    expect(within(container).getByText("packages/core")).toBeInTheDocument();
    expect(within(container).getByText("parser")).toBeInTheDocument();
  });
});

describe("IssueCard signals", () => {
  it("shows assigned badge and code areas", () => {
    const { container } = renderWithProviders(<IssueCard issue={withSignals} />);
    expect(within(container).getByText(/^Assigned/)).toBeInTheDocument();
    expect(within(container).getByText("packages/core")).toBeInTheDocument();
  });

  it("renders without the optional fields (old cached data)", () => {
    const { container } = renderWithProviders(<IssueCard issue={baseIssue} />);
    expect(within(container).queryByText(/^Assigned$/)).not.toBeInTheDocument();
    expect(within(container).queryByLabelText("Code areas")).not.toBeInTheDocument();
  });

  it("hides code areas in compact mode but keeps assigned badge", () => {
    const { container } = renderWithProviders(<IssueCard issue={withSignals} compact />);
    expect(within(container).queryByText("packages/core")).not.toBeInTheDocument();
    expect(container.textContent).toContain("Assigned to @alice, @bob");
  });
});

describe("IssuesTable signals", () => {
  const noop = () => {};

  it("shows assigned badge in claim cell and code areas under the title", () => {
    const { container } = renderWithProviders(
      <IssuesTable issues={[withSignals]} sortColumn={null} sortDesc={false} onSortChange={noop} />
    );
    expect(container.textContent).toContain("Assigned to @alice, @bob");
    expect(within(container).getByText("packages/core")).toBeInTheDocument();
  });

  it("renders rows without the optional fields", () => {
    const { container } = renderWithProviders(
      <IssuesTable issues={[baseIssue]} sortColumn={null} sortDesc={false} onSortChange={noop} />
    );
    expect(container.textContent).not.toContain("Assigned");
    expect(within(container).queryByLabelText("Code areas")).not.toBeInTheDocument();
  });
});
