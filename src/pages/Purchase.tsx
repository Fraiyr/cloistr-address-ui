import { useState, useEffect, useRef } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { useNostrAuth } from '@cloistr/ui/auth'
import { LoginPrompt } from '@cloistr/ui/components'
import { api } from '../lib/api'
import { PaymentQR } from '../components'
import { ExtensionNeeded } from '../components/ExtensionNeeded'
import { needsClick, useExtensionWait } from '../lib/extension'
import type { PurchaseQuoteResponse, PurchaseInvoiceResponse } from '../lib/types'
import { formatPrice, formatTier } from '../lib/pricing'
import { nip05Address } from '../lib/config'

// What the buyer reads, in place of server ids and raw errors.
const LIGHTNING_UNAVAILABLE =
  'Lightning payments are not available right now. Nothing was charged. Please try again in a few minutes.'
const INVOICE_EXPIRED = 'This invoice expired before it was paid. Nothing was charged.'
const PAYMENT_FAILED = 'The payment did not complete. Nothing was registered.'
const NAME_TAKEN =
  'This name was claimed by someone else first. What you paid has been added to your credit, and you can spend it on another name.'
const STATUS_WORDS: Record<string, string> = {
  pending: 'Waiting for payment…',
  processing: 'Payment received, registering your name…',
}

// Starts afresh for each person: an invoice buys the name for whoever asked for
// it, so it must not stay for the next one to pay.
export function Purchase() {
  const { authState } = useNostrAuth()
  return <PurchaseBy key={authState.pubkey ?? ''} />
}

