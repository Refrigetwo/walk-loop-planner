export type DistanceRange = {
  minMeters: number;
  maxMeters: number;
};

export function getDistanceRange(targetDistanceKm: number, relaxed: boolean): DistanceRange {
  const targetMeters = targetDistanceKm * 1000;
  const ratio = relaxed ? 0.25 : 0.1;

  return {
    minMeters: Math.round(targetMeters * (1 - ratio)),
    maxMeters: Math.round(targetMeters * (1 + ratio))
  };
}
