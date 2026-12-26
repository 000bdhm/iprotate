// The backdrop is the real sky over the current exit: where the sun stands there
// right now decides the colours. No imports, so `node --test` can load this file.

const RAD = Math.PI / 180;

export type Point = { lat: number; lon: number };

/** Brings a longitude, or a difference between two, into -180..180. */
export function wrap(lon: number): number {
  return ((((lon + 180) % 360) + 360) % 360) - 180;
}

/** The spot on Earth with the sun straight overhead. Good to about half a degree. */
export function sunPoint(time: number): Point {
  const days = time / 86_400_000 - 10_957.5; // since the J2000 epoch
  const anomaly = (357.529 + 0.98560028 * days) * RAD;
  const ecliptic =
    (280.459 +
      0.98564736 * days +
      1.915 * Math.sin(anomaly) +
      0.02 * Math.sin(2 * anomaly)) *
    RAD;
  const tilt = 23.439 * RAD;
  const ascension = Math.atan2(Math.cos(tilt) * Math.sin(ecliptic), Math.cos(ecliptic));
  const sidereal = 280.46062 + 360.98564737 * days;
  return {
    lat: Math.asin(Math.sin(tilt) * Math.sin(ecliptic)) / RAD,
    lon: wrap(ascension / RAD - sidereal),
  };
}

/** Height of the sun in degrees; below zero it is night. */
export function sunAltitude(at: Point, sun: Point): number {
  return (
    Math.asin(
      Math.sin(at.lat * RAD) * Math.sin(sun.lat * RAD) +
        Math.cos(at.lat * RAD) * Math.cos(sun.lat * RAD) * Math.cos((at.lon - sun.lon) * RAD)
    ) / RAD
  );
}

type Rgb = [number, number, number];

// Sun height, then: top of the sky, middle, horizon, sea.
const STOPS: [number, Rgb, Rgb, Rgb, Rgb][] = [
  [-16, [5, 11, 32], [13, 30, 66], [38, 78, 118], [6, 14, 30]],
  [-7, [11, 27, 64], [38, 76, 126], [190, 116, 98], [11, 23, 46]],
  [0, [24, 60, 112], [96, 140, 164], [242, 166, 108], [17, 40, 66]],
  [10, [27, 84, 146], [116, 172, 196], [246, 212, 162], [12, 42, 74]],
  [35, [24, 104, 184], [82, 160, 216], [196, 230, 244], [8, 44, 84]],
];

export interface SkyTone {
  top: string;
  mid: string;
  low: string;
  sea: string;
}

export function skyTone(altitude: number): SkyTone {
  const clamped = Math.min(STOPS[STOPS.length - 1][0], Math.max(STOPS[0][0], altitude));
  const upper = Math.max(1, STOPS.findIndex(stop => clamped <= stop[0]));
  const a = STOPS[upper - 1];
  const b = STOPS[upper];
  const k = (clamped - a[0]) / (b[0] - a[0]);
  const mix = (band: 1 | 2 | 3 | 4) =>
    `rgb(${a[band].map((value, i) => Math.round(value + (b[band][i] - value) * k)).join(' ')})`;
  return { top: mix(1), mid: mix(2), low: mix(3), sea: mix(4) };
}
