/**
 * 바깥 날씨(기온·습도·바람)를 가져온다. 열쇠 없이 쓸 수 있는 공개 자료를 쓴다.
 * 위치를 거절하면 그냥 "모름" 으로 둔다 — 지어내지 않는다.
 * 밖에서 쓰는 것: loadWeather 하나.
 */

export interface Weather {
  readonly temperatureC: number;
  readonly humidity: number;
  readonly windMs: number;
  readonly label: string;
}

const UNKNOWN_LABEL = '위치 모름';

function askWhere(): Promise<GeolocationCoordinates | null> {
  return new Promise((done) => {
    if (!navigator.geolocation) return done(null);
    navigator.geolocation.getCurrentPosition(
      (spot) => done(spot.coords),
      () => done(null),
      { timeout: 8000, maximumAge: 600000 },
    );
  });
}

/** @returns 날씨. 못 가져오면 null */
export async function loadWeather(): Promise<Weather | null> {
  const where = await askWhere();
  if (!where) return { temperatureC: 0, humidity: 0, windMs: 0, label: UNKNOWN_LABEL };
  try {
    const url =
      `https://api.open-meteo.com/v1/forecast?latitude=${where.latitude.toFixed(3)}` +
      `&longitude=${where.longitude.toFixed(3)}&current=temperature_2m,relative_humidity_2m,wind_speed_10m`;
    const res = await fetch(url);
    if (!res.ok) return null;
    const data = (await res.json()) as {
      current?: { temperature_2m?: number; relative_humidity_2m?: number; wind_speed_10m?: number };
    };
    const now = data.current;
    if (!now) return null;
    const temperatureC = now.temperature_2m ?? 0;
    const humidity = now.relative_humidity_2m ?? 0;
    const windMs = now.wind_speed_10m ?? 0;
    return {
      temperatureC,
      humidity,
      windMs,
      label: `${temperatureC.toFixed(1)}℃ · 습도 ${Math.round(humidity)}% · 바람 ${windMs.toFixed(1)}m/s`,
    };
  } catch {
    return null;
  }
}
