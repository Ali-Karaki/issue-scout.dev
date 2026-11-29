"use client";

import { useState, type FormEvent } from "react";
import { Link } from "next-view-transitions";
import { LoadingSpinner } from "@/components/LoadingSpinner";
import {
  ContributionDashboard,
  ProfileHeader,
  RecommendationList,
  TopLanguages,
} from "@/components/personalize/ProfilePanels";
import {
  useProfile,
  useRecommendations,
  useSavedUsername,
} from "@/hooks/use-personalization";
import { isValidGitHubUsername, normalizeUsernameInput } from "@/lib/profile";

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-10">
      <h2 className="text-xl font-semibold text-white mb-4">{title}</h2>
      {children}
    </section>
  );
}

function RetryButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="mt-3 min-h-[44px] sm:min-h-0 px-3 py-1.5 rounded-lg text-sm font-medium bg-amber-600 hover:bg-amber-500 text-zinc-900 transition-colors"
    >
      Retry
    </button>
  );
}

function Notice({ tone, children }: { tone: "error" | "warn" | "info"; children: React.ReactNode }) {
  const styles = {
    error: "border-red-800 bg-red-950/30 text-red-300",
    warn: "border-amber-800 bg-amber-950/30 text-amber-300",
    info: "border-zinc-700 bg-zinc-800/30 text-zinc-300",
  }[tone];
  return (
    <div role={tone === "info" ? undefined : "alert"} className={`rounded-xl border p-4 text-sm ${styles}`}>
      {children}
    </div>
  );
}

function UsernameForm({ onSubmit }: { onSubmit: (username: string) => void }) {
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const u = normalizeUsernameInput(value);
    if (!isValidGitHubUsername(u)) {
      setError("Enter a valid GitHub username (letters, numbers and single hyphens, up to 39 characters).");
      return;
    }
    setError(null);
    onSubmit(u);
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col sm:flex-row gap-2" noValidate>
      <label htmlFor="gh-username" className="sr-only">
        GitHub username
      </label>
      <input
        id="gh-username"
        type="text"
        autoComplete="username"
        autoCapitalize="none"
        spellCheck={false}
        placeholder="GitHub username, e.g. octocat"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? "gh-username-error" : undefined}
        className="flex-1 min-h-[44px] sm:min-h-0 px-3 py-2 rounded-lg bg-zinc-800 border border-zinc-600 text-zinc-200 text-sm placeholder-zinc-500 focus:outline-none focus:border-amber-600"
      />
      <button
        type="submit"
        className="min-h-[44px] sm:min-h-0 px-4 py-2 rounded-lg text-sm font-medium bg-amber-600 hover:bg-amber-500 text-zinc-900 transition-colors"
      >
        Show my picks
      </button>
      {error && (
        <p id="gh-username-error" className="text-sm text-red-400 sm:basis-full sm:order-last">
          {error}
        </p>
      )}
    </form>
  );
}

export default function MePage() {
  const { username, save, forget } = useSavedUsername();
  const { state: profileState, retry: retryProfile } = useProfile(username);
  const profile = profileState.status === "ok" ? profileState.profile : null;
  const { state: recState, retry: retryRecs } = useRecommendations(profile);

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-12">
      <h1 className="text-3xl font-semibold tracking-tight text-white mb-2">For you</h1>
      <p className="text-zinc-400 mb-6">
        Issue picks based on the languages you use and the tracked projects you&apos;ve
        contributed to. No sign-in, just a GitHub username.
      </p>

      {!username && <UsernameForm onSubmit={save} />}

      <p className="text-xs text-zinc-500 mt-3">
        Only public GitHub data is used (profile, public repos, public pull requests). Your
        username is kept in this browser only; the server keeps nothing but an aggregated
        summary in its cache for up to 24 hours.
      </p>

      {username && profileState.status === "loading" && (
        <LoadingSpinner message={`Loading @${username}'s public GitHub activity...`} />
      )}

      {username && profileState.status === "not_found" && (
        <div className="mt-6">
          <Notice tone="error">
            No GitHub user named <span className="font-mono">@{username}</span>.
          </Notice>
          <button
            type="button"
            onClick={forget}
            className="mt-3 text-sm text-amber-500 hover:text-amber-400"
          >
            Try another username
          </button>
        </div>
      )}

      {username && profileState.status === "invalid" && (
        <div className="mt-6">
          <Notice tone="error">That doesn&apos;t look like a valid GitHub username.</Notice>
          <button type="button" onClick={forget} className="mt-3 text-sm text-amber-500 hover:text-amber-400">
            Try another username
          </button>
        </div>
      )}

      {username &&
        (profileState.status === "rate_limited" || profileState.status === "error") && (
          <div className="mt-6">
            <Notice tone={profileState.status === "rate_limited" ? "warn" : "error"}>
              {profileState.message}
            </Notice>
            <div className="flex gap-4 items-center">
              <RetryButton onClick={retryProfile} />
              <button type="button" onClick={forget} className="mt-3 text-sm text-zinc-400 hover:text-zinc-200">
                Use another username
              </button>
            </div>
          </div>
        )}

      {profile && (
        <>
          <div className="mt-6">
            <ProfileHeader profile={profile} onForget={forget} />
          </div>

          {profile.partial && (
            <div className="mt-4">
              <Notice tone="warn">
                Some GitHub data couldn&apos;t be loaded
                {profile.partialReasons.includes("search_rate_limited")
                  ? " because GitHub search is rate-limited"
                  : ""}
                . Results below may be less personal than usual.
              </Notice>
            </div>
          )}

          <Section title="Top languages">
            <TopLanguages profile={profile} />
          </Section>

          <Section title="Your contributions to tracked projects">
            <ContributionDashboard profile={profile} />
          </Section>

          <Section title="Recommended issues">
            {recState.status === "loading" && <LoadingSpinner message="Finding issues for you..." />}
            {recState.status === "error" && (
              <>
                <Notice tone="error">{recState.message}</Notice>
                <RetryButton onClick={retryRecs} />
              </>
            )}
            {recState.status === "ok" &&
              (recState.recommendations.length ? (
                <RecommendationList recommendations={recState.recommendations} />
              ) : (
                <Notice tone="info">
                  No matching open issues right now. Try{" "}
                  <Link href="/issues" className="text-amber-500 hover:text-amber-400">
                    browsing all issues
                  </Link>{" "}
                  instead.
                </Notice>
              ))}
          </Section>
        </>
      )}
    </div>
  );
}
