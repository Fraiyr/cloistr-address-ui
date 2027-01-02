import { Link } from 'react-router-dom'
import { useState, useEffect } from 'react'
import { useNostrAuth } from '@cloistr/ui/auth'
import { LoginPrompt } from '@cloistr/ui/components'
import { api } from '../lib/api'
import { LightningConfig, CreditBalance, RelayHints, AddressTransfer, StorageTopups } from '../components'
import { ExtensionNeeded } from '../components/ExtensionNeeded'
import { needsClick, useExtensionWait } from '../lib/extension'
import type { AddressResponse, CreditBalanceResponse } from '../lib/types'
import { nip05Suffix } from '../lib/config'
import { nip19 } from 'nostr-tools'

// Starts afresh for each person. The page can stay open while they sign out in
// another app and someone else signs in; nothing loaded for the first, nor an
// answer still on its way, may show for the second.
export function Dashboard() {
  const { authState } = useNostrAuth()
  return <DashboardOf key={authState.pubkey ?? ''} />
}

function DashboardOf() {
  const { authState, signer } = useNostrAuth()

  const [address, setAddress] = useState<AddressResponse | null>(null)
  const [credits, setCredits] = useState<CreditBalanceResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  // The balance failing to load must not hide the address and settings.
  const [creditsError, setCreditsError] = useState<string | null>(null)
  // Said by the dashboard, not the transfer box: the reload after a transfer
  // removes the box along with the address (cloistr-pr on !126).
  const [transferNotice, setTransferNotice] = useState<string | null>(null)

  const loadData = async () => {
    if (!authState.pubkey || !signer) {
      setLoading(false)
      return
    }

    setLoading(true)
    setError(null)
    setWaiting(false)

    try {
      api.setSigner(signer)

      const [addressRes, creditsRes] = await Promise.allSettled([
        api.getMyAddress(),
        api.getCredits(),
      ])

      if ([addressRes, creditsRes].some((r) => r.status === 'rejected' && needsClick(r.reason))) {
        setWaiting(true)
        return
      }
      if (addressRes.status === 'rejected') throw addressRes.reason
      setAddress(addressRes.value)
      if (creditsRes.status === 'fulfilled') {
        setCredits(creditsRes.value)
        setCreditsError(null)
      } else {
        setCredits(null)
        setCreditsError(creditsRes.reason instanceof Error ? creditsRes.reason.message : 'Please try again later.')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load data')
    } finally {
      setLoading(false)
    }
  }

  const { waiting, setWaiting } = useExtensionWait(() => void loadData())

  const handleSaveLightning = async (config: any) => {
    if (!signer) return
    api.setSigner(signer)
    const updated = await api.updateLightningConfig(config)
    setAddress((prev) => prev ? { ...prev, lightning: updated } : null)
  }

  const handleWithdraw = async (amount: number, lightningAddress: string) => {
    if (!signer) return
    api.setSigner(signer)
    await api.withdrawCredits(amount, lightningAddress)
    // Reload credits after withdrawal
    const creditsRes = await api.getCredits()
    setCredits(creditsRes)
  }

  // After a transfer the signed-in key no longer owns this address, so reload
  // rather than patching state: the server decides what is left.
  const handleTransfer = async (newPubkey: string) => {
    if (!signer) return
    api.setSigner(signer)
    setTransferNotice(null)
    const moved = address ? `${address.username}@${address.domain}` : 'The address'
    await api.transferAddress(newPubkey)
    setTransferNotice(`${moved} now belongs to ${nip19.npubEncode(newPubkey)}. Its Lightning settings did not carry over; the new owner sets their own.`)
    await loadData()
  }

  const buyProduct = async (productId: string) => {
    if (!signer) throw new Error('Not signed in')
    api.setSigner(signer)
    return api.purchaseProduct(productId)
  }

  const checkPurchase = async (invoiceId: string) => {
    if (signer) api.setSigner(signer)
    return api.getPaymentStatus(invoiceId)
  }

  useEffect(() => {
    loadData()
  }, [authState.pubkey])

  return (
    <div className="page dashboard-page">
      <div className="dashboard-container">
        <h1>Dashboard</h1>

        {!authState.pubkey && (
          <LoginPrompt
            title="Dashboard"
            callToAction="Please sign in to view your dashboard."
          />
        )}

        {transferNotice && (
          <div className="success-message" role="status">{transferNotice}</div>
        )}
        {authState.pubkey && loading && (
            <div className="loading">Loading...</div>
          )}

          {authState.pubkey && error && (
            <>
              <div className="error-message">{error}</div>
              <button className="btn btn-secondary" onClick={loadData}>
                Retry
              </button>
            </>
          )}

          {authState.pubkey && waiting && !loading && (
            <ExtensionNeeded what="your addresses are shown" action="Show my dashboard" onContinue={loadData} />
          )}

          {authState.pubkey && !loading && !waiting && !error && (
            address ? (
              <div className="dashboard-content">
                <section className="address-section">
                  <h2>Your Address</h2>
                  <div className="address-card">
                    <span className="address-value">
                      {address.username}@{address.domain}
                    </span>
                    <span className="address-badges">
                      <span className={`address-status ${address.active ? 'active' : 'inactive'}`}>
                        {address.active ? 'Active' : 'Inactive'}
                      </span>
                      {/* No lifetime/expiry badge here, deliberately.
                          One was rendered UNCONDITIONALLY on every address
                          card, telling every user their address is "Lifetime"
                          regardless of plan or expiry. AddressResponse carries
                          no expiry field at all, so the frontend cannot know
                          this — while the addresses table does have expires_at
                          and grace_period_ends, which makes the claim actively
                          wrong for anyone whose address DOES expire. On a paid
                          product that is a promise we might not keep.
                          Restore only when the API returns the expiry and the
                          badge can be rendered from real data. */}
                    </span>
                  </div>
                  {(address.addresses?.filter((a) => a.active !== false).length ?? 0) > 1 && (
                    <>
                      <h3 id="owned-addresses">Your addresses</h3>
                      <ul className="owned-addresses" aria-labelledby="owned-addresses">
                        {address.addresses!.filter((a) => a.active !== false).map((a) => (
                          <li key={`${a.username}@${a.domain}`} className="owned-address">
                            <span className="address-value">{a.username}@{a.domain}</span>
                            {(a.nip05_active ?? a.is_primary) && <span className="address-status active">Main</span>}
                          </li>
                        ))}
                      </ul>
                      <p className="input-hint">Every address here verifies you and can receive payments. The main one is the one apps show first.</p>
                    </>
                  )}
                  <div className="address-pubkey">
                    <span className="pubkey-label">Linked to:</span>
                    <code className="pubkey-value">
                      {nip19.npubEncode(address.pubkey)}
                    </code>
                  </div>
                </section>

                <section className="lightning-section">
                  <LightningConfig
                    config={address.lightning}
                    onSave={handleSaveLightning}
                  />
                </section>

                {creditsError && (
                  <section className="credits-section">
                    <p className="error-message">Your credit balance could not be loaded. {creditsError}</p>
                  </section>
                )}
                {credits && (
                  <section className="credits-section">
                    <CreditBalance
                      balance={credits.balance_sats}
                      onWithdraw={handleWithdraw}
                    />
                  </section>
                )}

                {/*
                  RelayHints always renders the section (ME-14: it used to be
                  omitted entirely for an address with none, which read as a
                  bug rather than "you have none yet"). It applies the same
                  hasRelays() guard from validators.ts that this used to
                  inline -- Lookup.tsx mirrors the same check separately.
                */}
                <RelayHints relays={address.relays} />

                <section className="transfer-section">
                  <AddressTransfer
                    address={`${address.username}@${address.domain}`}
                    currentPubkey={address.pubkey}
                    onTransfer={handleTransfer}
                  />
                </section>

                <section className="storage-section">
                  <StorageTopups
                    loadProducts={() => api.getStorageTopups()}
                    buy={buyProduct}
                    checkStatus={checkPurchase}
                  />
                </section>
              </div>
            ) : (
              <div className="no-address">
                <h2>No Address Found</h2>
                <p>You don&apos;t own {nip05Suffix() ? `a ${nip05Suffix()}` : 'an'} address yet.</p>
                <Link to="/register" className="btn btn-primary">
                  Get Your Address
                </Link>
              </div>
            )
        )}
      </div>
    </div>
  )
}
