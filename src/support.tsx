import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, Check, Copy, QrCode } from 'lucide-react'
import { useUI } from './context.ts'
import { Logo } from './icons.tsx'
import { donationAddress, donationRequest } from './solana-pay.ts'
import './support.css'

const presets = ['0.01', '0.05', '0.1', 'Custom']

function PaymentPanel({ uri, amount }: { uri: string; amount: string }) {
  const [image, setImage] = useState<string>()
  useEffect(() => {
    let active = true
    import('qrcode')
      .then(({ default: qr }) => qr.toDataURL(uri, { margin: 4, scale: 8 }))
      .then((src) => active && setImage(src))
      .catch(() => active && setImage(''))
    return () => {
      active = false
    }
  }, [uri])

  return (
    <div className="donation-payment">
      {image && <img className="payment-code" src={image} alt={`Solana Pay QR code for ${amount} SOL`} />}
      {image === undefined && <QrCode size={36} aria-label="Preparing QR code" />}
      <div>
        <div className="actions">
          <Logo id="SOL" size={22} />
          Solana Pay
        </div>
        <strong>{amount} SOL</strong>
        <small>
          {image === ''
            ? 'QR code unavailable. Open your wallet or copy the address.'
            : 'Scan with a Solana Pay wallet or open it on this device.'}
        </small>
      </div>
    </div>
  )
}

function Recipient() {
  const address = useRef<HTMLElement>(null)
  const [status, setStatus] = useState<'copied' | 'manual'>()
  async function copy() {
    try {
      await navigator.clipboard.writeText(donationAddress)
      setStatus('copied')
    } catch {
      if (!address.current) return
      const range = document.createRange()
      range.selectNodeContents(address.current)
      const selection = window.getSelection()
      selection?.removeAllRanges()
      selection?.addRange(range)
      setStatus('manual')
    }
  }
  return (
    <div className="donation-recipient">
      <div className="row-between">
        <span>FolioDock donation wallet</span>
        <button aria-label="Copy wallet address" onClick={copy}>
          {status === 'copied' ? <Check size={14} /> : <Copy size={14} />}
          <span aria-live="polite">{status === 'copied' ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
      <code ref={address}>{donationAddress}</code>
      {status === 'manual' && <small role="status">Copy the selected address manually.</small>}
    </div>
  )
}

export function SupportFolioDock() {
  const { demo } = useUI()
  const [preset, setPreset] = useState(presets[0])
  const [custom, setCustom] = useState('')
  const request = donationRequest(preset === 'Custom' ? custom : preset)
  return (
    <div className="donation options">
      <p>
        {demo ? (
          <b className="warning">Donations use real SOL, even in the demo.</b>
        ) : (
          'Help keep FolioDock free and open source.'
        )}
      </p>
      <div className="donation-presets" role="group" aria-label="Donation amount">
        {presets.map((value) => (
          <button key={value} aria-pressed={preset === value} onClick={() => setPreset(value)}>
            {value === 'Custom' ? value : value + ' SOL'}
          </button>
        ))}
      </div>
      {preset === 'Custom' && (
        <input
          autoFocus
          aria-label="Custom amount in SOL"
          aria-invalid={!!custom && !request}
          aria-describedby={request ? undefined : 'amount-help'}
          inputMode="decimal"
          autoComplete="off"
          placeholder="Amount in SOL"
          value={custom}
          onChange={(e) => setCustom(e.target.value)}
        />
      )}
      {request ? (
        <>
          {/* Discard the previous QR code immediately when the amount changes. */}
          <PaymentPanel key={request.uri} {...request} />
          <a className="donation-open" href={request.uri}>
            Open in wallet <ArrowUpRight size={17} />
          </a>
        </>
      ) : (
        <p id="amount-help" role="status">
          {custom
            ? 'Enter a positive SOL amount with up to 9 decimal places.'
            : 'Enter an amount to generate a payment link and QR code.'}
        </p>
      )}
      <Recipient />
      <small>Check the amount and address in your wallet before approving.</small>
    </div>
  )
}
