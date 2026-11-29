import { vi, describe, it, expect, beforeEach, afterEach } from "vitest";
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { renderWithProviders } from "@/test-utils";
import MePage from "../page";
import { SAVED_USERNAME_KEY, setSavedUsername } from "@/lib/saved-username";
import type { UserProfile } from "@/lib/profile";
import type { NormalizedIssue } from "@/lib/types";

vi.mock("next-view-transitions", () => ({
  Link: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const PROFILE: UserProfile = {
  login: "octocat",
  avatarUrl: "https://avatars.githubusercontent.com/u/1",
  htmlUrl: "https://github.com/octocat",
  publicRepos: 8,
  topLanguages: [{ language: "TypeScript", share: 0.75, repos: 3 }],
  contributions: [
    {
      projectId: "facebook-react",
      projectName: "react",
      merged: 2,
      open: 1,
      closed: 1,
      total: 4,
      lastActivityAt: "2026-05-01T00:00:00Z",
      searchUrl: "https://github.com/search?q=is%3Apr&type=pullrequests",
    },
  ],
  trackedPrs: 4,
  trackedMerged: 2,
  totalPrs: 10,
  prsTruncated: false,
  mergeStatusUnknown: false,
  partial: false,
  partialReasons: [],
  fetchedAt: "2026-06-01T00:00:00Z",
};

const ISSUE: NormalizedIssue = {
  id: "facebook/react#1",
  number: 1,
  title: "Fix hydration warning",
  url: "https://github.com/facebook/react/issues/1",
  repo: "facebook/react",
  project: "facebook-react",
  labels: [],
  languages: ["TypeScript"],
  state: "open",
  comments: 0,
  updatedAt: "2026-05-30T00:00:00Z",
  createdAt: "2026-05-01T00:00:00Z",
  isBeginnerFriendly: false,
  matchedOpenPrs: 0,
  status: "likely_unclaimed",
  readiness: "high",
  isStale: false,
  explanation: "",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function stubFetch(profileResponse: () => Response, issues: NormalizedIssue[] = [ISSUE]) {
  const fn = vi.fn(async (input: string | URL | Request) => {
    const url = String(input);
    if (url.startsWith("/api/profile/")) return profileResponse();
    if (url.startsWith("/api/issues")) return json({ issues });
    return json({}, 404);
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

describe("/me page", () => {
  beforeEach(() => {
    act(() => setSavedUsername(null));
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    act(() => setSavedUsername(null));
  });

  it("shows the username form and privacy note when nothing is saved", () => {
    stubFetch(() => json({ profile: PROFILE }));
    renderWithProviders(<MePage />);
    expect(screen.getByLabelText("GitHub username")).toBeInTheDocument();
    expect(screen.getByText(/Only public GitHub data is used/)).toBeInTheDocument();
  });

  it("rejects invalid usernames client-side without fetching", () => {
    const fetchMock = stubFetch(() => json({ profile: PROFILE }));
    renderWithProviders(<MePage />);
    fireEvent.change(screen.getByLabelText("GitHub username"), { target: { value: "bad--name" } });
    fireEvent.click(screen.getByRole("button", { name: "Show my picks" }));
    expect(screen.getByText(/Enter a valid GitHub username/)).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(localStorage.getItem(SAVED_USERNAME_KEY)).toBeNull();
  });

  it("saves the username, renders profile, dashboard and recommendations, then forgets", async () => {
    const fetchMock = stubFetch(() => json({ profile: PROFILE }));
    renderWithProviders(<MePage />);
    fireEvent.change(screen.getByLabelText("GitHub username"), {
      target: { value: "https://github.com/octocat" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Show my picks" }));
    expect(localStorage.getItem(SAVED_USERNAME_KEY)).toBe("octocat");

    expect(await screen.findByText("@octocat")).toBeInTheDocument();
    expect(screen.getByText("TypeScript")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "react" })).toHaveAttribute("href", "/project/facebook-react");
    expect(screen.getByRole("link", { name: /Your PRs in react/ })).toHaveAttribute(
      "href",
      PROFILE.contributions[0].searchUrl
    );
    expect(await screen.findByText("Fix hydration warning")).toBeInTheDocument();
    expect(screen.getByText(/You've had 2 PRs merged in react/)).toBeInTheDocument();
    expect(fetchMock.mock.calls.map(([u]) => String(u)).filter((u) => u.startsWith("/api/issues")).length).toBeLessThanOrEqual(3);

    fireEvent.click(screen.getByRole("button", { name: "Forget me" }));
    expect(localStorage.getItem(SAVED_USERNAME_KEY)).toBeNull();
    expect(screen.getByLabelText("GitHub username")).toBeInTheDocument();
  });

  it("shows a not-found state", async () => {
    act(() => setSavedUsername("ghost"));
    stubFetch(() => json({ error: "GitHub user not found" }, 404));
    renderWithProviders(<MePage />);
    expect(await screen.findByText(/No GitHub user named/)).toBeInTheDocument();
  });

  it("shows a rate-limited state with retry", async () => {
    act(() => setSavedUsername("octocat"));
    let calls = 0;
    stubFetch(() => {
      calls += 1;
      return calls === 1
        ? json({ error: "GitHub API rate limit reached. Try again later.", rateLimited: true }, 503)
        : json({ profile: PROFILE });
    });
    renderWithProviders(<MePage />);
    expect(await screen.findByText(/rate limit reached/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("@octocat")).toBeInTheDocument();
  });

  it("shows partial-data warning and empty recommendations", async () => {
    act(() => setSavedUsername("octocat"));
    stubFetch(
      () =>
        json({
          profile: {
            ...PROFILE,
            contributions: [],
            partial: true,
            partialReasons: ["search_rate_limited"],
          },
        }),
      []
    );
    renderWithProviders(<MePage />);
    expect(await screen.findByText(/GitHub search is rate-limited right now/)).toBeInTheDocument();
    expect(screen.getByText(/Some GitHub data couldn't be loaded/)).toBeInTheDocument();
    expect(await screen.findByText(/No matching open issues right now/)).toBeInTheDocument();
  });

  it("shows an error when issue requests fail", async () => {
    act(() => setSavedUsername("octocat"));
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request) =>
        String(input).startsWith("/api/profile/")
          ? json({ profile: PROFILE })
          : json({ error: "Data not yet available. Try again later." }, 503)
      )
    );
    renderWithProviders(<MePage />);
    expect(await screen.findByText("Data not yet available. Try again later.")).toBeInTheDocument();
  });

  it("handles network errors loading the profile", async () => {
    act(() => setSavedUsername("octocat"));
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("offline"))));
    renderWithProviders(<MePage />);
    await waitFor(() => expect(screen.getByText(/Network error/)).toBeInTheDocument());
  });
});
