import { livePlannerAdapter } from "./live-adapter";
import { mockPlannerAdapter } from "./mock-adapter";
import type { PlannerApi } from "./types";

export const planner: PlannerApi =
  import.meta.env["VITE_PLANNER_MODE"] === "sample" ? mockPlannerAdapter : livePlannerAdapter;

export * from "./types";
export {
  HEAVY_CARGO_LB,
  RISK_DECISION,
  RISK_LABEL,
  RISK_LEVELS,
  assessRisk,
  riskRank,
} from "./rules";
