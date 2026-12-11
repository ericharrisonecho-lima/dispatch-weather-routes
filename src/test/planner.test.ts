import { describe, expect, it } from "vitest";

import { formatClock, formatDuration, zonedToUtcIso } from "@/lib/time";
import { PlannerError, assessRisk, type TripRequest } from "@/planner";
import { mockPlannerAdapter as planner } from "@/planner/mock-adapter";

const sampleTrip: TripRequest = {
  origin: "St. Louis, MO",
  destination: "Indianapolis, IN",
  departureAt: zonedToUtcIso("2026-12-11", "08:00", "America/Chicago") ?? "",
  cargoWeightLb: 32_000,
  checkpointSpacingMi: 25,
};

describe("No Travel wind rule", () => {
  const wind = (windMph: number) => ({ windMph, rainInPerHr: 0, snowInPerHr: 0 });

  it("is No Travel for wind 45 to <55 mph with cargo strictly above 30,000 lb", () => {
    expect(assessRisk(wind(45), 30_001).level).toBe("no_travel");
    expect(assessRisk(wind(46), 32_000).level).toBe("no_travel");
    expect(assessRisk(wind(54.9), 32_000).level).toBe("no_travel");
  });

  it("is not No Travel at exactly 30,000 lb or below 45 mph", () => {
    expect(assessRisk(wind(46), 30_000).level).not.toBe("no_travel");
    expect(assessRisk(wind(44.9), 32_000).level).not.toBe("no_travel");
  });
});

describe("sample trip analysis", () => {
  it("ranks B, A, C with the briefing figures", async () => {
    const analysis = await planner.analyzeRoutes(sampleTrip);
    const summary = analysis.routes.map((r) => ({
      id: r.id,
      duration: formatDuration(r.durationMin),
      eta: formatClock(r.arrivalAt, r.arrivalTimeZone),
      severeMiles: r.severeMiles,
      noTravel: r.noTravel,
    }));
    expect(summary).toEqual([
      { id: "B", duration: "5h 20m", eta: "2:20 PM ET", severeMiles: 0, noTravel: false },
      { id: "A", duration: "4h 10m", eta: "1:10 PM ET", severeMiles: 25, noTravel: false },
      { id: "C", duration: "5h 40m", eta: "2:40 PM ET", severeMiles: 0, noTravel: true },
    ]);
  });

  it("puts Route C mile 175 at 10:45 AM CT with 46 mph wind and No Travel", async () => {
    const analysis = await planner.analyzeRoutes(sampleTrip);
    const routeC = analysis.routes.find((r) => r.id === "C");
    const checkpoint = routeC?.checkpoints.find((c) => c.mile === 175);
    expect(checkpoint).toBeDefined();
    if (!checkpoint) return;
    expect(formatClock(checkpoint.arrivalAt, checkpoint.timeZone)).toBe("10:45 AM CT");
    expect(checkpoint.weather).toEqual({ windMph: 46, rainInPerHr: 0.04, snowInPerHr: 0 });
    expect(checkpoint.assessment?.level).toBe("no_travel");
    expect(routeC?.highestRiskCheckpointMile).toBe(175);
  });

  it("spaces checkpoints by the chosen interval", async () => {
    for (const spacing of [10, 25, 50] as const) {
      const analysis = await planner.analyzeRoutes({ ...sampleTrip, checkpointSpacingMi: spacing });
      const miles = analysis.routes[0]?.checkpoints.map((c) => c.mile) ?? [];
      expect(miles[0]).toBe(spacing);
      expect(miles.every((mile) => mile % spacing === 0)).toBe(true);
    }
  });

  it("rejects cities outside the sample corridor with a useful message", async () => {
    await expect(
      planner.analyzeRoutes({ ...sampleTrip, destination: "Chicago, IL" }),
    ).rejects.toThrow(PlannerError);
    await expect(
      planner.analyzeRoutes({ ...sampleTrip, destination: "Chicago, IL" }),
    ).rejects.toThrow(/Sample mode only covers St\. Louis, MO to Indianapolis, IN/);
  });

  it("gives every corridor cell a level for hours 0 to 48", async () => {
    const corridor = await planner.getCorridorWeather(sampleTrip);
    expect(corridor.maxHour).toBe(48);
    expect(corridor.cells.length).toBeGreaterThan(20);
    expect(corridor.cells.every((cell) => cell.hourly.length === 49)).toBe(true);
  });
});
