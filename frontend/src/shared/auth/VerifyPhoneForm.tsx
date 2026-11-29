import { useState } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import { customerAuth } from './authApi'
import type { Customer } from './authApi'
import {
  ErrorNote,
  InfoNote,
  MailIcon,
  PhoneIcon,
  PrimaryButton,
  ShieldIcon,
  TextField,
} from '../ui/form'
import { Button } from '../ui/Button'

/**
 * Add a verified identifier (mobile number or email) to the signed-in
 * account: enter it, get a code sent to it, confirm the code. Calls back with
 * the updated `Customer`, whose `phone`/`phoneVerifiedAt` (or
 * `email`/`emailVerifiedAt`) are then set.
 *
 * This is shared because an identifier is only ever allowed to enter the
 * platform ONE way. The backend refuses one already linked to another
 * account (409) and stamps the verified date only after the code is
 * confirmed, so everywhere a verified number/email is needed — the profile
 * page, store onboarding — comes through here. A second "just type your
 * number" field elsewhere would quietly reintroduce unverified contact
 * details, which is the failure this exists to prevent.
 *
 * It renders no `<form>` and no surrounding chrome deliberately: it is often
 * embedded inside a host form (a wizard step), and nested forms are invalid
 * HTML that browsers silently drop. Enter is handled on the inputs instead,
 * so it still behaves like a form to the person using it.
 */
type FormProps = {
  onVerified: (customer: Customer) => void
  /** Omit to render no cancel affordance (a step with nothing to go back to). */
  onCancel?: () => void
  autoFocus?: boolean
  submitLabel?: string
}

export function VerifyPhoneForm({
  submitLabel = 'Verify & link number',
  ...rest
}: FormProps) {
  return <VerifyIdentifierForm kind="phone" submitLabel={submitLabel} {...rest} />
}

export function VerifyEmailForm({
  submitLabel = 'Verify & link email',
  ...rest
}: FormProps) {
  return <VerifyIdentifierForm kind="email" submitLabel={submitLabel} {...rest} />
}

type Kind = 'phone' | 'email'

const COPY: Record<
  Kind,
  {
    label: string
    placeholder: string
    inputMode: 'tel' | 'email'
    icon: ReactNode
    help: string
    change: string
  }
> = {
  phone: {
    label: 'Mobile number',
    placeholder: '9876543210',
    inputMode: 'tel',
    icon: <PhoneIcon />,
    help: "We'll text a code to this number to confirm it's yours. A number can be linked to only one UnieMax account.",
    change: '← Change number',
  },
  email: {
    label: 'Email address',
    placeholder: 'you@example.com',
    inputMode: 'email',
    icon: <MailIcon />,
    help: "We'll email a code to this address to confirm it's yours. An email can be linked to only one UnieMax account.",
    change: '← Change email',
  },
}

function VerifyIdentifierForm({
  kind,
  onVerified,
  onCancel,
  autoFocus = true,
  submitLabel,
}: FormProps & { kind: Kind; submitLabel: string }) {
  const copy = COPY[kind]
  const [step, setStep] = useState<'value' | 'code'>('value')
  const [value, setValue] = useState('')
  const [code, setCode] = useState('')
  const [devCode, setDevCode] = useState<string | undefined>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  // Phone: matches the backend's loose E.164 rule (optional +, 7–15 digits).
  // Email: a light shape check — the backend does the real validation.
  const cleaned =
    kind === 'phone' ? value.replace(/[\s-]/g, '') : value.trim().toLowerCase()
  const valueValid =
    kind === 'phone'
      ? /^\+?[0-9]{7,15}$/.test(cleaned)
      : /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleaned)
  // Real SMS codes are 4 digits (Message Central default); the dev
  // fallback/bypass and email codes send 6 — so gate at the backend's minimum.
  const codeValid = code.length >= 4

  const identifier = () =>
    kind === 'phone' ? { phone: cleaned } : { email: cleaned }

  async function requestCode() {
    if (busy || !valueValid) return
    setError('')
    setBusy(true)
    try {
      const sent = await customerAuth.linkRequest(identifier())
      setDevCode(sent.devCode)
      setCode('')
      setStep('code')
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function verify() {
    if (busy || !codeValid) return
    setError('')
    setBusy(true)
    try {
      onVerified(await customerAuth.linkVerify({ ...identifier(), code }))
    } catch (err) {
      setError((err as Error).message)
      setBusy(false)
    }
  }

  /** Enter submits the current sub-step without submitting any host form. */
  const enterRuns = (action: () => void) => (e: KeyboardEvent) => {
    if (e.key !== 'Enter') return
    e.preventDefault()
    action()
  }

  if (step === 'value') {
    return (
      <div className="max-w-sm space-y-3">
        <TextField
          label={copy.label}
          type={kind === 'email' ? 'email' : 'text'}
          inputMode={copy.inputMode}
          placeholder={copy.placeholder}
          icon={copy.icon}
          value={value}
          onChange={(e) => {
            setError('')
            setValue(e.target.value)
          }}
          onKeyDown={enterRuns(requestCode)}
          autoFocus={autoFocus}
        />
        {error && <ErrorNote>{error}</ErrorNote>}
        <div className="flex items-center gap-3">
          <PrimaryButton
            type="button"
            onClick={requestCode}
            disabled={busy || !valueValid}
          >
            {busy ? 'Sending…' : 'Send verification code'}
          </PrimaryButton>
          {onCancel && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setError('')
                onCancel()
              }}
            >
              Cancel
            </Button>
          )}
        </div>
        <p className="text-xs text-muted">{copy.help}</p>
      </div>
    )
  }

  return (
    <div className="max-w-sm space-y-3">
      <p className="text-sm text-muted">
        Enter the code sent to{' '}
        <span className="font-medium text-fg">{cleaned}</span>
      </p>
      {devCode && <InfoNote>Dev mode — use code {devCode}</InfoNote>}
      <TextField
        label="Verification code"
        inputMode="numeric"
        maxLength={8}
        placeholder="Enter the code"
        icon={<ShieldIcon />}
        value={code}
        onChange={(e) => {
          setError('')
          setCode(e.target.value.replace(/\D/g, ''))
        }}
        onKeyDown={enterRuns(verify)}
        autoFocus
        className="tracking-[0.3em]"
      />
      {error && <ErrorNote>{error}</ErrorNote>}
      <PrimaryButton type="button" onClick={verify} disabled={busy || !codeValid}>
        {busy ? 'Verifying…' : submitLabel}
      </PrimaryButton>
      <div className="flex items-center justify-between text-xs">
        <button
          type="button"
          className="text-muted hover:text-fg"
          onClick={() => {
            setError('')
            setCode('')
            setStep('value')
          }}
        >
          {copy.change}
        </button>
        <button
          type="button"
          onClick={requestCode}
          disabled={busy}
          className="font-medium text-brand hover:text-brand-hover disabled:text-muted"
        >
          Resend code
        </button>
      </div>
    </div>
  )
}
