// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest'

vi.hoisted(() => {
  ;(window as unknown as { __CLOISTR_CONFIG__: Record<string, string> }).__CLOISTR_CONFIG__ = {
    relayUrl: 'wss://relay.example.test',
    blossomUrl: 'https://files.example.test',
    discoveryUrl: 'https://discover.example.test',
    signerUrl: 'https://signer.example.test',
    environment: 'test',
    nip05Domain: 'example.test',
  }
})

/**
 * Found on the live walk (card #618): a provider that could not be reached
 * was silently treated as "no match", so "nobody has this name" and "we could
 * not ask" looked the same.
 */
import { render, screen, fireEvent, act, cleanup } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { Lookup } from './Lookup'

const flush = async () => { await act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve() }) }
const empty = () => Promise.resolve(new Response(JSON.stringify({ names: {} }), { status: 200 }))

const search = async (q = 'alice') => {
  fireEvent.change(screen.getByRole('textbox'), { target: { value: q } })
  fireEvent.click(screen.getByRole('button', { name: /search/i }))
  await flush()
}

describe('Lookup', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals() })

  it('says it could not reach any provider, rather than that nothing matched', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
    render(<MemoryRouter><Lookup /></MemoryRouter>)
    await search()
    expect(screen.getByText(/could not reach any/i)).toBeTruthy()
    expect(screen.queryByText(/no addresses found/i)).toBeNull()
  })

  it('names the providers it could not reach next to "no match"', async () => {
    vi.stubGlobal('fetch', vi.fn((url: string) =>
      url.includes('primal.net') ? Promise.reject(new TypeError('Failed to fetch')) : empty()))
    render(<MemoryRouter><Lookup /></MemoryRouter>)
    await search()
    expect(screen.getByText(/no addresses found/i)).toBeTruthy()
    expect(screen.getByText(/could not reach: primal/i)).toBeTruthy()
  })

  it('counts a provider that answers "unavailable" as not reached, but a 404 as no match', async () => {
    vi.stubGlobal('fetch', vi.fn((url: string) =>
      url.includes('example.test') ? Promise.resolve(new Response('{}', { status: 503 }))
        : url.includes('primal.net') ? Promise.resolve(new Response('', { status: 404 })) : empty()))
    render(<MemoryRouter><Lookup /></MemoryRouter>)
    await search()
    expect(screen.getByText(/could not reach: cloistr\./i)).toBeTruthy()
  })

  it('says only "no match" when every provider answered', async () => {
    vi.stubGlobal('fetch', vi.fn(empty))
    render(<MemoryRouter><Lookup /></MemoryRouter>)
    await search()
    expect(screen.getByText(/no addresses found/i)).toBeTruthy()
    expect(screen.queryByText(/could not reach/i)).toBeNull()
  })

  it('shows that it is searching while providers answer', async () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})))
    render(<MemoryRouter><Lookup /></MemoryRouter>)
    await search()
    expect(screen.getByText(/searching \d+ providers/i)).toBeTruthy()
  })
})
