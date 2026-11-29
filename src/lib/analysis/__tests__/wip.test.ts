import { describe, it, expect } from "vitest";
import {
  computeWipSignals,
  describeWipSignals,
  extractAssignees,
  formatAssignees,
  hasAuthorClaim,
  hasWipSignal,
  MAX_STORED_ASSIGNEES,
  totalAssignees,
} from "../wip";

describe("extractAssignees", () => {
  it("returns [] when no assignee fields", () => {
    expect(extractAssignees({})).toEqual([]);
    expect(extractAssignees({ assignees: null, assignee: null })).toEqual([]);
  });

  it("reads assignees in API order", () => {
    expect(
      extractAssignees({ assignees: [{ login: "alice" }, { login: "bob" }] })
    ).toEqual(["alice", "bob"]);
  });

  it("falls back to the singular assignee field", () => {
    expect(extractAssignees({ assignee: { login: "carol" } })).toEqual([
      "carol",
    ]);
  });

  it("dedupes assignee duplicated in both fields (case-insensitive)", () => {
    expect(
      extractAssignees({
        assignees: [{ login: "Alice" }],
        assignee: { login: "alice" },
      })
    ).toEqual(["Alice"]);
  });

  it("drops malformed entries and invalid logins", () => {
    expect(
      extractAssignees({
        assignees: [
          null,
          "alice",
          { login: 42 },
          {},
          { login: "" },
          { login: "has space" },
          { login: "-leadinghyphen" },
          { login: "<script>" },
          { login: "a".repeat(40) },
          { login: "ok-user" },
        ],
      })
    ).toEqual(["ok-user"]);
  });

  it("accepts bot logins", () => {
    expect(
      extractAssignees({ assignees: [{ login: "copilot-swe-agent[bot]" }] })
    ).toEqual(["copilot-swe-agent[bot]"]);
  });

  it("ignores a non-array assignees value", () => {
    expect(extractAssignees({ assignees: { login: "alice" } })).toEqual([]);
  });
});

describe("hasAuthorClaim", () => {
  it.each([
    "I'm working on a fix for this.",
    "I am working on this",
    "I’m currently working on a PR",
    "I'll submit a PR shortly",
    "I will open a pull request this week.",
    "I have already started working on this",
    "PR incoming",
    "- [x] I will submit a PR",
  ])("detects claim: %s", (body) => {
    expect(hasAuthorClaim(`Some description.\n\n${body}`)).toBe(true);
  });

  it.each([
    ["empty", ""],
    ["unrelated prose", "The button is broken when clicking twice."],
    ["offer, not claim", "I'm willing to submit a PR if someone points me in the right direction"],
    ["would like", "I would like to work on this"],
    ["unchecked template box", "- [ ] I will submit a PR"],
    ["question", "Will I submit a PR?"],
    ["question 2", "Is anyone working on this? I'm working on this?"],
    ["quoted", "> I'm working on a fix\nThat was said in another issue."],
    ["in code block", "```\nI'm working on a fix\n```"],
    ["in inline code", "Log says `I'm working on a fix`"],
    ["in HTML comment", "<!-- Say: I'll submit a PR -->"],
    ["someone else", "They are working on a fix in another repo."],
  ])("ignores %s", (_name, body) => {
    expect(hasAuthorClaim(body)).toBe(false);
  });

  it("handles non-string bodies", () => {
    expect(hasAuthorClaim(null)).toBe(false);
    expect(hasAuthorClaim(undefined)).toBe(false);
    expect(hasAuthorClaim(123)).toBe(false);
  });

  it("only scans the start of very long bodies", () => {
    const body = "x".repeat(25_000) + "\nI'm working on a fix";
    expect(hasAuthorClaim(body)).toBe(false);
  });
});

describe("computeWipSignals", () => {
  it("returns undefined when there are no signals", () => {
    expect(computeWipSignals({})).toBeUndefined();
    expect(computeWipSignals({ assignees: [], body: "Bug report" })).toBeUndefined();
  });

  it("caps stored assignees and records the total", () => {
    const assignees = ["a1", "a2", "a3", "a4", "a5"].map((login) => ({ login }));
    const s = computeWipSignals({ assignees });
    expect(s?.assignees).toHaveLength(MAX_STORED_ASSIGNEES);
    expect(s?.assignees).toEqual(["a1", "a2", "a3"]);
    expect(s?.assigneeCount).toBe(5);
  });

  it("omits assigneeCount when within cap", () => {
    const s = computeWipSignals({ assignees: [{ login: "a" }] });
    expect(s).toEqual({ assignees: ["a"] });
  });

  it("records author claim without assignees", () => {
    expect(computeWipSignals({ body: "I'll send a PR" })).toEqual({
      assignees: [],
      authorClaim: true,
    });
  });
});

describe("hasWipSignal / formatting", () => {
  it("is false for missing or empty signals", () => {
    expect(hasWipSignal(undefined)).toBe(false);
    expect(hasWipSignal(null)).toBe(false);
    expect(hasWipSignal({ assignees: [] })).toBe(false);
  });

  it("is true for assignees or author claim", () => {
    expect(hasWipSignal({ assignees: ["a"] })).toBe(true);
    expect(hasWipSignal({ assignees: [], authorClaim: true })).toBe(true);
  });

  it("tolerates malformed cached signals", () => {
    const bad = { assignees: "alice" } as unknown as { assignees: string[] };
    expect(hasWipSignal(bad)).toBe(false);
    expect(formatAssignees(bad)).toBe("");
    expect(totalAssignees(bad)).toBe(0);
    expect(describeWipSignals(bad)).toEqual([]);
  });

  it("formats assignees with overflow", () => {
    expect(formatAssignees({ assignees: ["a", "b", "c"], assigneeCount: 5 })).toBe(
      "@a, @b, @c and 2 more"
    );
    expect(formatAssignees({ assignees: ["a"] })).toBe("@a");
    expect(totalAssignees({ assignees: ["a", "b"] })).toBe(2);
  });

  it("describes signals", () => {
    expect(describeWipSignals(undefined)).toEqual([]);
    expect(describeWipSignals({ assignees: ["x"], authorClaim: true })).toEqual([
      "Assigned to @x",
      "Author says they are working on it",
    ]);
  });
});
