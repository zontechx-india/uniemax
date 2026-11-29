import { useState } from 'react'
import { usePrivatePageTitle } from '../../shared/seo'
import { customerAuth } from '../../shared/auth/authApi'
import type { Customer } from '../../shared/auth/authApi'
import { VerifyEmailForm, VerifyPhoneForm } from '../../shared/auth/VerifyPhoneForm'
import {
  ErrorNote,
  InfoNote,
  SuccessNote,
  LockIcon as FormLockIcon,
  MailIcon as FormMailIcon,
  PasswordToggle,
  PhoneIcon,
  PrimaryButton,
  ShieldIcon,
  TextField,
} from '../../shared/ui/form'
import { useCustomerSession } from '../app/sessionContext'
import { useMarketSession } from '../app/marketSession'
import { Avatar } from '../layout/Avatar'
import { CheckIcon, LockIcon, MailIcon, PhoneCallIcon } from '../layout/icons'
import { Button } from '../../shared/ui/Button'

/**
 * My Profile (/profile) — the customer's own account details plus the
 * identifier linking flow (CONTEXT.md "Account Linking"): a missing mobile
 * number or email is added HERE, verified by a one-time code sent to it.
 * A linked number works as an OTP sign-in method on the login page. Each
 * identifier can belong to exactly one account — the backend answers 409
 * when it's already linked elsewhere — so once linked the row becomes
 * read-only (identifiers only change via the verified linking flow, never a
 * plain edit).
 */
