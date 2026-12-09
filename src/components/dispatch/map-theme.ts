import type { RiskLevel } from "@/planner";

/**
 * The map draws on a WebGL canvas, which can't read CSS variables, so these hex
 * values mirror the tokens in src/styles.css (--primary, --risk-*, --no-travel).
 */
export const MAP_COLORS = {
  routeSelected: "#1f49c4",
  routeIdle: "#8791a1",
  routeCasing: "#ffffff",
  land: "#f7f3e8",
  water: "#a9cdf1",
  river: "#8dbbe9",
  park: "#e2edd6",
  label: "#33373d",
} as const;

export const RISK_HEX: Record<RiskLevel, string> = {
  low: "#58b47b",
  moderate: "#e6c33c",
  high: "#ed8f3b",
  severe: "#d93c34",
  no_travel: "#741631",
};
