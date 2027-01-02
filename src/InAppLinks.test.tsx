// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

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
 * A full page load drops a sign-in made with a browser extension: the page never
 * asks an extension unless the person asks for it. So no link inside Me may load
 * the page anew. Seen live 2027-01-01: "Go to Dashboard" ended on "Please sign in".
 */
const auth = vi.hoisted(() => ({ pubkey: null as string | null }))
vi.mock('@cloistr/ui/auth', () => ({ useNostrAuth: () => ({ authState: auth, signer: null }) }))

import { render, screen, cleanup, createEvent, fireEvent } from '@testing-library/react'
import { BrowserRouter, Routes, Route } from 'react-router-dom'
import { Welcome, NotFound, Success } from './pages'
import { ScrollToTop } from './components'

const scrollTo = vi.fn()
beforeEach(() => {
  scrollTo.mockReset()
  window.scrollTo = scrollTo as unknown as typeof window.scrollTo
})
afterEach(cleanup)

function open(path: string) {
  window.history.pushState({}, '', path)
  render(
    <BrowserRouter>
      <ScrollToTop />
      <Routes>
        <Route path="/" element={<Welcome />} />
        <Route path="/success/:username" element={<Success />} />
        <Route path="/dashboard" element={<p>the dashboard</p>} />
        <Route path="/register" element={<p>the sign-up page</p>} />
        <Route path="/lookup" element={<p>the lookup page</p>} />
        <Route path="*" element={<NotFound />} />
      </Routes>
    </BrowserRouter>,
  )
}

/** Clicks the link, and says whether the browser was kept from loading a page. */
function press(name: RegExp) {
  const link = screen.getByRole('link', { name })
  const click = createEvent.click(link, { button: 0 })
  fireEvent(link, click)
  return click.defaultPrevented
}

describe('links inside Me do not load the page anew', () => {
  it.each([
    ['signed in', 'a'.repeat(64), '/', /go to dashboard/i, 'the dashboard'],
    ['signed in', 'a'.repeat(64), '/', /get another address/i, 'the sign-up page'],
    ['signed out', null, '/', /get your address/i, 'the sign-up page'],
    ['signed out', null, '/', /look up an address/i, 'the lookup page'],
    ['signed in', 'a'.repeat(64), '/success/alice', /configure lightning/i, 'the dashboard'],
  ])('%s: %s %s %s', (_who, pubkey, path, name, lands) => {
    auth.pubkey = pubkey
    open(path)
    expect(press(name)).toBe(true)
    expect(screen.getByText(lands)).toBeTruthy()
  })

  it('no page or component has a plain link to a page of Me', () => {
    const plain: string[] = []
    for (const dir of ['pages', 'components'])
      for (const file of readdirSync(join(__dirname, dir)))
        if (file.endsWith('.tsx') && !file.includes('.test.') && /<a\s[^>]*href=(\{[`'"])?["'`]?\//.test(readFileSync(join(__dirname, dir, file), 'utf8')))
          plain.push(`${dir}/${file}`)
    expect(plain).toEqual([])
  })

  it('a new page starts at the top, and Back keeps the place', async () => {
    auth.pubkey = null
    open('/')
    scrollTo.mockReset()
    press(/look up an address/i)
    expect(scrollTo).toHaveBeenCalledWith(0, 0)
    scrollTo.mockReset()
    window.history.back()
    await screen.findByText('Look Up an Address')
    expect(scrollTo).not.toHaveBeenCalled()
  })
})