export function ProfilePage() {
  usePrivatePageTitle('My Profile')

  const { customer } = useCustomerSession()
  // Linking changes the customer record; push the fresh copy into the
  // session state so the whole authed tree (menu, this page) updates.
  const { signedIn } = useMarketSession()
  const [linked, setLinked] = useState<'phone' | 'email' | null>(null)

  return (
    <div className="mx-auto max-w-3xl">
      <h1 className="font-body text-2xl font-semibold tracking-normal text-fg">
        My Profile
      </h1>
      <p className="mt-1 text-sm text-muted">
        Your account details and how you sign in.
      </p>

      {/* ---- Identity ---------------------------------------------------- */}
      <div className="mt-5 flex items-center gap-4 rounded-lg border border-line bg-surface p-5">
        <Avatar customer={customer} className="h-16 w-16" />
        <div className="min-w-0">
          <p className="truncate text-lg font-semibold text-fg">
            {customer.name ?? 'Your account'}
          </p>
          <p className="text-sm text-muted">
            Member since{' '}
            {new Date(customer.createdAt).toLocaleDateString(undefined, {
              month: 'long',
              year: 'numeric',
            })}
          </p>
        </div>
      </div>

      {/* ---- Sign-in identifiers ----------------------------------------- */}
      <div className="mt-4 rounded-lg border border-line bg-surface p-5">
        <h2 className="text-base font-semibold text-fg">Sign-in details</h2>
        <p className="mt-0.5 text-xs text-muted">
          Each email and mobile number belongs to exactly one account. They are
          changed only through a verified linking flow — never edited directly.
        </p>

        {linked && (
          <div className="mt-3">
            <SuccessNote>
              {linked === 'phone'
                ? 'Mobile number linked — you can now sign in with it using an OTP.'
                : 'Email linked and verified.'}
            </SuccessNote>
          </div>
        )}

        <div className="mt-4 divide-y divide-line">
          {/* Email */}
          {customer.email ? (
            <IdentifierRow
              icon={<MailIcon className="h-4 w-4" />}
              label="Email"
              value={customer.email}
              verified={Boolean(customer.emailVerifiedAt)}
              hint={
                customer.hasPassword
                  ? 'Used to sign in with your password.'
                  : 'Set a password below to also sign in with this email.'
              }
            />
          ) : (
            <LinkSection
              kind="email"
              onLinked={(updated) => {
                setLinked('email')
                signedIn(updated)
              }}
            />
          )}

          {/* Mobile number */}
          {customer.phone ? (
            <IdentifierRow
              icon={<PhoneCallIcon className="h-4 w-4" />}
              label="Mobile number"
              value={customer.phone}
              verified={Boolean(customer.phoneVerifiedAt)}
              hint="You can sign in with this number using a one-time code."
            />
          ) : (
            <LinkSection
              kind="phone"
              onLinked={(updated) => {
                setLinked('phone')
                signedIn(updated)
              }}
            />
          )}

          {/* Password (set a first one, or change it) */}
          <PasswordSection
            customer={customer}
            onChanged={(updated) => signedIn(updated)}
          />

          {/* Alternate phone (contact only, not a sign-in method) */}
          {customer.altPhone && (
            <IdentifierRow
              icon={<PhoneCallIcon className="h-4 w-4" />}
              label="Alternate phone"
              value={customer.altPhone}
              hint="Contact number only — not used for sign-in."
            />
          )}
        </div>
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* One identifier row (email / phone)                                  */
/* ------------------------------------------------------------------ */

function IdentifierRow({
  icon,
  label,
  value,
  verified,
  hint,
  trailing,
}: {
  icon: React.ReactNode
  label: string
  value: string | null
  verified?: boolean
  hint?: string
  trailing?: React.ReactNode
}) {
  return (
    <div className="flex items-start gap-3 py-4 first:pt-0 last:pb-0">
      <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-surface-alt text-muted">
        {icon}
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-xs font-medium text-muted">{label}</p>
        <div className="mt-0.5 flex flex-wrap items-center gap-2">
          <p className="truncate text-sm font-medium text-fg">
            {value ?? '—'}
          </p>
          {verified && <VerifiedChip />}
        </div>
        {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
      </div>
      {trailing}
    </div>
  )
}

function VerifiedChip() {
  return (
    <span className="inline-flex items-center gap-1 rounded-pill bg-success/10 px-2 py-0.5 text-xs font-medium text-success">
      <CheckIcon className="h-3 w-3" />
      Verified
    </span>
  )
}

/* ------------------------------------------------------------------ */
/* Password — set a first one, change it, or reset a forgotten one     */
/* ------------------------------------------------------------------ */

/**
 * Three ways in, all over `POST /auth/me/password`:
 * - **Set** (no password yet): a code is emailed to the account's email
 *   (`/me/password/code`) and must be entered with the new password — a
 *   signed-in session alone is never enough to plant a password.
 * - **Change**: current password + new password.
 * - **Forgot** (from Change): same as Set — emailed code + new password.
 * A password only signs in together with an email, so with no email the row
 * just points at the email row above (same page — no detour). After success
 * `/me` is re-read so `hasPassword` flips and the row switches to "Change".
 */
type PasswordMode = 'closed' | 'current' | 'code'

function PasswordSection({
  customer,
  onChanged,
}: {
  customer: Customer
  onChanged: (customer: Customer) => void
}) {
  const [mode, setMode] = useState<PasswordMode>('closed')
  const [current, setCurrent] = useState('')
  const [code, setCode] = useState('')
  const [next, setNext] = useState('')
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState('')

  const isSet = customer.hasPassword
  const nextValid = next.length >= 8
  const proofValid = mode === 'current' ? current.length > 0 : code.length >= 4
  const canSave = !busy && nextValid && proofValid

  function close() {
    setMode('closed')
    setCurrent('')
    setCode('')
    setNext('')
    setShow(false)
    setError('')
  }

  /** Emails a code and switches to the code form (also used for "Resend"). */
  async function sendCode() {
    if (sending) return
    setError('')
    setDone('')
    setSending(true)
    try {
      await customerAuth.requestPasswordCode()
      setCode('')
      setMode('code')
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setSending(false)
    }
  }

  async function save() {
    if (!canSave) return
    setError('')
    setBusy(true)
    try {
      const res = await customerAuth.changePassword(
        mode === 'current'
          ? { currentPassword: current, newPassword: next }
          : { code, newPassword: next },
      )
      const others =
        res.revokedSessions > 0 ? ' You were signed out on your other devices.' : ''
      setDone(
        isSet
          ? `Password changed.${others}`
          : `Password set — you can now sign in with ${customer.email} and this password.${others}`,
      )
      close()
      onChanged(await customerAuth.me())
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const enterSaves = (e: React.KeyboardEvent) => {
    if (e.key !== 'Enter') return
    e.preventDefault()
    void save()
  }

  const newPasswordField = (
    <TextField
      label={isSet ? 'New password' : 'Create a password'}
      type={show ? 'text' : 'password'}
      autoComplete="new-password"
      icon={<FormLockIcon />}
      value={next}
      onChange={(e) => {
        setError('')
        setNext(e.target.value)
      }}
      onKeyDown={enterSaves}
      trailing={<PasswordToggle show={show} onToggle={() => setShow((s) => !s)} />}
      hint="At least 8 characters."
    />
  )

  return (
    <div className="flex items-start gap-3 py-4 first:pt-0 last:pb-0">
      <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-surface-alt text-muted">
        <LockIcon className="h-4 w-4" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-xs font-medium text-muted">Password</p>

        {done && mode === 'closed' && (
          <div className="mt-2">
            <SuccessNote>{done}</SuccessNote>
          </div>
        )}

        {mode === 'closed' && (
          <>
            <p className="mt-0.5 text-sm text-fg">
              {isSet ? '••••••••' : <span className="text-muted">No password yet.</span>}
            </p>
            <p className="mt-1 text-xs text-muted">
              {isSet
                ? 'Used with your email to sign in.'
                : customer.email
                  ? `Set a password to also sign in with ${customer.email}. We'll email you a code to confirm it's you.`
                  : 'Link an email above first — a password signs in together with your email.'}
            </p>
            {error && (
              <div className="mt-2">
                <ErrorNote>{error}</ErrorNote>
              </div>
            )}
            {isSet ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setDone('')
                  setMode('current')
                }}
                className="mt-3"
              >
                <FormLockIcon />
                Change password
              </Button>
            ) : (
              customer.email && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={sendCode}
                  disabled={sending}
                  className="mt-3"
                >
                  <FormLockIcon />
                  {sending ? 'Sending code…' : 'Set password'}
                </Button>
              )
            )}
          </>
        )}

        {mode === 'current' && (
          <div className="mt-2 max-w-sm space-y-3">
            <div>
              <TextField
                label="Current password"
                type={show ? 'text' : 'password'}
                autoComplete="current-password"
                icon={<FormLockIcon />}
                value={current}
                onChange={(e) => {
                  setError('')
                  setCurrent(e.target.value)
                }}
                onKeyDown={enterSaves}
                autoFocus
              />
              <div className="mt-1.5 text-right">
                <Button variant="ghost" size="sm" onClick={sendCode} disabled={sending}>
                  {sending ? 'Sending code…' : 'Forgot current password?'}
                </Button>
              </div>
            </div>
            {newPasswordField}
            {error && <ErrorNote>{error}</ErrorNote>}
            <div className="flex items-center gap-3">
              <PrimaryButton type="button" onClick={save} disabled={!canSave}>
                {busy ? 'Saving…' : 'Change password'}
              </PrimaryButton>
              <Button variant="ghost" size="sm" onClick={close}>
                Cancel
              </Button>
            </div>
          </div>
        )}

        {mode === 'code' && (
          <div className="mt-2 max-w-sm space-y-3">
            <InfoNote>
              We emailed a code to{' '}
              <span className="font-medium text-fg">{customer.email}</span>. It
              confirms it&apos;s you.
            </InfoNote>
            <TextField
              label="Verification code"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={8}
              placeholder="Enter the code"
              icon={<ShieldIcon />}
              value={code}
              onChange={(e) => {
                setError('')
                setCode(e.target.value.replace(/\D/g, ''))
              }}
              onKeyDown={enterSaves}
              autoFocus
              className="tracking-[0.3em]"
            />
            {newPasswordField}
            {error && <ErrorNote>{error}</ErrorNote>}
            <div className="flex flex-wrap items-center gap-3">
              <PrimaryButton type="button" onClick={save} disabled={!canSave}>
                {busy ? 'Saving…' : isSet ? 'Reset password' : 'Set password'}
              </PrimaryButton>
              <Button variant="ghost" size="sm" onClick={sendCode} disabled={sending}>
                {sending ? 'Sending…' : 'Resend code'}
              </Button>
              <Button variant="ghost" size="sm" onClick={close}>
                Cancel
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Link a missing mobile number or email (one-time code)               */
/* ------------------------------------------------------------------ */

const LINK_COPY = {
  phone: {
    label: 'Mobile number',
    empty: 'No mobile number linked yet.',
    help: 'Link your number to also sign in with an SMS one-time code. A number can be linked to only one UnieMax account.',
    button: 'Link mobile number',
  },
  email: {
    label: 'Email',
    empty: 'No email linked yet.',
    help: 'Add your email to this account. We email a code to confirm it is yours. An email can be linked to only one UnieMax account.',
    button: 'Link email',
  },
} as const

/**
 * The row chrome around the shared `VerifyPhoneForm` / `VerifyEmailForm`,
 * which own the actual two-step link flow. Collapsed to a prompt until the
 * customer opts in, so an account that already has the identifier never
 * shows a form at all.
 */
function LinkSection({
  kind,
  onLinked,
}: {
  kind: 'phone' | 'email'
  onLinked: (customer: Customer) => void
}) {
  const [step, setStep] = useState<'idle' | 'form'>('idle')
  const copy = LINK_COPY[kind]
  const Form = kind === 'phone' ? VerifyPhoneForm : VerifyEmailForm

  return (
    <div className="flex items-start gap-3 py-4 first:pt-0 last:pb-0">
      <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-surface-alt text-muted">
        {kind === 'phone' ? (
          <PhoneCallIcon className="h-4 w-4" />
        ) : (
          <MailIcon className="h-4 w-4" />
        )}
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-xs font-medium text-muted">{copy.label}</p>

        {step === 'idle' && (
          <>
            <p className="mt-0.5 text-sm text-muted">{copy.empty}</p>
            <p className="mt-1 text-xs text-muted">{copy.help}</p>
            <Button variant="secondary" size="sm"
              onClick={() => setStep('form')}
              className="mt-3"
            >
              {kind === 'phone' ? <PhoneIcon /> : <FormMailIcon />}
              {copy.button}
            </Button>
          </>
        )}

        {step === 'form' && (
          <div className="mt-2">
            <Form onVerified={onLinked} onCancel={() => setStep('idle')} />
          </div>
        )}
      </div>
    </div>
  )
}