function PurchaseBy() {
  const params = useParams<{ username: string }>()
  const navigate = useNavigate()
  const { authState, signer } = useNostrAuth()

  const [quote, setQuote] = useState<PurchaseQuoteResponse | null>(null)
  const [invoice, setInvoice] = useState<PurchaseInvoiceResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [useCredits, setUseCredits] = useState(true)
  const [paymentStatus, setPaymentStatus] = useState<string | null>(null)
  // The label of the button that starts a new invoice, when one would help.
  const [retryLabel, setRetryLabel] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  // The countdown ran out. Only the server's status may end the invoice: a
  // fast local clock must not offer a second payable invoice.
  const [clockExpired, setClockExpired] = useState(false)
  const pollTimer = useRef<ReturnType<typeof setInterval> | null>(null)
  // The person left or signed out: an answer still on its way does nothing.
  const gone = useRef(false)

  const loadQuote = async () => {
    if (!authState.pubkey || !signer) {
      setLoading(false)
      return
    }

    setLoading(true)
    setError(null)
    setWaiting(false)

    try {
      api.setSigner(signer)
      const response = await api.getPurchaseQuote(params.username!)
      setQuote(response)

      if (!response.available) {
        setError(`${nip05Address(params.username ?? '')} is no longer available`)
      }
    } catch (err) {
      if (needsClick(err)) setWaiting(true)
      else setError(err instanceof Error ? err.message : 'Failed to load quote')
    } finally {
      setLoading(false)
    }
  }

  const { waiting, setWaiting } = useExtensionWait(() => void loadQuote())

  const stop = (message: string, retry: string | null) => {
    if (pollTimer.current) clearInterval(pollTimer.current)
    pollTimer.current = null
    setClockExpired(false)
    setInvoice(null)
    setPaymentStatus(null)
    setError(message)
    setRetryLabel(retry)
  }

  const createInvoice = async () => {
    if (!signer || creating) return

    setCreating(true)
    setError(null)
    setRetryLabel(null)

    try {
      api.setSigner(signer)
      const response = await api.createPurchaseInvoice(params.username!, useCredits)
      if (gone.current) return
      if (!response.invoice_id) {
        // No payment was needed: the name is already registered.
        navigate(`/success/${params.username}`)
        return
      }
      if (!response.payment_request) {
        stop(LIGHTNING_UNAVAILABLE, 'Try again')
        return
      }
      setClockExpired(false)
      setInvoice(response)
      startPaymentPolling(response.invoice_id)
    } catch (err) {
      const message = err instanceof Error ? err.message : ''
      if (/lightning is temporarily unavailable/i.test(message)) {
        stop(LIGHTNING_UNAVAILABLE, 'Try again')
      } else {
        stop(message || 'Could not create an invoice. Nothing was charged.', 'Try again')
      }
    } finally {
      setCreating(false)
    }
  }

  const startPaymentPolling = (invoiceId: string) => {
    if (pollTimer.current) clearInterval(pollTimer.current)
    const timer = setInterval(async () => {
      try {
        const status = await api.getPaymentStatus(invoiceId)
        // A check of an earlier invoice that answers after a new one was
        // made must not touch the new one.
        if (pollTimer.current !== timer) return
        setPaymentStatus(status.status)

        if (status.status === 'completed') {
          clearInterval(timer)
          pollTimer.current = null
          navigate(`/success/${params.username}`)
        } else if (status.status === 'expired') {
          stop(INVOICE_EXPIRED, 'Get a new invoice')
        } else if (status.status === 'failed') {
          if (status.reason === 'name_taken') stop(NAME_TAKEN, null)
          else stop(PAYMENT_FAILED, 'Get a new invoice')
        }
      } catch (err) {
        console.error('Failed to check payment status:', err)
      }
    }, 3000)
    pollTimer.current = timer
  }

  const handleExpired = () => setClockExpired(true)

  useEffect(() => {
    gone.current = false
    loadQuote()
    return () => {
      gone.current = true
      if (pollTimer.current) clearInterval(pollTimer.current)
      pollTimer.current = null
    }
  }, [authState.pubkey])

  const effectivePrice = () => {
    if (!quote) return 0
    const price = quote.price_sats || 0
    const credits = useCredits ? (quote.credits || 0) : 0
    return Math.max(0, price - credits)
  }

  return (
    <div className="page purchase-page">
      <div className="purchase-card">
        <h1>Purchase {nip05Address(params.username ?? '')}</h1>

        {!authState.pubkey && (
          <LoginPrompt
            title="Purchase"
            callToAction="Please sign in to continue with your purchase."
          />
        )}

          {authState.pubkey && loading && (
            <div className="loading">Loading...</div>
          )}

          {authState.pubkey && waiting && !loading && (
            <ExtensionNeeded what="your price is shown" action="Show my price" onContinue={loadQuote} />
          )}

          {authState.pubkey && error && !invoice && (
            <>
              <div className="error-message">{error}</div>
              {retryLabel && quote?.available && (
                <button className="btn btn-primary" onClick={createInvoice} disabled={creating}>
                  {creating ? 'Creating your invoice…' : retryLabel}
                </button>
              )}
              <button className="btn btn-secondary" onClick={() => navigate('/')}>
                Back to Home
              </button>
            </>
          )}

          {authState.pubkey && quote && !invoice && !error && (
            <div className="quote-details">
              <div className="quote-row">
                <span>Username</span>
                <span className="quote-value">{nip05Address(quote.username)}</span>
              </div>
              <div className="quote-row">
                <span>Tier</span>
                <span className="quote-value tier-badge">{formatTier(quote.tier ?? '')}</span>
              </div>
              <div className="quote-row">
                <span>Base Price</span>
                <span className="quote-value">{formatPrice(quote.price_sats ?? 0)}</span>
              </div>

              {(quote.credits || 0) > 0 && (
                <div className="credits-option">
                  <label>
                    <input
                      type="checkbox"
                      checked={useCredits}
                      onChange={(e) => setUseCredits(e.target.checked)}
                    />
                    Apply {quote.credits?.toLocaleString()} sats credit
                  </label>
                </div>
              )}

              <div className="quote-row total">
                <span>Total</span>
                {/* "Total 0 sats" reads as a bug; "Free" reads as the offer. */}
                <span className="quote-value">{formatPrice(effectivePrice())}</span>
              </div>

              <button
                className="btn btn-primary btn-large"
                onClick={createInvoice}
                disabled={loading || creating}
              >
                {creating ? 'Creating your invoice…' : effectivePrice() > 0 ? 'Pay Now' : 'Claim Free'}
              </button>
            </div>
          )}

          {invoice && (
            <>
              {effectivePrice() > 0 ? (
                <>
                  <PaymentQR
                    paymentRequest={invoice.payment_request!}
                    amountSats={invoice.amount_sats}
                    expiresAt={invoice.expires_at}
                    onExpired={handleExpired}
                  />
                  {clockExpired && (
                    <p className="payment-status">This invoice's time is up. Checking whether it was paid…</p>
                  )}
                  {paymentStatus && (
                    <p className="payment-status">{STATUS_WORDS[paymentStatus] ?? paymentStatus}</p>
                  )}
                </>
              ) : (
                <div className="free-claim">
                  <p>Processing your free claim...</p>
                  <div className="loading-spinner"></div>
                </div>
              )}
            </>
          )}
        </div>
    </div>
  )
}
