export type DistanceRange = {
  minMeters: number;
  maxMeters: number;
};

export function getDistanceRange(targetDistanceKm: number, relaxed: boolean): DistanceRange {
  const targetMeters = targetDistanceKm * 1000;
  const minRatio = 0.05;
  const maxRatio = 0.25;

  return {
    minMeters: Math.round(targetMeters * (1 - minRatio)),
    maxMeters: Math.round(targetMeters * (1 + maxRatio))
  };
}
