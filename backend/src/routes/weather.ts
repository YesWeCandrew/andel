// src/routes/weather.ts
import type { FastifyInstance } from 'fastify'
import { getWeather } from '../lib/weather.ts'

export async function weatherRoutes(app: FastifyInstance) {

  // GET /weather — current temperature and conditions in London.
  app.get('/weather', async (request, reply) => {
    try {
      return await getWeather()
    } catch (err) {
      request.log.warn({ err }, 'Failed to fetch weather')
      reply.code(502)
      return { error: 'Weather is unavailable' }
    }
  })
}
