import { Brand } from './Brand';
import React, { useEffect, useState } from 'react';
import type { ConfirmationResult, MultiFactorResolver } from 'firebase/auth';
import { KeyRound, Mail, Phone, ShieldCheck, X } from 'lucide-react';
import {
  appCheckConfigured,
  cloudConfigured,
  confirmParentPhoneOtp,
  MfaChallengeRequiredError,
  phoneAuthEnabled,
  registerStaffWithEmail,
  requestStaffPasswordReset,
  resolveMfaSignInWithSmsCode,
  resolveMfaSignInWithSmsStart,
  resolveMfaSignInWithTotp,
  signInWithGoogle,
  signInWithStaffEmail,
  startParentPhoneOtp,
} from '../lib/firebase';

interface AuthModalProps {
  open: boolean;
  onClose: () => void;
  onSuccess?: () => void;
}

export const AuthModal: React.FC<AuthModalProps> = ({ open, onClose, onSuccess }) => {
  const [mode, setMode] = useState<'staff_email' | 'google' | 'parent_phone'>('staff_email');
  const [emailAction, setEmailAction] = useState<'signin' | 'signup' | 'reset'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [phone, setPhone] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [phoneConfirmation, setPhoneConfirmation] = useState<ConfirmationResult | null>(null);

  const [mfaResolver, setMfaResolver] = useState<MultiFactorResolver | null>(null);
  const [mfaVerificationId, setMfaVerificationId] = useState<string | null>(null);
  const [mfaOtp, setMfaOtp] = useState('');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setError(null);
      setNotice(null);
      setMfaResolver(null);
      setMfaVerificationId(null);
      setMfaOtp('');
      setPhoneConfirmation(null);
      setOtpCode('');
    }
  }, [open]);

  if (!open) return null;

  function completeSuccess() {
    onSuccess?.();
    onClose();
  }

  function handleAuthFailure(err: unknown) {
    if (err instanceof MfaChallengeRequiredError) {
      setMfaResolver(err.resolver);
      setError(null);
      setNotice('Two-step verification required. Enter your authenticator or SMS code.');
      return;
    }
    setError(err instanceof Error ? err.message : 'Authentication failed.');
  }

  async function handleGoogleLogin() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await signInWithGoogle();
      completeSuccess();
    } catch (err) {
      handleAuthFailure(err);
    } finally {
      setBusy(false);
    }
  }

  async function handleStaffEmailSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (emailAction === 'reset') {
        await requestStaffPasswordReset(email);
        setNotice('Password reset instructions sent if the account exists.');
        return;
      }
      if (emailAction === 'signup') {
        await registerStaffWithEmail(email, password);
        setNotice('Staff account created. Verify your inbox link, then click Continue.');
        completeSuccess();
        return;
      }
      const res = await signInWithStaffEmail(email, password);
      if (!res.emailVerified) {
        setNotice('Signed in, but your email is unverified. Check your inbox verification link before accessing tenant APIs.');
      }
      completeSuccess();
    } catch (err) {
      handleAuthFailure(err);
    } finally {
      setBusy(false);
    }
  }

  async function handleSendParentOtp(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const { confirmationResult } = await startParentPhoneOtp(phone, 'eduyield-phone-recaptcha');
      setPhoneConfirmation(confirmationResult);
      setNotice('OTP dispatched to parent mobile number.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start Phone OTP.');
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmParentOtp(e: React.FormEvent) {
    e.preventDefault();
    if (!phoneConfirmation) return;
    setBusy(true);
    setError(null);
    try {
      await confirmParentPhoneOtp(phoneConfirmation, otpCode);
      completeSuccess();
    } catch (err) {
      handleAuthFailure(err);
    } finally {
      setBusy(false);
    }
  }

  async function handleVerifyMfaChallenge(e: React.FormEvent) {
    e.preventDefault();
    if (!mfaResolver) return;
    setBusy(true);
    setError(null);
    try {
      const firstHint = mfaResolver.hints[0];
      if (firstHint?.factorId === 'totp') {
        await resolveMfaSignInWithTotp(mfaResolver, firstHint.uid, mfaOtp);
        completeSuccess();
        return;
      }
      if (mfaVerificationId) {
        await resolveMfaSignInWithSmsCode(mfaResolver, mfaVerificationId, mfaOtp);
        completeSuccess();
        return;
      }
      const { verificationId } = await resolveMfaSignInWithSmsStart(mfaResolver, 0, 'eduyield-phone-recaptcha');
      setMfaVerificationId(verificationId);
      setNotice('SMS verification code sent to enrolled phone.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'MFA verification failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
      className="ey-auth-overlay fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
    >
      <div className="ey-auth-card bg-white border border-slate-200 rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl text-slate-900">
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="ey-auth-brand"><Brand /></div>
            <h2 id="auth-modal-title" className="text-lg font-bold text-slate-900">
              Welcome to EduYield
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Choose your sign-in method. Staff and approved guardians have separate access.
            </p>
          </div>
          <button
            type="button"
            aria-label="Close sign in dialog"
            onClick={onClose}
            className="p-1.5 text-slate-500 hover:text-slate-900 rounded-md"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {!cloudConfigured && (
          <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
            This environment is demo-only. You can explore fictional records without an account. <button type="button" className="nx-text-action" onClick={onClose}>Return to demo options</button>
          </div>
        )}

        {error && (
          <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
            {error}
          </div>
        )}
        {notice && (
          <div role="status" className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-900">
            {notice}
          </div>
        )}

        <div id="eduyield-phone-recaptcha" className="hidden" />

        {mfaResolver ? (
          <form onSubmit={handleVerifyMfaChallenge} className="space-y-3 text-xs">
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex items-center gap-2 text-slate-700">
              <ShieldCheck className="w-4 h-4 text-[#0F4C3A] shrink-0" />
              <span>
                Enrolled factor:{' '}
                <strong>{mfaResolver.hints[0]?.displayName || mfaResolver.hints[0]?.factorId || 'MFA'}</strong>
              </span>
            </div>
            {(mfaResolver.hints[0]?.factorId === 'totp' || mfaVerificationId) && (
              <label className="block font-medium text-slate-700">
                6-Digit Verification Code
                <input
                  required
                  minLength={6}
                  maxLength={8}
                  value={mfaOtp}
                  onChange={(e) => setMfaOtp(e.target.value)}
                  placeholder="123456"
                  className="mt-1 w-full border border-slate-200 rounded-lg p-2.5 font-mono-num"
                />
              </label>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setMfaResolver(null)}
                className="px-3 py-2 border border-slate-200 rounded-lg"
              >
                Back
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 font-semibold text-white bg-[#0F4C3A] rounded-lg"
              >
                {mfaResolver.hints[0]?.factorId !== 'totp' && !mfaVerificationId
                  ? 'Send SMS Code'
                  : 'Verify & Sign In'}
              </button>
            </div>
          </form>
        ) : (
          <>
            <div className="grid grid-cols-3 gap-1.5 bg-slate-100 p-1 rounded-lg text-xs font-medium">
              <button
                type="button"
                onClick={() => setMode('staff_email')}
                className={`py-1.5 px-2 rounded-md flex items-center justify-center gap-1 ${
                  mode === 'staff_email' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                <Mail className="w-3.5 h-3.5" />
                Email Sign-In
              </button>
              <button
                type="button"
                onClick={() => setMode('google')}
                className={`py-1.5 px-2 rounded-md flex items-center justify-center gap-1 ${
                  mode === 'google' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                <KeyRound className="w-3.5 h-3.5" />
                Google
              </button>
              <button
                type="button"
                onClick={() => setMode('parent_phone')}
                className={`py-1.5 px-2 rounded-md flex items-center justify-center gap-1 ${
                  mode === 'parent_phone' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                <Phone className="w-3.5 h-3.5" />
                Parent OTP
              </button>
            </div>

            {mode === 'staff_email' && (
              <form onSubmit={handleStaffEmailSubmit} className="space-y-3 text-xs">
                <label className="block font-medium text-slate-700">
                  Email Address (Staff or Invited Parent)
                  <input
                    required
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="name@school.edu.in or parent@example.com"
                    className="mt-1 w-full border border-slate-200 rounded-lg p-2.5"
                  />
                </label>
                {emailAction !== 'reset' && (
                  <label className="block font-medium text-slate-700">
                    Password
                    <input
                      required
                      type="password"
                      minLength={8}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Minimum 8 characters"
                      className="mt-1 w-full border border-slate-200 rounded-lg p-2.5"
                    />
                  </label>
                )}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="flex gap-3 text-[11px] text-[#0F4C3A]">
                    <button
                      type="button"
                      onClick={() => setEmailAction(emailAction === 'signup' ? 'signin' : 'signup')}
                      className="underline"
                    >
                      {emailAction === 'signup' ? 'Already have account?' : 'Create / activate account'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setEmailAction(emailAction === 'reset' ? 'signin' : 'reset')}
                      className="underline"
                    >
                      {emailAction === 'reset' ? 'Back to sign in' : 'Forgot password'}
                    </button>
                  </div>
                  <button
                    type="submit"
                    disabled={!cloudConfigured || busy}
                    className="px-4 py-2 font-semibold text-white bg-[#0F4C3A] rounded-lg disabled:opacity-50"
                  >
                    {emailAction === 'signup'
                      ? 'Register & Verify Email'
                      : emailAction === 'reset'
                        ? 'Send Reset Link'
                        : 'Sign In'}
                  </button>
                </div>
              </form>
            )}

            {mode === 'google' && (
              <div className="space-y-3 text-xs">
                <p className="text-slate-600">
                  Use Google Workspace or verified institutional Gmail via Firebase popup authentication.
                </p>
                <button
                  type="button"
                  disabled={!cloudConfigured || busy}
                  onClick={() => void handleGoogleLogin()}
                  className="w-full py-2.5 px-4 font-semibold text-white bg-[#0F4C3A] hover:bg-[#0B3B2D] rounded-lg disabled:opacity-50"
                >
                  Continue with Google
                </button>
              </div>
            )}

            {mode === 'parent_phone' && (
              <div className="space-y-3 text-xs">
                {!phoneAuthEnabled ? (
                  <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-slate-700 space-y-1.5">
                    <div className="font-semibold text-slate-900">Guardian Phone OTP is Feature-Gated Off</div>
                    <p>
                      Phone OTP (<code className="font-mono">ENABLE_PHONE_AUTH=false</code>) remains disabled until
                      Firebase App Check (<code className="font-mono">VITE_FIREBASE_APP_CHECK_SITE_KEY</code>) and
                      Indian carrier SMS / DLT sender checks are verified in staging.
                    </p>
                    <p className="text-[11px] text-slate-600">
                      Invited parents can already sign in via the <strong>Email Sign-In</strong> tab using their invited email address (or <strong>Google</strong> if enabled).
                    </p>
                  </div>
                ) : !phoneConfirmation ? (
                  <form onSubmit={handleSendParentOtp} className="space-y-3">
                    <label className="block font-medium text-slate-700">
                      Guardian Mobile (+91)
                      <input
                        required
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        placeholder="+91 9876543210"
                        className="mt-1 w-full border border-slate-200 rounded-lg p-2.5 font-mono-num"
                      />
                    </label>
                    <p className="text-[11px] text-slate-500">
                      Protected by {appCheckConfigured ? 'Firebase App Check + invisible reCAPTCHA' : 'invisible reCAPTCHA'}.
                    </p>
                    <button
                      type="submit"
                      disabled={!cloudConfigured || busy}
                      className="w-full py-2 font-semibold text-white bg-[#0F4C3A] rounded-lg disabled:opacity-50"
                    >
                      Send OTP
                    </button>
                  </form>
                ) : (
                  <form onSubmit={handleConfirmParentOtp} className="space-y-3">
                    <label className="block font-medium text-slate-700">
                      6-Digit SMS OTP
                      <input
                        required
                        minLength={6}
                        maxLength={6}
                        value={otpCode}
                        onChange={(e) => setOtpCode(e.target.value)}
                        className="mt-1 w-full border border-slate-200 rounded-lg p-2.5 font-mono-num"
                      />
                    </label>
                    <button
                      type="submit"
                      disabled={busy}
                      className="w-full py-2 font-semibold text-white bg-[#0F4C3A] rounded-lg disabled:opacity-50"
                    >
                      Verify OTP &amp; Continue
                    </button>
                  </form>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};
