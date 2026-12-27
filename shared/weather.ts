// Wire-format contract for the /weather endpoint.
export type WeatherCondition = 'clear' | 'partly-cloudy' | 'cloudy' | 'fog' | 'rain' | 'heavy-rain' | 'snow' | 'thunderstorm'

export interface Weather {
  /** Degrees Celsius, rounded to a whole number. */
  temperature: number
  condition: WeatherCondition
  is_day: boolean
}
