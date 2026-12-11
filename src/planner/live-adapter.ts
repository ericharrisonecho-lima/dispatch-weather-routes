import {
  PlannerError,
  type CorridorWeather,
  type PlannerApi,
  type RouteAnalysis,
  type TripRequest,
} from "./types";

const apiUrl = (
  import.meta.env["VITE_PLANNER_API_URL"] || "https://spotter-dispatch-api.onrender.com"
).replace(/\/$/, "");

async function post<T>(path: string, trip: TripRequest): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${apiUrl}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(trip),
      signal: AbortSignal.timeout(65_000),
    });
  } catch {
    throw new PlannerError(
      "unavailable",
      "The Dispatch API could not be reached. Try again shortly.",
    );
  }
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) {
    const code =
      data?.code === "invalid_trip" ||
      data?.code === "unsupported_location" ||
      data?.code === "ambiguous_location"
        ? data.code
        : "unavailable";
    throw new PlannerError(
      code,
      data?.message ?? "The Dispatch API did not return a result. Try again shortly.",
      code === "ambiguous_location" &&
        (data.field === "origin" || data.field === "destination") &&
        Array.isArray(data.choices) &&
        data.choices.every((choice: unknown) => typeof choice === "string")
        ? { field: data.field, choices: data.choices }
        : undefined,
    );
  }
  return data as T;
}

export const livePlannerAdapter: PlannerApi = {
  mode: "live",
  getRoadOptions: (trip) => post<RouteAnalysis>("/api/route-options/", trip),
  analyzeRoutes: (trip) => post<RouteAnalysis>("/api/route-analyses/", trip),
  getCorridorWeather: (trip) => post<CorridorWeather>("/api/corridor-weather/", trip),
};
