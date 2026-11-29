import { describe, it, expect, beforeEach, vi } from "vitest";
import { fireEvent, within, act, waitFor } from "@testing-library/react";
import { renderWithProviders } from "@/test-utils";
import { WatchlistView } from "../watchlist/WatchlistView";
import { addItem, applyCheckResults, watchlistStore, type CheckResult } from "@/lib/watchlist";
import type { NormalizedIssue } from "@/lib/types";

vi.mock("next-view-transitions", () => ({
  Link: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

function issue(n: number, over: Partial<NormalizedIssue> = {}): NormalizedIssue {
  return {
    id: `owner/repo#${n}`,
    number: n,
    title: `Issue ${n}`,
    url: `https://github.com/owner/repo/issues/${n}`,
    repo: "owner/repo",
    project: "tanstack",
    labels: [],
    languages: [],
    state: "open",
    comments: 1,
    updatedAt: "2026-01-01T00:00:00Z",
    createdAt: "2026-01-01T00:00:00Z",
    isBeginnerFriendly: false,
    matchedOpenPrs: 0,
    status: "likely_unclaimed",
    readiness: "high",
    isStale: false,
    explanation: "",
    ...over,
  };
}

beforeEach(() => {
  localStorage.clear();
  watchlistStore._reset();
});

function seed() {
  watchlistStore.update((s) => addItem(addItem(s, issue(1), "2026-01-01T00:00:00Z"), issue(2), "2026-01-01T00:00:00Z"));
  const results = new Map<string, CheckResult>([
    ["owner/repo#1", { kind: "found", issue: issue(1, { comments: 3, status: "possible_wip", updatedAt: "2026-01-02T00:00:00Z" }) }],
    ["owner/repo#2", { kind: "gone" }],
  ]);
  watchlistStore.update((s) => applyCheckResults(s, results, "2026-01-02T00:00:00Z"));
}

describe("WatchlistView", () => {
  it("shows the empty state", () => {
    const { container } = renderWithProviders(<WatchlistView />);
    expect(within(container).getByText("No watched issues yet.")).toBeInTheDocument();
    expect(within(container).getByRole("link", { name: "Browse issues" })).toHaveAttribute("href", "/issues");
  });

  it("lists changes since last seen and marks seen / removes", () => {
    seed();
    const { container } = renderWithProviders(<WatchlistView />);
    const c = within(container);
    expect(c.getByText("+2 new comments")).toBeInTheDocument();
    expect(c.getByText("Unclaimed → Possibly active (may be claimed)")).toBeInTheDocument();
    expect(c.getByText("No longer listed (closed or dropped from data)")).toBeInTheDocument();
    expect(c.getAllByRole("button", { name: "Mark as seen" })).toHaveLength(2);

    fireEvent.click(c.getAllByRole("button", { name: "Mark as seen" })[0]);
    expect(c.getAllByRole("button", { name: "Mark as seen" })).toHaveLength(1);

    fireEvent.click(c.getByRole("button", { name: "Mark all seen" }));
    expect(c.queryByRole("button", { name: "Mark as seen" })).not.toBeInTheDocument();

    fireEvent.click(c.getByRole("button", { name: "Remove owner/repo#2 from watchlist" }));
    expect(watchlistStore.getSnapshot().items.map((i) => i.id)).toEqual(["owner/repo#1"]);
  });

  it("reports an invalid import file", async () => {
    const { container } = renderWithProviders(<WatchlistView />);
    const input = within(container).getByLabelText("Import watchlist file") as HTMLInputElement;
    const file = new File(["not json"], "w.json", { type: "application/json" });
    await act(async () => {
      fireEvent.change(input, { target: { files: [file] } });
    });
    await waitFor(() => expect(within(container).getByRole("alert")).toHaveTextContent("File is not valid JSON."));
  });

  it("does not prompt for notifications on render", () => {
    const requestPermission = vi.fn();
    vi.stubGlobal("Notification", Object.assign(vi.fn(), { permission: "default", requestPermission }));
    const { container } = renderWithProviders(<WatchlistView />);
    expect(within(container).getByRole("button", { name: "Enable notifications" })).toBeInTheDocument();
    expect(requestPermission).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
