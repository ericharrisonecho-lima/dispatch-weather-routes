/**
 * Planner module: the single place the app reaches for routing and weather data.
 *
 * To connect a real backend (for example a Django REST API), write an adapter
 * that implements PlannerApi - e.g. POST /api/route-analyses/ for analyzeRoutes
 * and POST /api/corridor-weather/ for getCorridorWeather, each taking a
 * TripRequest body and returning the types in ./types - and assign it to
 * `planner` below. No component imports fixtures or the mock adapter directly.
 */
import { mockPlannerAdapter } from "./mock-adapter";
import type { PlannerApi } from "./types";

export const planner: PlannerApi = mockPlannerAdapter;

export * from "./types";
export { HEAVY_CARGO_LB, RISK_DECISION, RISK_LABEL, RISK_LEVELS, assessRisk, riskRank } from "./rules";
