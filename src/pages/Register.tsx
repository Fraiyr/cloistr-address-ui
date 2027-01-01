import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useNostrAuth } from '@cloistr/ui/auth'
import { LoginModal } from '@cloistr/ui/components'
import { UsernameInput } from '../components'
import {
  purchaseCtaSuffix,
  formatTier,
  formatTierLength,
  formatTierPrice,
  freeAllowanceNote,
} from '../lib/pricing'
import { api } from '../lib/api'
import { serviceConfig, nip05Address, nip05Suffix } from '../lib/config'
import type { PricingTiersResponse } from '../lib/types'

export function Register() {
  const { authState } = useNostrAuth()
  const navigate = useNavigate()
  const [selectedUsername, setSelectedUsername] = useState<string | null>(null)
  const [isAvailable, setIsAvailable] = useState(false)
  const [priceSats, setPriceSats] = useState<number | undefined>()
  const [showLoginPrompt, setShowLoginPrompt] = useState(false)
  // The name a signed-out visitor pressed Get on. Once they have signed in
  // (or created an account) in the box, carry on to it: they already chose.
  const [pendingName, setPendingName] = useState<string | null>(null)

  useEffect(() => {
    if (authState.pubkey && pendingName) {
      setShowLoginPrompt(false)
      navigate(`/purchase/${pendingName}`)
    }
  }, [authState.pubkey, pendingName, navigate])
  // undefined = still loading, null = the price list could not be read.
  // Distinguished so a failed fetch renders NOTHING rather than an empty or
  // half-populated table, which reads as a complete price list.
  const [pricing, setPricing] = useState<PricingTiersResponse | null | undefined>()

  useEffect(() => {
    let cancelled = false
    api
      .getPricingTiers()
      .then((data) => {
        if (!cancelled) setPricing(data)
      })
      .catch(() => {
        // No fallback literals here on purpose. Hardcoded prices are the bug
        // this replaced: the table claimed 1,000 sats for a name the catalog
        // gives away free. Showing nothing is honest; showing a stale guess is
        // how a user meets a different number at checkout.
        if (!cancelled) setPricing(null)
      })
    return () => {
      cancelled = true
    }
  }, [])

  const handleUsernameSelect = (username: string, available: boolean, price?: number) => {
    // The box closes itself when sign-in works, so closing it must not drop
    // the chosen name (cloistr-pr on !126); choosing another name does.
    if (username !== pendingName) setPendingName(null)
    setSelectedUsername(username)
    setIsAvailable(available)
    setPriceSats(price)
  }

  const handleGetAddress = () => {
    if (!selectedUsername || !isAvailable) return

    if (!authState.pubkey) {
      setPendingName(selectedUsername)
      setShowLoginPrompt(true)
      return
    }

    navigate(`/purchase/${selectedUsername}`)
  }

  return (
    <div className="page home-page">
      <section className="hero">
          <h1 className="hero-title">
            Welcome to Cloistr
          </h1>
          <p className="hero-subtitle">
            Your sovereign identity on Nostr. Own your name, control your data, receive payments — all with one address.
          </p>
        </section>

        {authState.pubkey && (
          <section className="welcome-back">
            <p>You are signed in. <Link to="/dashboard">Go to your dashboard</Link> to manage your addresses.</p>
          </section>
        )}

        <section className="signup-section">
          <div className="signup-card">
            <h2>Get Your {nip05Suffix() ? `${nip05Suffix()} ` : ''}Address</h2>
            <UsernameInput onSelect={handleUsernameSelect} />

            {selectedUsername && isAvailable && (
              <button
                className="btn btn-primary btn-large"
                onClick={handleGetAddress}
              >
                Get {nip05Address(selectedUsername)}
                {/* Never `{priceSats && …}`: 0 is a real price here (free
                    names) and JSX renders the number, which welded a "0" onto
                    the end of the address. */}
                {purchaseCtaSuffix(priceSats) && (
                  <span className="btn-price">{purchaseCtaSuffix(priceSats)}</span>
                )}
              </button>
            )}
          </div>
        </section>

        <section className="features">
          <div className="feature">
            <h3>A verified name</h3>
            <p>A verified name people can find you by, shown as {nip05Address('alice')} in Nostr apps.</p>
          </div>
          <div className="feature">
            <h3>Get paid</h3>
            <p>Receive Bitcoin payments at your address, passed straight to your own wallet. We never hold your funds.</p>
          </div>
          <div className="feature">
            <h3>Get mail</h3>
            <p>Your address is a mail address too. Read and write in Cloistr Mail.</p>
          </div>
        </section>

        {/* Rendered from the catalog, never from literals.
            This table was four blocks of hardcoded JSX asserting that a 6+
            character name costs 1,000 sats. Migration 006 set
            username_tiers.standard to 0 -- the first 6+ name is FREE -- and
            1,000 sats is address_standard_additional, i.e. a SECOND name. So
            the signup page overcharged every new visitor in its own marketing
            copy, and nothing would ever have corrected it: a literal cannot
            track a products table.
            The whole section is withheld while loading or on error rather than
            falling back to defaults, because a wrong price shown confidently is
            worse than no price at all. */}
        {pricing && pricing.tiers.length > 0 && (
          <section className="pricing">
            <h2>Simple Pricing</h2>
            <div className="pricing-tiers">
              {pricing.tiers.map((tier) => (
                <div key={tier.tier} className="tier">
                  <span className="tier-name">{formatTier(tier.tier)}</span>
                  <span className="tier-length">
                    {formatTierLength(tier.min_length, tier.max_length)}
                  </span>
                  <span className="tier-price">{formatTierPrice(tier.price_sats)}</span>
                </div>
              ))}
            </div>
            {freeAllowanceNote(pricing.tiers, pricing.additional_address_sats) && (
              <p className="pricing-note">
                {freeAllowanceNote(pricing.tiers, pricing.additional_address_sats)}
              </p>
            )}
            <p className="pricing-note">One-time payment. Own your address forever.</p>
          </section>
        )}

      <LoginModal
        isOpen={showLoginPrompt}
        onClose={() => setShowLoginPrompt(false)}
        signerUrl={serviceConfig.signerUrl}
      />
    </div>
  )
}
