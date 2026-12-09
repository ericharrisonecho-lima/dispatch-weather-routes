import { X } from "lucide-react";

import { cn } from "@/lib/utils";
import { RISK_LABEL, type RiskLevel } from "@/planner";

export const RISK_SWATCH: Record<RiskLevel, string> = {
  low: "bg-risk-low",
  moderate: "bg-risk-moderate",
  high: "bg-risk-high",
  severe: "bg-risk-severe",
  no_travel: "bg-no-travel",
};

/** Colored dot for a level; No Travel is always the maroon X. */
export function RiskMark({ level, className }: { level: RiskLevel; className?: string | undefined }) {
  if (level === "no_travel") {
    return (
      <X aria-hidden className={cn("size-4 shrink-0 text-no-travel", className)} strokeWidth={3.25} />
    );
  }
  return (
    <span aria-hidden className={cn("size-2.5 shrink-0 rounded-full", RISK_SWATCH[level], className)} />
  );
}

export function RiskBadge({ level, className }: { level: RiskLevel; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-semibold whitespace-nowrap",
        level === "no_travel"
          ? "border-no-travel/25 bg-no-travel-soft text-no-travel"
          : "border-border bg-card text-foreground",
        className,
      )}
    >
      <RiskMark level={level} className={level === "no_travel" ? "size-3.5" : undefined} />
      {RISK_LABEL[level]}
    </span>
  );
}

/** Square lettered badge that names a route, on cards and on the map. */
export function RouteBadge({ id, active, className }: { id: string; active?: boolean; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "inline-flex size-6 shrink-0 items-center justify-center rounded-md border text-xs font-bold",
        active
          ? "border-primary bg-primary text-primary-foreground"
          : "border-input bg-card text-foreground",
        className,
      )}
    >
      {id}
    </span>
  );
}
