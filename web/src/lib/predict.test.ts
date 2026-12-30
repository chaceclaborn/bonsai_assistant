import { describe, expect, it } from "vitest";
import { fit, type Point } from "@/lib/predict";

/**
 * The regression drives "water on Tuesday morning" advice, so a wrong slope is
 * a wrong watering decision. These pin the maths independently of the database.
 */

const line = (n: number, start: number, slopePerHour: number): Point[] =>
  Array.from({ length: n }, (_, i) => ({ t: i, y: start + slopePerHour * i }));

describe("fit", () => {
  it("recovers an exact slope and intercept", () => {
    const { slope, intercept, r2 } = fit(line(24, 60, -1.5));
    expect(slope).toBeCloseTo(-1.5, 8);
    expect(intercept).toBeCloseTo(60, 8);
    expect(r2).toBeCloseTo(1, 8);
  });

  it("reports a high r-squared for a clean drying curve", () => {
    const pts = line(24, 55, -0.8).map((p, i) => ({ ...p, y: p.y + (i % 2 ? 0.05 : -0.05) }));
    expect(fit(pts).r2).toBeGreaterThan(0.99);
  });

  it("reports a low r-squared for noise, so the caller can refuse to forecast", () => {
    const noisy: Point[] = [12, 48, 31, 5, 44, 19, 50, 2, 37, 26, 41, 8].map((y, t) => ({ t, y }));
    // This is the guard that stops a confident-looking wrong date being shown.
    expect(fit(noisy).r2).toBeLessThan(0.5);
  });

  it("returns zero slope rather than dividing by zero when all timestamps match", () => {
    const degenerate: Point[] = [
      { t: 5, y: 40 },
      { t: 5, y: 42 },
    ];
    expect(fit(degenerate).slope).toBe(0);
    expect(Number.isNaN(fit(degenerate).intercept)).toBe(false);
  });

  it("gives a positive slope for a rising (recently watered) pot", () => {
    expect(fit(line(10, 20, 3)).slope).toBeCloseTo(3, 8);
  });

  it("projects the crossing time correctly for a known curve", () => {
    // 60% now, drying 1.5%/h, threshold 30% -> 20 hours away.
    const { slope, intercept } = fit(line(12, 60, -1.5));
    const dryingRate = -slope;
    const current = slope * 11 + intercept;
    expect((current - 30) / dryingRate).toBeCloseTo(20 - 11, 6);
  });
});
