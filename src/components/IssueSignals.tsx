"use client";

import type { NormalizedIssue } from "@/lib/types";
import { Tooltip } from "@/components/ui/Tooltip";
import { formatAssignees } from "@/lib/analysis/wip";

/** "Assigned" pill with a tooltip listing assignees. Renders nothing without assignees. */
export function AssignedBadge({
  wipSignals,
}: {
  wipSignals?: NormalizedIssue["wipSignals"];
}) {
  const who = formatAssignees(wipSignals);
  if (!who) return null;
  return (
    <Tooltip content={`Assigned to ${who} on GitHub; someone may already be working on it`}>
      <span className="text-xs px-2 py-0.5 rounded border font-medium w-fit bg-amber-900/30 text-amber-300 border-amber-800">
        Assigned
        <span className="sr-only"> to {who}</span>
      </span>
    </Tooltip>
  );
}

/** Small monospace chips for detected code areas. Renders nothing when empty. */
export function CodeAreaChips({
  codeAreas,
  className = "",
}: {
  codeAreas?: NormalizedIssue["codeAreas"];
  className?: string;
}) {
  const areas = Array.isArray(codeAreas)
    ? codeAreas.filter((a): a is string => typeof a === "string" && a.length > 0)
    : [];
  if (areas.length === 0) return null;
  return (
    <div
      className={`flex flex-wrap gap-1 min-w-0 ${className}`}
      aria-label="Code areas"
    >
      {areas.map((area) => (
        <Tooltip
          key={area}
          content="Likely code area, guessed from area labels and paths mentioned in the issue"
        >
          <span className="font-mono text-[11px] leading-4 px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-400 border border-zinc-700 truncate max-w-[180px]">
            {area}
          </span>
        </Tooltip>
      ))}
    </div>
  );
}
