// src/lib/recipeImport/safeFetch.ts
//
// Fetches a user-supplied URL without letting it be used to reach the
// server's own network (Fly's private network, localhost, a home LAN).
import { lookup as dnsLookup } from 'node:dns'
import type { LookupFunction } from 'node:net'
import { BlockList, isIP } from 'node:net'
import { request as httpRequest } from 'node:http'
import type { IncomingMessage } from 'node:http'
import { request as httpsRequest } from 'node:https'
import type { Readable } from 'node:stream'
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib'
import { ImportError } from './errors.ts'

const MAX_REDIRECTS = 5
const TIMEOUT_MS = 20_000

const blocked = new BlockList()
for (const [network, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) blocked.addSubnet(network, prefix, 'ipv4')

// Only 2000::/3 is public IPv6, which rules out loopback, link-local, Fly's
// fdaa::/16 and IPv4-mapped addresses in one go. The two ranges below sit
// inside it but tunnel to an embedded IPv4 address.
const publicIPv6 = new BlockList()
publicIPv6.addSubnet('2000::', 3, 'ipv6')
const tunnelledIPv6 = new BlockList()
tunnelledIPv6.addSubnet('2002::', 16, 'ipv6')
tunnelledIPv6.addSubnet('2001::', 32, 'ipv6')

export function isPublicAddress(address: string): boolean {
  const family = isIP(address)
  if (family === 4) return !blocked.check(address, 'ipv4')
  if (family === 6) return publicIPv6.check(address, 'ipv6') && !tunnelledIPv6.check(address, 'ipv6')
  return false
}

const BLOCKED_MESSAGE = "That link can't be imported. Only public web pages are supported."

// Checked at connection time rather than up front, so a hostname can't
// resolve to a public address for the check and a private one for the request.
const publicOnlyLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, '', 0)
    const first = addresses[0]
    if (!first || !addresses.every(({ address }) => isPublicAddress(address))) {
      return callback(new ImportError(BLOCKED_MESSAGE), '', 0)
    }
    if (options.all) return callback(null, addresses)
    callback(null, first.address, first.family)
  })
}

function parsePublicUrl(url: string, base?: URL): URL {
  let parsed: URL
  try {
    parsed = new URL(url, base)
  } catch {
    throw new ImportError("That doesn't look like a valid link.")
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, '')
  const standardWebUrl = /^https?:$/.test(parsed.protocol) && !parsed.port && !parsed.username && !parsed.password
  // Literal IPs never go through the lookup above, so they're checked here.
  if (!standardWebUrl || (isIP(host) && !isPublicAddress(host))) throw new ImportError(BLOCKED_MESSAGE)
  return parsed
}

function send(url: URL, accept: string, signal: AbortSignal): Promise<IncomingMessage> {
  const request = url.protocol === 'https:' ? httpsRequest : httpRequest
  return new Promise((resolve, reject) => {
    request(url, {
      lookup: publicOnlyLookup,
      signal,
      headers: {
        Accept: accept,
        'Accept-Encoding': 'gzip, br',
        'Accept-Language': 'en-GB,en;q=0.9',
        'User-Agent': 'Mozilla/5.0 (compatible; RecipeImporter/1.0)',
      },
    }, resolve).on('error', reject).end()
  })
}

function decoded(response: IncomingMessage): Readable {
  const encoding = response.headers['content-encoding']?.toLowerCase()
  const decoder = encoding === 'gzip' ? createGunzip()
    : encoding === 'br' ? createBrotliDecompress()
    : encoding === 'deflate' ? createInflate()
    : null
  if (!decoder) return response
  response.on('error', (err) => decoder.destroy(err))
  return response.pipe(decoder)
}

export interface FetchedFile {
  /** Final address, after any redirects. */
  url: URL
  contentType: string
  body: Buffer
}

export async function safeFetch(url: string, { accept, maxBytes }: { accept: string; maxBytes: number }): Promise<FetchedFile> {
  const signal = AbortSignal.timeout(TIMEOUT_MS)
  let current = parsePublicUrl(url)

  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const response = await send(current, accept, signal)
      const status = response.statusCode ?? 0

      if (status >= 300 && status < 400 && response.headers.location) {
        response.destroy()
        current = parsePublicUrl(response.headers.location, current)
        continue
      }
      if (status !== 200) {
        response.destroy()
        throw new ImportError(
          status === 404 || status === 410
            ? "That page doesn't exist. Check the link and try again."
            : "That site wouldn't let the recipe be read. Try copying the recipe's text and pasting that instead.",
        )
      }

      const chunks: Buffer[] = []
      let size = 0
      // Counted after decompression, so a small compressed file can't balloon.
      for await (const chunk of decoded(response)) {
        size += chunk.length
        if (size > maxBytes) {
          response.destroy()
          throw new ImportError('That page is too large to import. Try pasting the recipe text instead.')
        }
        chunks.push(chunk)
      }
      return { url: current, contentType: response.headers['content-type'] ?? '', body: Buffer.concat(chunks) }
    }
  } catch (err) {
    if (err instanceof ImportError) throw err
    throw new ImportError("Couldn't reach that page. Check the link, or paste the recipe text instead.", { cause: err })
  }
  throw new ImportError('That link redirects too many times.')
}
