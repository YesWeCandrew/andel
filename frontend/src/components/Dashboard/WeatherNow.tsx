import { useEffect, useState } from 'react'
import type { ComponentType, SVGProps } from 'react'
import { Cloud, CloudSunny, Fog, HalfMoon, HeavyRain, Rain, SnowFlake, SunLight, Thunderstorm } from 'iconoir-react'
import { weatherApi } from '../../api/weather'
import type { Weather, WeatherCondition } from '../../api/weather'
import styles from './WeatherNow.module.css'

const REFRESH_MS = 15 * 60 * 1000

const CONDITIONS: Record<WeatherCondition, { label: string; icon: ComponentType<SVGProps<SVGSVGElement>> }> = {
  clear: { label: 'Clear', icon: SunLight },
  'partly-cloudy': { label: 'Partly cloudy', icon: CloudSunny },
  cloudy: { label: 'Cloudy', icon: Cloud },
  fog: { label: 'Foggy', icon: Fog },
  rain: { label: 'Rain', icon: Rain },
  'heavy-rain': { label: 'Heavy rain', icon: HeavyRain },
  snow: { label: 'Snow', icon: SnowFlake },
  thunderstorm: { label: 'Thunderstorm', icon: Thunderstorm },
}

/** London's current temperature and conditions. Shows nothing if they can't be fetched. */
export function WeatherNow() {
  const [weather, setWeather] = useState<Weather | null>(null)

  useEffect(() => {
    let cancelled = false
    const load = () =>
      weatherApi
        .current()
        .then((next) => !cancelled && setWeather(next))
        .catch(() => !cancelled && setWeather(null))
    load()
    const id = setInterval(load, REFRESH_MS)
    return () => {
      cancelled = true
      clearInterval(id)
    }
  }, [])

  if (!weather) return null

  const { label, icon } = CONDITIONS[weather.condition]
  const Icon = weather.condition === 'clear' && !weather.is_day ? HalfMoon : icon

  return (
    <div className={styles.weather} title={`${label} in London (Open-Meteo)`}>
      <Icon width={26} height={26} strokeWidth={1.7} className={styles.icon} role="img" aria-label={label} />
      <span>{weather.temperature}°C</span>
    </div>
  )
}
