import { vi, describe, it, expect } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { TooltipProvider } from "@/components/ui/Tooltip";
import { LeaderboardTable, type RankedEntry } from "../LeaderboardTable";
import { Header } from "../Header";

vi.mock("next-view-transitions", () => ({
  Link: ({ children, href, className }: { children: React.ReactNode; href: string; className?: string }) => (
    <a href={href} className={className}>
      {children}
    </a>
  ),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/leaderboard",
}));

const ENTRIES: RankedEntry[] = [
  {
    rank: 1,
    login: "octocat",
    avatarUrl: "https://avatars.githubusercontent.com/u/583231?v=4",
    mergedPrs: 12,
    issuesResolved: 4,
    medianMergeHours: 26,
    repos: 2,
    topProjects: [{ id: "facebook-react", mergedPrs: 8 }, { id: "unknown-id", mergedPrs: 4 }],
  },
  {
    rank: 2,
    login: "hubot",
    mergedPrs: 3,
    issuesResolved: 0,
    medianMergeHours: null,
    repos: 1,
    topProjects: [],
  },
];

describe("LeaderboardTable", () => {
  it("renders ranks, profile links, avatars and stats", () => {
    render(
      <TooltipProvider>
        <LeaderboardTable entries={ENTRIES} />
      </TooltipProvider>
    );
    const rows = screen.getAllByRole("row");
    expect(rows).toHaveLength(3);
    const first = within(rows[1]!);
    expect(first.getByText("1")).toBeInTheDocument();
    expect(first.getByRole("link", { name: /octocat/ })).toHaveAttribute("href", "https://github.com/octocat");
    expect(rows[1]!.querySelector("img")).toHaveAttribute(
      "src",
      "https://avatars.githubusercontent.com/u/583231?v=4&s=48"
    );
    expect(first.getByText("12")).toBeInTheDocument();
    expect(first.getByText("26h")).toBeInTheDocument();
    expect(first.getByRole("link", { name: /^react/ })).toHaveAttribute("href", "/project/facebook-react");
    expect(first.getByText("unknown-id")).toBeInTheDocument();

    const second = within(rows[2]!);
    expect(second.getByText("—")).toBeInTheDocument();
    expect(rows[2]!.querySelector("img")).toBeNull();
  });
});

describe("Header leaderboard link", () => {
  it("renders a Leaderboard nav item", () => {
    const { container } = render(<Header />);
    expect(within(container).getByRole("link", { name: /^Leaderboard$/ })).toHaveAttribute(
      "href",
      "/leaderboard"
    );
  });
});
