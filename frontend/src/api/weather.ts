import { api } from './client'
import type { Weather } from '../../../shared/weather'

export type { Weather, WeatherCondition } from '../../../shared/weather'

export const weatherApi = {
  current: () => api.get<Weather>('/weather'),
}
