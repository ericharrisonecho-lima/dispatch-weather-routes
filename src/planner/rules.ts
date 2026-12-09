import type { RiskAssessment, RiskFactor, RiskLevel, WeatherReading } from "./types";

export const RISK_LEVELS: readonly RiskLevel[] = ["low", "moderate", "high", "severe", "no_travel"];

export const RISK_LABEL: Record<RiskLevel, string> = {
  low: "Low",
  moderate: "Moderate",
  high: "High",
  severe: "Severe",
  no_travel: "No Travel",
};

export const RISK_DECISION: Record<RiskLevel, string> = {
  low: "Proceed as planned.",
  moderate: "Proceed with caution and keep monitoring conditions.",
  high: "Reduce speed and increase following distance.",
  severe: "Delay or reroute; dispatcher approval required to continue.",
  no_travel: "Do not travel this segment. Hold at the last safe stop.",
};

/** Cargo strictly above this weight turns 45 to <55 mph sustained wind into No Travel. */
export const HEAVY_CARGO_LB = 30_000;

export function riskRank(level: RiskLevel): number {
  return RISK_LEVELS.indexOf(level);
}

interface Finding {
  level: RiskLevel;
  factor: RiskFactor;
  reason: string;
}

function windFinding(windMph: number, cargoWeightLb: number): Finding {
  if (windMph >= 55) {
    return {
      level: "no_travel",
      factor: "wind",
      reason: "Sustained wind of 55 mph or more is No Travel for any load.",
    };
  }
  if (windMph >= 45) {
    return cargoWeightLb > HEAVY_CARGO_LB
      ? {
          level: "no_travel",
          factor: "wind",
          reason: "Sustained wind 45 to <55 mph with cargo above 30,000 lb triggers No Travel.",
        }
      : {
          level: "severe",
          factor: "wind",
          reason: "Sustained wind 45 to <55 mph with cargo at or below 30,000 lb is Severe.",
        };
  }
  if (windMph >= 30)
    return { level: "high", factor: "wind", reason: "Sustained wind 30 to <45 mph is High." };
  if (windMph >= 20)
    return { level: "moderate", factor: "wind", reason: "Sustained wind 20 to <30 mph is Moderate." };
  return { level: "low", factor: "none", reason: "Wind, rain and snow are all within normal limits." };
}

function snowFinding(snowInPerHr: number): Finding | null {
  if (snowInPerHr >= 1)
    return { level: "severe", factor: "snow", reason: "Snowfall of 1 in/hr or more is Severe." };
  if (snowInPerHr >= 0.5)
    return { level: "high", factor: "snow", reason: "Snowfall 0.5 to <1 in/hr is High." };
  if (snowInPerHr > 0)
    return { level: "moderate", factor: "snow", reason: "Snowfall under 0.5 in/hr is Moderate." };
  return null;
}

function rainFinding(rainInPerHr: number): Finding | null {
  if (rainInPerHr >= 0.5)
    return { level: "severe", factor: "rain", reason: "Rain of 0.5 in/hr or more is Severe." };
  if (rainInPerHr >= 0.3)
    return { level: "high", factor: "rain", reason: "Rain 0.3 to <0.5 in/hr is High." };
  if (rainInPerHr >= 0.1)
    return { level: "moderate", factor: "rain", reason: "Rain 0.1 to <0.3 in/hr is Moderate." };
  return null;
}

/** Deterministic travel decision for one weather reading and cargo weight. */
export function assessRisk(weather: WeatherReading, cargoWeightLb: number): RiskAssessment {
  let worst = windFinding(weather.windMph, cargoWeightLb);
  for (const finding of [snowFinding(weather.snowInPerHr), rainFinding(weather.rainInPerHr)]) {
    if (finding && riskRank(finding.level) > riskRank(worst.level)) worst = finding;
  }
  return { ...worst, decision: RISK_DECISION[worst.level] };
}
