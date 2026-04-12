/** Tunable flight model (map-normalized coords; tweak until paths match your feel). */
export const FLIGHT = {
  startAltitude: 1.0,
  /** Below this altitude we switch from skydive to glide (auto-deploy band in the model). */
  pullAltitude: 0.36,
  /** Treat as on the ground when altitude is at or below this. */
  groundAltitude: 0.02,
  maxTicks: 3000,
  skydiveAltLoss: 0.0075,
  skydiveLat: 0.0038,
  glideAltLoss: 0.0011,
  glideLat: 0.0042,
  /** 2D distance (normalized) to count as landing on the target. */
  landRadius: 0.018,
  /** Samples along the bus segment when searching for feasible jumps. */
  busSamples: 400,
};

/** Multiply normalized map distance by this for an on-map label (cosmetic “meters”). */
export const DISPLAY = {
  metersPerNorm: 12000,
};

export const UI = {
  handleRadiusPx: 12,
  skydiveLineWidth: 3,
  glideLineWidth: 2.5,
  busLineWidth: 4,
  busDash: [14, 10],
  chevronSpacing: 36,
};
