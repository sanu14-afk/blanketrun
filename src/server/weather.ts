import type { ShelterEntity, WeatherSnapshotEntity } from '../types/reliefroute.ts';
import { dbStore } from './dynamodbStore.ts';

function weatherCodeToLabel(code: number): string {
  if (code === 0) return 'Clear cold sky';
  if (code <= 3) return 'Overcast & chilly';
  if (code >= 45 && code <= 48) return 'Freezing fog';
  if (code >= 51 && code <= 67) return 'Cold rain / sleet';
  if (code >= 71 && code <= 77) return 'Snowfall';
  if (code >= 80 && code <= 86) return 'Wintry showers';
  if (code >= 95) return 'Winter storm';
  return 'Cold conditions';
}

function seasonalFallbackForLat(shelter: ShelterEntity): Omit<
  WeatherSnapshotEntity,
  'PK' | 'SK' | 'GSI1PK' | 'GSI1SK' | 'entityType' | 'version' | 'createdAt' | 'updatedAt'
> {
  // Deterministic microclimate fallback by Indian shelter latitude if external API is unreachable
  const isHimalayan = shelter.lat >= 30.0;
  const isNorthPlains = shelter.lat >= 24.5 && shelter.lat < 30.0;
  const temp = isHimalayan ? 2.4 : isNorthPlains ? 6.8 : 18.5;
  const feels = Number((temp - 1.8).toFixed(1));
  const coldHours = isHimalayan ? 11 : isNorthPlains ? 8 : 1;
  return {
    shelterId: shelter.shelterId,
    temperatureC: temp,
    feelsLikeC: feels,
    windSpeedKmh: isHimalayan ? 16.5 : 10.2,
    precipitationProb: isHimalayan ? 60 : 20,
    conditionLabel: isHimalayan
      ? 'Himalayan frost & cold mist (Fallback)'
      : isNorthPlains
      ? 'Dense winter fog (Fallback)'
      : 'Mild coastal night (Fallback)',
    coldHoursNext12h: coldHours,
    source: 'regional-fallback',
    fetchedAt: new Date().toISOString(),
  };
}

export async function getWeatherForShelter(
  shelter: ShelterEntity,
  coldThresholdC = 12,
  forceRefresh = false
): Promise<WeatherSnapshotEntity> {
  const existing = dbStore
    .queryByPKPrefix<WeatherSnapshotEntity>(`WEATHER#${shelter.shelterId}`)
    .sort((a, b) => b.fetchedAt.localeCompare(a.fetchedAt))[0];

  if (existing && !forceRefresh) {
    const ageMs = Date.now() - new Date(existing.fetchedAt).getTime();
    if (ageMs < 30 * 60 * 1000) {
      return existing;
    }
  }

  const now = new Date().toISOString();
  let snapshotPayload: Omit<
    WeatherSnapshotEntity,
    'PK' | 'SK' | 'GSI1PK' | 'GSI1SK' | 'entityType' | 'version' | 'createdAt' | 'updatedAt'
  >;

  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${shelter.lat}&longitude=${shelter.lng}&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m&hourly=temperature_2m,precipitation_probability&forecast_hours=12&timezone=auto`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);

    if (!res.ok) {
      throw new Error(`Open-Meteo HTTP ${res.status}`);
    }

    const data = (await res.json()) as {
      current?: {
        temperature_2m?: number;
        apparent_temperature?: number;
        weather_code?: number;
        wind_speed_10m?: number;
      };
      hourly?: {
        temperature_2m?: number[];
        precipitation_probability?: number[];
      };
    };

    const temp = data.current?.temperature_2m ?? 4.5;
    const feels = data.current?.apparent_temperature ?? temp - 2;
    const wind = data.current?.wind_speed_10m ?? 12;
    const code = data.current?.weather_code ?? 3;
    const hourlyTemps = data.hourly?.temperature_2m ?? [];
    const hourlyPrecip = data.hourly?.precipitation_probability ?? [];

    const coldHours = hourlyTemps.length
      ? hourlyTemps.filter((t) => t < coldThresholdC).length
      : temp < coldThresholdC
      ? 8
      : 2;

    const maxPrecip = hourlyPrecip.length ? Math.max(...hourlyPrecip.slice(0, 6)) : 25;

    snapshotPayload = {
      shelterId: shelter.shelterId,
      temperatureC: Number(temp.toFixed(1)),
      feelsLikeC: Number(feels.toFixed(1)),
      windSpeedKmh: Number(wind.toFixed(1)),
      precipitationProb: Math.round(maxPrecip),
      conditionLabel: weatherCodeToLabel(code),
      coldHoursNext12h: coldHours,
      source: 'open-meteo',
      fetchedAt: now,
    };
  } catch {
    snapshotPayload = seasonalFallbackForLat(shelter);
  }

  const record: WeatherSnapshotEntity = {
    PK: `WEATHER#${shelter.shelterId}`,
    SK: `TS#${now}`,
    GSI1PK: 'ENTITY#WEATHER_SNAPSHOT',
    GSI1SK: `${shelter.shelterId}#${now}`,
    entityType: 'WEATHER_SNAPSHOT',
    version: 1,
    createdAt: now,
    updatedAt: now,
    ...snapshotPayload,
  };

  await dbStore.putItem(record);
  return record;
}
