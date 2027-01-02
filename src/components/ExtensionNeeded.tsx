/**
 * After a page load, somebody signed in with a browser extension is only
 * remembered: the extension is asked on a click, never by the page itself, and
 * until it has answered nothing of theirs is shown.
 */
export function ExtensionNeeded({ what, action, onContinue }: { what: string; action: string; onContinue: () => void }) {
  return (
    <div className="extension-needed" role="status">
      <p>Your browser extension needs to confirm it is you before {what}.</p>
      <button type="button" className="btn btn-primary" onClick={onContinue}>{action}</button>
    </div>
  )
}
