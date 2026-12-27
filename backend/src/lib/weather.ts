// src/lib/weather.ts
//
// Current weather in London from Open-Meteo (https://open-meteo.com), which is
// free for personal use and needs no API key.
import type { Weather, WeatherCondition } from '../../../shared/weather.ts'

const URL = 'https://api.open-meteo.com/v1/forecast?latitude=51.5074&longitude=-0.1278&current=temperature_2m,weather_code,is_day'
const FRESH_MS = 10 * 60 * 1000
// Older than this and it's better to show nothing than the wrong weather.
const USABLE_MS = 2 * 60 * 60 * 1000
const TIMEOUT_MS = 8000

/** Groups the WMO weather codes Open-Meteo uses into the conditions the app has icons for. */
export function toCondition(code: number): WeatherCondition {
  if (code <= 1) return 'clear'
  if (code === 2) return 'partly-cloudy'
  if (code === 3) return 'cloudy'
  if (code === 45 || code === 48) return 'fog'
  if (code >= 95) return 'thunderstorm'
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow'
  if (code === 65 || code === 67 || code === 82) return 'heavy-rain'
  return 'rain'
}

let cached: { weather: Weather; fetchedAt: number } | null = null

/** The current weather, cached so that every open dashboard shares one request. */
export async function getWeather(): Promise<Weather> {
  if (cached && Date.now() - cached.fetchedAt < FRESH_MS) return cached.weather

  try {
    const response = await fetch(URL, { signal: AbortSignal.timeout(TIMEOUT_MS) })
    if (!response.ok) throw new Error(`Open-Meteo responded with ${response.status}`)
    const { current } = await response.json() as { current?: { temperature_2m?: unknown; weather_code?: unknown; is_day?: unknown } }
    if (typeof current?.temperature_2m !== 'number' || typeof current.weather_code !== 'number') {
      throw new Error('Open-Meteo sent an unexpected reply')
    }
    const weather: Weather = {
      // `+ 0` turns -0 into 0.
      temperature: Math.round(current.temperature_2m) + 0,
      condition: toCondition(current.weather_code),
      is_day: current.is_day !== 0,
    }
    cached = { weather, fetchedAt: Date.now() }
    return weather
  } catch (err) {
    if (cached && Date.now() - cached.fetchedAt < USABLE_MS) return cached.weather
    throw err
  }
}
