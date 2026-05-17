export type DistanceRange = {
  minMeters: number;
  maxMeters: number;
};

export function getDistanceRange(targetDistanceKm: number, relaxed: boolean): DistanceRange {
  const targetMeters = targetDistanceKm * 1000;
  const minRatio = 0.05;
  const maxRatio = getMaxRatio(targetDistanceKm);

  return {
    minMeters: Math.round(targetMeters * (1 - minRatio)),
    maxMeters: Math.round(targetMeters * (1 + maxRatio))
  };
}

function getMaxRatio(targetDistanceKm: number) {
  if (targetDistanceKm > 12) {
    return 0.1;
  }

  if (targetDistanceKm > 5) {
    return 0.15;
  }

  return 0.25;
}
