import { describe, it, expect, beforeEach, vi } from "vitest";
import { fireEvent, within, act } from "@testing-library/react";
import { renderWithProviders } from "@/test-utils";
import { WatchButton } from "../WatchButton";
import { WatchlistNavLink } from "../WatchlistNavLink";
import { IssueCard } from "../IssueCard";
import {
  WATCHLIST_STORAGE_KEY,
  addItem,
  applyCheckResults,
  parseWatchlist,
  watchlistStore,
} from "@/lib/watchlist";
import type { NormalizedIssue } from "@/lib/types";

vi.mock("next-view-transitions", () => ({
  Link: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const mockIssue: NormalizedIssue = {
  id: "owner/repo#123",
  number: 123,
  title: "Fix the bug",
  url: "https://github.com/owner/repo/issues/123",
  repo: "owner/repo",
  project: "tanstack",
  labels: [],
  languages: [],
  state: "open",
  comments: 5,
  updatedAt: "2024-01-15T10:00:00Z",
  createdAt: "2024-01-10T08:00:00Z",
  isBeginnerFriendly: false,
  matchedOpenPrs: 0,
  status: "likely_unclaimed",
  readiness: "high",
  isStale: false,
  explanation: "",
};

beforeEach(() => {
  localStorage.clear();
  watchlistStore._reset();
});

describe("WatchButton", () => {
  it("toggles aria-pressed and persists to localStorage", () => {
    const { container } = renderWithProviders(<WatchButton issue={mockIssue} />);
    const btn = within(container).getByRole("button", { name: "Watch #123" });
    expect(btn).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(btn);
    const pressed = within(container).getByRole("button", { name: /Remove #123/ });
    expect(pressed).toHaveAttribute("aria-pressed", "true");
    expect(parseWatchlist(localStorage.getItem(WATCHLIST_STORAGE_KEY)).items[0].id).toBe("owner/repo#123");
    fireEvent.click(pressed);
    expect(parseWatchlist(localStorage.getItem(WATCHLIST_STORAGE_KEY)).items).toHaveLength(0);
  });

  it("is shown on the full IssueCard", () => {
    const { container } = renderWithProviders(<IssueCard issue={mockIssue} />);
    expect(within(container).getByRole("button", { name: "Watch #123" })).toBeInTheDocument();
  });

  it("works with cached issues missing optional fields", () => {
    const partial = { ...mockIssue, labels: undefined } as unknown as NormalizedIssue;
    const { container } = renderWithProviders(<WatchButton issue={partial} />);
    fireEvent.click(within(container).getByRole("button"));
    expect(watchlistStore.getSnapshot().items).toHaveLength(1);
  });
});

describe("WatchlistNavLink", () => {
  it("links to /watchlist with no badge when nothing is unseen", () => {
    const { container } = renderWithProviders(<WatchlistNavLink active={false} />);
    const link = within(container).getByRole("link", { name: "Watchlist" });
    expect(link).toHaveAttribute("href", "/watchlist");
  });

  it("shows the unseen count", () => {
    const { container } = renderWithProviders(<WatchlistNavLink active />);
    act(() => {
      watchlistStore.update((s) => addItem(s, mockIssue, "2024-01-15T10:00:00Z"));
      watchlistStore.update((s) =>
        applyCheckResults(
          s,
          new Map([[mockIssue.id, { kind: "found", issue: { ...mockIssue, comments: 7 } }]]),
          "2024-01-16T00:00:00Z"
        )
      );
    });
    expect(within(container).getByRole("link", { name: "Watchlist, 1 with updates" })).toBeInTheDocument();
    expect(within(container).getByText("1")).toBeInTheDocument();
  });
});
