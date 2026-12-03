import React, { useEffect, useMemo, useState } from 'react';
import {
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut,
  type User,
} from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import {
  auth,
  db,
  firebaseConfigStatus,
  formatFirebaseAuthError,
  isOwnerUserEmail,
} from '../lib/firebase.ts';
import {
  addStaffAdmin,
  approveBookingAdmin,
  buildCustomerBookingWhatsAppUrl,
  buildCustomerQuoteWhatsAppUrl,
  changeStaffPasscodeInFirestore,
  convertQuoteToShipmentAdmin,
  declineBookingAdmin,
  deleteQuoteAdmin,
  formatSubmissionTime,
  getFirestoreTimestampMs,
  getStaffSecurityDoc,
  listStaffAdmins,
  recoverStaffPasscodeWithCodeInFirestore,
  regenerateStaffRecoveryCodesInFirestore,
  removeStaffAdmin,
  setupStaffPasscodeInFirestore,
  subscribeAdminBookings,
  subscribeAdminQuotes,
  subscribeAdminShipments,
  updateQuoteAdmin,
  updateShipmentMilestoneAdmin,
} from '../lib/logisticsDb.ts';
import type {
  AdminUserRecord,
  BookingRecord,
  QuoteRecord,
  QuoteStatus,
  Shipment,
  ShipmentStatus,
  StaffSecurityDoc,
} from '../types.ts';

interface OperationsPortalProps {
  user: User | null;
  isAdmin: boolean;
  authReady: boolean;
  onQuickTrack: (code: string) => void;
  onAddRecentTrack: (code: string) => void;
  authNotice: string;
  onClearAuthNotice: () => void;
  onRefreshAuth?: () => Promise<void>;
}

type OpsTab = 'inbox' | 'quotes' | 'shipments' | 'security';
type InboxTypeFilter = 'all' | 'quote' | 'booking';
type InboxStatusFilter = 'all' | 'pending';

type IncomingRequestEntry =
  | {
      kind: 'quote';
      id: string;
      refCode: string;
      createdMs: number;
      submittedLabel: string;
      customerName: string;
      phone: string;
      service: string;
      routeLabel: string;
      priceKes: number;
      status: string;
      notes: string;
      quote: QuoteRecord;
    }
  | {
      kind: 'booking';
      id: string;
      refCode: string;
      createdMs: number;
      submittedLabel: string;
      customerName: string;
      phone: string;
      service: string;
      routeLabel: string;
      priceKes: number;
      status: string;
      notes: string;
      booking: BookingRecord;
    };

const QUOTE_STATUSES: QuoteStatus[] = ['Pending Approval', 'Quoted', 'Approved', 'Converted', 'Closed'];
const SHIPMENT_STATUSES: ShipmentStatus[] = [
  'Order Received',
  'Picked Up',
  'In Transit',
  'Customs Clearance',
  'Out for Delivery',
  'Delivered',
];

const STRONG_PASSWORD_REGEX = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{8,}$/;

interface PasswordStrengthResult {
  hasMinLength: boolean;
  hasUpper: boolean;
  hasLower: boolean;
  hasNumber: boolean;
  hasSpecial: boolean;
  score: number;
  label: 'Empty' | 'Weak' | 'Fair' | 'Strong';
  isStrong: boolean;
}

function evaluatePasswordStrength(password: string): PasswordStrengthResult {
  const hasMinLength = /^.{8,}$/.test(password);
  const hasUpper = /[A-Z]/.test(password);
  const hasLower = /[a-z]/.test(password);
  const hasNumber = /\d/.test(password);
  const hasSpecial = /[^A-Za-z0-9]/.test(password);
  const score = [hasMinLength, hasUpper, hasLower, hasNumber, hasSpecial].filter(Boolean).length;
  const isStrong = STRONG_PASSWORD_REGEX.test(password);
  const label: PasswordStrengthResult['label'] = !password ? 'Empty' : isStrong ? 'Strong' : score >= 3 ? 'Fair' : 'Weak';
  return { hasMinLength, hasUpper, hasLower, hasNumber, hasSpecial, score, label, isStrong };
}

function csvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

function PasswordStrengthMeter({ password, labelPrefix = 'Password strength' }: { password: string; labelPrefix?: string }) {
  if (!password) return null;
  const res = evaluatePasswordStrength(password);
  const color = res.isStrong ? '#16a34a' : res.label === 'Fair' ? '#d97706' : '#dc2626';
  return (
    <div style={{ textAlign: 'left', fontSize: '12px', padding: '8px 10px', borderRadius: '8px', background: '#f8fafc', border: `1px solid ${color}` }}>
      <div style={{ fontWeight: 700, color, marginBottom: '4px' }}>{labelPrefix}: {res.label} ({res.score}/5)</div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', color: '#475569' }}>
        <span style={{ color: res.hasMinLength ? '#16a34a' : '#dc2626' }}>{res.hasMinLength ? '✓' : '✗'} 8+ chars</span>
        <span style={{ color: res.hasUpper ? '#16a34a' : '#dc2626' }}>{res.hasUpper ? '✓' : '✗'} Uppercase</span>
        <span style={{ color: res.hasLower ? '#16a34a' : '#dc2626' }}>{res.hasLower ? '✓' : '✗'} Lowercase</span>
        <span style={{ color: res.hasNumber ? '#16a34a' : '#dc2626' }}>{res.hasNumber ? '✓' : '✗'} Number</span>
        <span style={{ color: res.hasSpecial ? '#16a34a' : '#dc2626' }}>{res.hasSpecial ? '✓' : '✗'} Symbol</span>
      </div>
    </div>
  );
}

export function OperationsPortal({
  user,
  isAdmin,
  authReady,
  onQuickTrack,
  onAddRecentTrack,
  authNotice,
  onClearAuthNotice,
  onRefreshAuth,
}: OperationsPortalProps) {
  const [activeTab, setActiveTab] = useState<OpsTab>('inbox');
  const [quotes, setQuotes] = useState<QuoteRecord[]>([]);
  const [bookings, setBookings] = useState<BookingRecord[]>([]);
  const [shipments, setShipments] = useState<Shipment[]>([]);
  const [authMode, setAuthMode] = useState<'email' | 'reset'>('email');
  const [authAction, setAuthAction] = useState<'email' | 'reset' | 'verify' | null>(null);
  const [inboxTypeFilter, setInboxTypeFilter] = useState<InboxTypeFilter>('all');
  const [inboxStatusFilter, setInboxStatusFilter] = useState<InboxStatusFilter>('all');
  const [inboxSearch, setInboxSearch] = useState('');
  const [quoteStatusFilter, setQuoteStatusFilter] = useState<'all' | 'Pending Approval' | 'Approved' | 'done'>('all');
  const [quoteSearch, setQuoteSearch] = useState('');
  const [confirmDeleteQuoteRef, setConfirmDeleteQuoteRef] = useState('');
  const [focusedItemId, setFocusedItemId] = useState('');
  const [emailInput, setEmailInput] = useState('');
  const [passInput, setPassInput] = useState('');
  const [authError, setAuthError] = useState('');
  const [authSuccess, setAuthSuccess] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [opsNotice, setOpsNotice] = useState('');
  const [busyKey, setBusyKey] = useState('');
  const [quoteDrafts, setQuoteDrafts] = useState<Record<string, { status: QuoteStatus; quotedPriceKes: string; staffNote: string }>>({});
  const [shipDrafts, setShipDrafts] = useState<Record<string, { status: ShipmentStatus; location: string; eta: string; statusDetail: string }>>({});
  const [securityDoc, setSecurityDoc] = useState<StaffSecurityDoc | null>(null);
  const [securityLoading, setSecurityLoading] = useState(false);
  const [visibleRecoveryCodes, setVisibleRecoveryCodes] = useState<string[]>([]);
  const [setupPass, setSetupPass] = useState('');
  const [setupPassConf, setSetupPassConf] = useState('');
  const [curPass, setCurPass] = useState('');
  const [newPass, setNewPass] = useState('');
  const [newPassConf, setNewPassConf] = useState('');
  const [recoverCode, setRecoverCode] = useState('');
  const [recoverNewPass, setRecoverNewPass] = useState('');
  const [recoverNewPassConf, setRecoverNewPassConf] = useState('');
  const [regenPass, setRegenPass] = useState('');
  const [securityErr, setSecurityErr] = useState('');
  const [staffAdmins, setStaffAdmins] = useState<AdminUserRecord[]>([]);
  const [newAdminUid, setNewAdminUid] = useState('');
  const [newAdminEmail, setNewAdminEmail] = useState('');
  const isOwner = Boolean(user?.emailVerified && isOwnerUserEmail(user.email));

  function flashNotice(text: string) {
    setOpsNotice(text);
    setTimeout(() => setOpsNotice((prev) => (prev === text ? '' : prev)), 4500);
  }

  useEffect(() => {
    if (!isAdmin) {
      setQuotes([]); setBookings([]); setShipments([]); setSecurityDoc(null); setVisibleRecoveryCodes([]);
      return;
    }
    const unsubQuotes = subscribeAdminQuotes(setQuotes, (err) => flashNotice(err.message));
    const unsubBookings = subscribeAdminBookings(setBookings, (err) => flashNotice(err.message));
    const unsubShipments = subscribeAdminShipments(setShipments, (err) => flashNotice(err.message));
    setSecurityLoading(true);
    getStaffSecurityDoc().then((d) => setSecurityDoc(d)).catch((err) => flashNotice(err instanceof Error ? err.message : 'Could not load security settings.')).finally(() => setSecurityLoading(false));
    if (isOwner) { listStaffAdmins().then(setStaffAdmins).catch(() => {}); }
    return () => { unsubQuotes(); unsubBookings(); unsubShipments(); };
  }, [isAdmin, isOwner]);

  const bookingsByTrack = useMemo(() => {
    const map = new Map<string, BookingRecord>();
    bookings.forEach((b) => map.set(b.trackingNumber, b));
    return map;
  }, [bookings]);

  const stats = useMemo(
    () => ({
      pendingQuotes: quotes.filter((q) => q.status === 'Pending Approval').length,
      pendingBookings: bookings.filter((b) => b.status === 'Pending Approval').length,
      activeShipments: shipments.filter((s) => s.approved && s.status !== 'Delivered').length,
      totalBookings: bookings.length,
    }),
    [quotes, bookings, shipments]
  );

  const incomingRequests = useMemo<IncomingRequestEntry[]>(() => {
    const quoteItems: IncomingRequestEntry[] = quotes.map((q) => ({
      kind: 'quote',
      id: `quote-card-${q.quoteRef}`,
      refCode: q.quoteRef,
      createdMs: getFirestoreTimestampMs(q.createdAt) || getFirestoreTimestampMs(q.updatedAt),
      submittedLabel: formatSubmissionTime(q.createdAt, q.updatedAt),
      customerName: q.name,
      phone: q.phone,
      service: q.service,
      routeLabel: q.from || q.to ? `${q.from || 'Origin TBD'} → ${q.to || 'Destination TBD'}` : 'Route not specified',
      priceKes: q.quotedPriceKes > 0 ? q.quotedPriceKes : q.estimatedPriceKes,
      status: q.status,
      notes: q.notes || q.staffNote || '',
      quote: q,
    }));

    const bookingItems: IncomingRequestEntry[] = bookings.map((b) => ({
      kind: 'booking',
      id: `shipment-card-${b.trackingNumber}`,
      refCode: b.bookingRef,
      createdMs: getFirestoreTimestampMs(b.createdAt) || getFirestoreTimestampMs(b.updatedAt),
      submittedLabel: formatSubmissionTime(b.createdAt, b.updatedAt),
      customerName: b.name,
      phone: b.phone,
      service: b.service,
      routeLabel: `${b.pickup} → ${b.delivery}`,
      priceKes: b.estimatedPriceKes,
      status: b.status,
      notes: b.notes || '',
      booking: b,
    }));

    return [...quoteItems, ...bookingItems].sort((a, b) => {
      const diff = b.createdMs - a.createdMs;
      return diff !== 0 ? diff : b.refCode.localeCompare(a.refCode);
    });
  }, [quotes, bookings]);

  const filteredIncomingRequests = useMemo(() => {
    const term = inboxSearch.trim().toLowerCase();
    return incomingRequests.filter((entry) => {
      if (inboxTypeFilter !== 'all' && entry.kind !== inboxTypeFilter) return false;
      if (inboxStatusFilter === 'pending' && entry.status !== 'Pending Approval') return false;
      if (!term) return true;
      const haystack = [
        entry.refCode,
        entry.kind === 'booking' ? entry.booking.trackingNumber : entry.quote.convertedTrackingNumber,
        entry.customerName,
        entry.phone,
        entry.service,
        entry.routeLabel,
        entry.status,
        entry.notes,
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(term);
    });
  }, [incomingRequests, inboxTypeFilter, inboxStatusFilter, inboxSearch]);

  const filteredQuotes = useMemo(() => {
    const term = quoteSearch.trim().toLowerCase();
    return quotes.filter((q) => {
      if (quoteStatusFilter === 'Pending Approval' && q.status !== 'Pending Approval') return false;
      if (quoteStatusFilter === 'Approved' && q.status !== 'Approved') return false;
      if (quoteStatusFilter === 'done' && q.status !== 'Converted' && q.status !== 'Closed') return false;
      if (!term) return true;
      return [q.quoteRef, q.name, q.phone, q.service, q.from, q.to, q.notes, q.staffNote, q.status]
        .join(' ')
        .toLowerCase()
        .includes(term);
    });
  }, [quotes, quoteStatusFilter, quoteSearch]);

  function jumpToItem(tab: OpsTab, elementId: string) {
    setActiveTab(tab);
    setFocusedItemId(elementId);
    setTimeout(() => {
      const el = document.getElementById(elementId);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }, 60);
    setTimeout(() => {
      setFocusedItemId((prev) => (prev === elementId ? '' : prev));
    }, 3200);
  }

  function ensureAuthClientReady(): boolean {
    if (!firebaseConfigStatus.ok || !auth) {
      setAuthError(firebaseConfigStatus.error || `Missing Firebase configuration (${firebaseConfigStatus.missingFields.join(', ')}). Check Vercel Environment Variables.`);
      return false;
    }
    if (!authReady) { setAuthError('Auth client is still initializing. Wait a moment and try again.'); return false; }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) { setAuthError('No internet connection detected.'); return false; }
    return true;
  }

  async function handleEmailSignIn(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(''); setAuthSuccess(''); onClearAuthNotice();
    if (!ensureAuthClientReady()) return;
    const trimmedEmail = emailInput.trim().toLowerCase();
    if (!trimmedEmail || !passInput) { setAuthError('Enter both your staff email address and password.'); return; }
    setAuthBusy(true); setAuthAction('email');
    try {
      const cred = await signInWithEmailAndPassword(auth, trimmedEmail, passInput);
      setPassInput('');
      if (!cred.user.emailVerified) {
        setAuthSuccess('Signed in, but email not verified. Please verify your email, then Refresh Access.');
        return;
      }
      if (isOwnerUserEmail(cred.user.email)) {
        return;
      }
      if (!db) throw new Error('Firestore not initialized');
      const snap = await getDoc(doc(db, 'admins', cred.user.uid));
      const data = snap.data();
      if (!snap.exists() || data?.role !== 'staff administrator') {
        await signOut(auth);
        setAuthError('Access denied: this account is not a staff administrator. Ask the owner to add you in Firestore /admins.');
        return;
      }
    } catch (err) {
      setAuthError(formatFirebaseAuthError(err));
    } finally { setAuthBusy(false); setAuthAction(null); }
  }

  async function handlePasswordResetEmail(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(''); setAuthSuccess(''); onClearAuthNotice();
    if (!ensureAuthClientReady()) return;
    const trimmedEmail = emailInput.trim();
    if (!trimmedEmail) { setAuthError('Please enter your staff email address to receive a password reset link.'); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) { setAuthError('Please enter a valid staff email address.'); return; }
    setAuthBusy(true); setAuthAction('reset');
    try {
      await sendPasswordResetEmail(auth, trimmedEmail);
      setAuthSuccess(`Password reset link sent to ${trimmedEmail}. Check inbox + spam, then sign in with new password.`);
      setPassInput('');
    } catch (err) { setAuthError(formatFirebaseAuthError(err)); } finally { setAuthBusy(false); setAuthAction(null); }
  }

  async function handleSendVerificationEmail() {
    if (!user) return;
    setAuthError(''); setAuthSuccess(''); setAuthBusy(true); setAuthAction('verify');
    try {
      await sendEmailVerification(user);
      setAuthSuccess(`Verification link sent to ${user.email}. Click link, then Refresh Access.`);
    } catch (err) { setAuthError(formatFirebaseAuthError(err)); } finally { setAuthBusy(false); setAuthAction(null); }
  }

  async function handleRefreshVerification() {
    setAuthError(''); setAuthSuccess(''); setAuthBusy(true); setAuthAction('verify');
    try { if (onRefreshAuth) await onRefreshAuth(); } catch (err) { setAuthError(formatFirebaseAuthError(err)); } finally { setAuthBusy(false); setAuthAction(null); }
  }

  async function handleSignOut() {
    if (auth) {
      await signOut(auth);
    }
    setActiveTab('inbox');
    setVisibleRecoveryCodes([]);
    setAuthError('');
    setAuthSuccess('');
  }

  function handleExportCsv() {
    const rowsToExport = activeTab === 'inbox' ? filteredIncomingRequests : incomingRequests;
    if (rowsToExport.length === 0) {
      flashNotice('No quote or booking requests available to export.');
      return;
    }

    const headers = [
      'Request Type',
      'Reference',
      'Tracking Number',
      'Submitted At',
      'Status',
      'Customer Name',
      'Phone',
      'Service',
      'Route',
      'Pickup Date',
      'Pickup Time',
      'Estimated Price (KES)',
      'Quoted Price (KES)',
      'Client Notes',
      'Staff Note',
    ];

    const csvRows = rowsToExport.map((entry) => {
      if (entry.kind === 'quote') {
        const q = entry.quote;
        return [
          'Quote Request',
          q.quoteRef,
          q.convertedTrackingNumber || '',
          entry.submittedLabel,
          q.status,
          q.name,
          q.phone,
          q.service,
          entry.routeLabel,
          '',
          '',
          q.estimatedPriceKes > 0 ? q.estimatedPriceKes : '',
          q.quotedPriceKes > 0 ? q.quotedPriceKes : '',
          q.notes || '',
          q.staffNote || '',
        ]
          .map(csvCell)
          .join(',');
      }

      const b = entry.booking;
      return [
        'Pickup Booking',
        b.bookingRef,
        b.trackingNumber,
        entry.submittedLabel,
        b.status,
        b.name,
        b.phone,
        b.service,
        entry.routeLabel,
        b.date,
        b.time,
        b.estimatedPriceKes > 0 ? b.estimatedPriceKes : '',
        '',
        b.notes || '',
        '',
      ]
        .map(csvCell)
        .join(',');
    });

    const csvContent = '\uFEFF' + [headers.map(csvCell).join(','), ...csvRows].join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const dateStamp = new Date().toISOString().slice(0, 10);
    link.href = url;
    link.download = `nuru-requests-log-${dateStamp}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);

    flashNotice(`Exported ${rowsToExport.length} request${rowsToExport.length === 1 ? '' : 's'} to CSV.`);
  }

  async function refreshSecurityDoc() {
    const docData = await getStaffSecurityDoc();
    setSecurityDoc(docData);
  }

  async function handleSetupPasscode(e: React.FormEvent) {
    e.preventDefault(); setSecurityErr('');
    if (!evaluatePasswordStrength(setupPass.trim()).isStrong) { setSecurityErr('Passcode must be 8+ chars with uppercase, lowercase, number, symbol.'); return; }
    if (setupPass.trim() !== setupPassConf.trim()) { setSecurityErr('Passcodes do not match.'); return; }
    setBusyKey('setup-pass');
    try { const codes = await setupStaffPasscodeInFirestore(setupPass.trim()); setVisibleRecoveryCodes(codes); setSetupPass(''); setSetupPassConf(''); await refreshSecurityDoc(); flashNotice('Staff passcode saved! Store your 6 recovery codes safely.'); } catch (err) { setSecurityErr(err instanceof Error ? err.message : 'Failed to save passcode.'); } finally { setBusyKey(''); }
  }

  async function handleChangePasscode(e: React.FormEvent) {
    e.preventDefault(); setSecurityErr('');
    if (!evaluatePasswordStrength(newPass.trim()).isStrong) { setSecurityErr('New passcode must be 8+ chars with uppercase, lowercase, number, symbol.'); return; }
    if (newPass.trim() !== newPassConf.trim()) { setSecurityErr('New passcodes do not match.'); return; }
    setBusyKey('change-pass');
    try { await changeStaffPasscodeInFirestore(curPass.trim(), newPass.trim()); setCurPass(''); setNewPass(''); setNewPassConf(''); await refreshSecurityDoc(); flashNotice('Staff passcode updated.'); } catch (err) { setSecurityErr(err instanceof Error ? err.message : 'Failed to change passcode.'); } finally { setBusyKey(''); }
  }

  async function handleRecoverPasscode(e: React.FormEvent) {
    e.preventDefault(); setSecurityErr('');
    if (!evaluatePasswordStrength(recoverNewPass.trim()).isStrong) { setSecurityErr('New passcode must be 8+ chars with uppercase, lowercase, number, symbol.'); return; }
    if (recoverNewPass.trim() !== recoverNewPassConf.trim()) { setSecurityErr('New passcodes do not match.'); return; }
    setBusyKey('recover-pass');
    try { const remaining = await recoverStaffPasscodeWithCodeInFirestore(recoverCode.trim(), recoverNewPass.trim()); setRecoverCode(''); setRecoverNewPass(''); setRecoverNewPassConf(''); await refreshSecurityDoc(); flashNotice(`Passcode reset! Remaining codes: ${remaining}.`); } catch (err) { setSecurityErr(err instanceof Error ? err.message : 'Recovery failed.'); } finally { setBusyKey(''); }
  }

  async function handleRegenerateCodes(e: React.FormEvent) {
    e.preventDefault(); setSecurityErr(''); setBusyKey('regen-codes');
    try { const codes = await regenerateStaffRecoveryCodesInFirestore(regenPass.trim()); setVisibleRecoveryCodes(codes); setRegenPass(''); await refreshSecurityDoc(); flashNotice('Generated 6 new recovery codes.'); } catch (err) { setSecurityErr(err instanceof Error ? err.message : 'Could not regenerate codes.'); } finally { setBusyKey(''); }
  }

  async function handleCopyRecoveryCodes() {
    if (!visibleRecoveryCodes.length) return;
    try { await navigator.clipboard.writeText(visibleRecoveryCodes.join('\n')); flashNotice('Recovery codes copied.'); } catch { flashNotice('Copy failed — record codes above.'); }
  }

  async function handleSendAuthReset() {
    if (!user?.email) return; setSecurityErr(''); setBusyKey('auth-reset');
    try { await sendPasswordResetEmail(auth, user.email); flashNotice(`Password reset email sent to ${user.email}.`); } catch (err) { setSecurityErr(formatFirebaseAuthError(err)); } finally { setBusyKey(''); }
  }

  async function handleAddStaffAdmin(e: React.FormEvent) {
    e.preventDefault(); setSecurityErr(''); setBusyKey('add-admin');
    try { await addStaffAdmin(newAdminUid, newAdminEmail); setNewAdminUid(''); setNewAdminEmail(''); setStaffAdmins(await listStaffAdmins()); flashNotice('Added staff administrator.'); } catch (err) { setSecurityErr(err instanceof Error ? err.message : 'Could not add staff admin.'); } finally { setBusyKey(''); }
  }

  async function handleRemoveStaffAdmin(uid: string) {
    setBusyKey(`rm-admin-${uid}`);
    try { await removeStaffAdmin(uid); setStaffAdmins(await listStaffAdmins()); flashNotice('Removed staff administrator.'); } catch (err) { setSecurityErr(err instanceof Error ? err.message : 'Could not remove staff admin.'); } finally { setBusyKey(''); }
  }

  return (
    <section id="operations-portal" className="ops-wrap" style={{ maxWidth: 'none' }}>
      <div className="ops-inner">
        <h2>Staff Operations Portal</h2>
        <p className="sub">Manage quotes, bookings, shipments, and staff security. Staff only — Email + Password + role: staff administrator.</p>
        <div className="ops-card">
          {!authReady ? (
            <div className="ops-auth"><p>Checking staff authentication...</p></div>
          ) : !user ? (
            <div className="ops-auth">
              <h3>Staff Sign In</h3>
              <p>Sign in with your staff Email &amp; Password. Your account must have role <b>staff administrator</b> in Firestore.</p>
              {!firebaseConfigStatus.ok && <div className="ops-error">{firebaseConfigStatus.error || `Missing Firebase config: ${firebaseConfigStatus.missingFields.join(', ')}.`}</div>}
              {(authError || authNotice) && <div className="ops-error">{authError || authNotice}</div>}
              {authSuccess && <div className="success-box" style={{ textAlign: 'left' }}><p style={{ marginTop: 0 }}>{authSuccess}</p></div>}
              {authMode === 'email' && (
                <form className="nuru-form" onSubmit={handleEmailSignIn} style={{ padding: 0, background: 'none' }}>
                  <input className="nuru-input" type="email" placeholder="Staff email address" value={emailInput} onChange={(e) => setEmailInput(e.target.value)} required />
                  <input className="nuru-input" type="password" placeholder="Password" value={passInput} onChange={(e) => setPassInput(e.target.value)} required />
                  <PasswordStrengthMeter password={passInput} />
                  <button type="submit" className="nuru-btn" disabled={authBusy} style={{ flex: 1 }}>{authBusy && authAction === 'email' ? 'Signing in...' : 'Sign In with Email'}</button>
                  <div style={{ textAlign: 'right', marginTop: '4px' }}>
                    <button type="button" className="ops-link-btn" onClick={() => { setAuthError(''); setAuthSuccess(''); setAuthMode('reset'); }}>Forgot Password? Reset via email</button>
                  </div>
                </form>
              )}
              {authMode === 'reset' && (
                <section className="ops-item" style={{ textAlign: 'left', marginTop: '8px' }}>
                  <div className="ops-item-title">Forgot Password</div>
                  <p className="ops-meta" style={{ margin: '4px 0 10px' }}>Enter staff email, we will send a Firebase password reset link. New password: 8+ chars, uppercase, lowercase, number, symbol.</p>
                  <form className="nuru-form" noValidate onSubmit={handlePasswordResetEmail} style={{ padding: 0, background: 'none' }}>
                    <label className="ops-meta" style={{ fontWeight: 600 }}>Staff Email Address</label>
                    <input className="nuru-input" type="email" autoComplete="email" placeholder="Enter your staff email address" value={emailInput} onChange={(e) => setEmailInput(e.target.value)} required />
                    <button type="submit" className="nuru-btn" disabled={authBusy}>{authBusy && authAction === 'reset' ? 'Sending...' : 'Send Password Reset Email'}</button>
                    <div className="ops-btn-row" style={{ justifyContent: 'space-between' }}>
                      <button type="button" className="ops-link-btn" onClick={() => { setAuthError(''); setAuthSuccess(''); setAuthMode('email'); }}>← Back to Email Sign In</button>
                    </div>
                  </form>
                </section>
              )}
            </div>
          ) : !isAdmin ? (
            <div className="ops-auth">
              <h3>{user.emailVerified ? 'Staff Authorization Required' : 'Email Verification Required'}</h3>
              <p>{user.emailVerified ? <>Signed in as <b>{user.email}</b>, no staff administrator access.</> : <>Signed in as <b>{user.email}</b>, email not verified yet.</>}</p>
              {authError && <div className="ops-error">{authError}</div>}
              {authSuccess && <div className="success-box" style={{ textAlign: 'left' }}><p style={{ marginTop: 0 }}>{authSuccess}</p></div>}
              {!user.emailVerified && (
                <div className="ops-btn-row">
                  <button type="button" className="ops-btn-primary" disabled={authBusy} onClick={handleSendVerificationEmail}>{authBusy && authAction === 'verify' ? 'Working...' : 'Send Verification Email'}</button>
                  <button type="button" className="ops-btn-gold" disabled={authBusy} onClick={handleRefreshVerification}>I Verified — Refresh Access</button>
                </div>
              )}
              <div className="ops-item"><span className="ops-meta">Your User ID (share with owner):</span><code style={{ fontSize: '12px', wordBreak: 'break-all', color: '#0B2A4A' }}>{user.uid}</code></div>
              <button type="button" className="nuru-btn" onClick={handleSignOut}>Sign Out</button>
            </div>
          ) : (
            <div>
              <div className="ops-topbar">
                <div>
                  <h3>Operations Dashboard</h3>
                  <span className="ops-meta">Signed in as {user.email} • Role: staff administrator</span>
                </div>
                <div className="ops-topbar-actions">
                  <button
                    type="button"
                    className="ops-btn-primary whitespace-nowrap disabled:opacity-55 disabled:cursor-not-allowed"
                    onClick={handleExportCsv}
                    disabled={incomingRequests.length === 0}
                  >
                    Export to CSV
                  </button>
                  <button type="button" className="ops-btn-secondary" onClick={handleSignOut}>
                    Sign Out
                  </button>
                </div>
              </div>

              {visibleRecoveryCodes.length > 0 && (
                <div className="recovery-banner"><h4>Save Your One-Time Recovery Codes</h4><p>Store these safely.</p><div className="recovery-codes-grid">{visibleRecoveryCodes.map((code) => <div key={code} className="recovery-code-pill">{code}</div>)}</div><div className="ops-btn-row"><button type="button" className="ops-btn-gold" onClick={handleCopyRecoveryCodes}>Copy All Codes</button><button type="button" className="ops-btn-secondary" onClick={() => setVisibleRecoveryCodes([])}>I Saved Them</button></div></div>
              )}
              <div className="ops-kpis">
                <div className="ops-kpi">
                  <strong>{stats.pendingQuotes}</strong>
                  <span>Pending Quotes</span>
                </div>
                <div className="ops-kpi">
                  <strong>{stats.pendingBookings}</strong>
                  <span>Pending Bookings</span>
                </div>
                <div className="ops-kpi">
                  <strong>{stats.activeShipments}</strong>
                  <span>Approved Active</span>
                </div>
                <div className="ops-kpi">
                  <strong>{stats.totalBookings}</strong>
                  <span>Total Bookings</span>
                </div>
              </div>
              <div className="ops-tabs">
                <button
                  type="button"
                  className={`ops-tab ${activeTab === 'inbox' ? 'active' : ''}`}
                  onClick={() => setActiveTab('inbox')}
                >
                  Incoming Requests Log
                  {stats.pendingQuotes + stats.pendingBookings > 0
                    ? ` (${stats.pendingQuotes + stats.pendingBookings})`
                    : ''}
                </button>
                <button
                  type="button"
                  className={`ops-tab ${activeTab === 'quotes' ? 'active' : ''}`}
                  onClick={() => setActiveTab('quotes')}
                >
                  Quote Requests
                </button>
                <button
                  type="button"
                  className={`ops-tab ${activeTab === 'shipments' ? 'active' : ''}`}
                  onClick={() => setActiveTab('shipments')}
                >
                  Shipments &amp; Bookings
                </button>
                <button
                  type="button"
                  className={`ops-tab ${activeTab === 'security' ? 'active' : ''}`}
                  onClick={() => setActiveTab('security')}
                >
                  Password &amp; Recovery
                </button>
              </div>

              {opsNotice && (
                <div className="success-box" style={{ marginBottom: '14px', textAlign: 'left' }}>
                  <p style={{ marginTop: 0 }}>{opsNotice}</p>
                </div>
              )}

              {activeTab === 'inbox' && (
                <div className="ops-list">
                  <div
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: '12px',
                      paddingBottom: '10px',
                      borderBottom: '1px solid #e5ecf6',
                    }}
                  >
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                      {(
                        [
                          ['all', `All (${incomingRequests.length})`],
                          ['quote', `Quotes (${quotes.length})`],
                          ['booking', `Bookings (${bookings.length})`],
                        ] as const
                      ).map(([value, label]) => (
                        <button
                          key={value}
                          type="button"
                          onClick={() => setInboxTypeFilter(value)}
                          className={`ops-tab ${inboxTypeFilter === value ? 'active' : ''}`}
                          style={{ padding: '7px 13px', fontSize: '12px', whiteSpace: 'nowrap' }}
                        >
                          {label}
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={() =>
                          setInboxStatusFilter((prev) => (prev === 'pending' ? 'all' : 'pending'))
                        }
                        className={`ops-tab ${inboxStatusFilter === 'pending' ? 'active' : ''}`}
                        style={{ padding: '7px 13px', fontSize: '12px', whiteSpace: 'nowrap' }}
                      >
                        Pending Review Only ({stats.pendingQuotes + stats.pendingBookings})
                      </button>
                    </div>

                    <input
                      type="search"
                      className="nuru-input"
                      aria-label="Search incoming quote and booking requests"
                      placeholder="Search ref, name, phone, or route..."
                      value={inboxSearch}
                      onChange={(e) => setInboxSearch(e.target.value)}
                      style={{ maxWidth: '300px', padding: '9px 12px' }}
                    />
                  </div>

                  <div
                    className="ops-meta"
                    style={{ fontVariantNumeric: 'tabular-nums', display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}
                  >
                    <span>
                      Showing {filteredIncomingRequests.length} of {incomingRequests.length} customer submissions (newest first)
                    </span>
                    <span>Auto-synced in real time from customer quote &amp; pickup forms</span>
                  </div>

                  {filteredIncomingRequests.length === 0 ? (
                    <div className="ops-item">
                      <div className="ops-item-title">
                        {incomingRequests.length === 0
                          ? 'No incoming quote or booking requests yet'
                          : 'No submissions match your current filters'}
                      </div>
                      <p className="ops-meta">
                        {incomingRequests.length === 0
                          ? 'When a customer submits a quote request or books a pickup on the website, it will appear here automatically with full route, contact, and pricing details.'
                          : 'Clear your search query or switch back to All Requests to see every customer submission.'}
                      </p>
                      {incomingRequests.length > 0 && (
                        <div className="ops-btn-row">
                          <button
                            type="button"
                            className="ops-btn-secondary"
                            onClick={() => {
                              setInboxTypeFilter('all');
                              setInboxStatusFilter('all');
                              setInboxSearch('');
                            }}
                          >
                            Reset Filters
                          </button>
                        </div>
                      )}
                    </div>
                  ) : (
                    filteredIncomingRequests.map((entry) => {
                      const statusClass = entry.status.replace(/\s+/g, '');
                      const typeLabel = entry.kind === 'quote' ? 'Quote Request' : 'Pickup Booking';
                      return (
                        <div key={`${entry.kind}-${entry.refCode}`} className="ops-item">
                          <div className="ops-item-head">
                            <div>
                              <div className="ops-item-title" style={{ fontVariantNumeric: 'tabular-nums' }}>
                                {entry.refCode}
                                {entry.kind === 'booking'
                                  ? ` / ${entry.booking.trackingNumber}`
                                  : entry.quote.convertedTrackingNumber
                                  ? ` / ${entry.quote.convertedTrackingNumber}`
                                  : ''}{' '}
                                · {entry.customerName} ({entry.phone})
                              </div>
                              <div className="ops-meta" style={{ marginTop: '3px', fontVariantNumeric: 'tabular-nums' }}>
                                <span>{typeLabel}</span>
                                <span aria-hidden="true"> · </span>
                                <span>Submitted {entry.submittedLabel}</span>
                                {entry.kind === 'booking' && (
                                  <>
                                    <span aria-hidden="true"> · </span>
                                    <span>
                                      Pickup scheduled: {entry.booking.date} at {entry.booking.time}
                                    </span>
                                  </>
                                )}
                              </div>
                            </div>
                            <span className={`ops-status ${statusClass}`}>{entry.status}</span>
                          </div>

                          <div className="ops-meta" style={{ fontVariantNumeric: 'tabular-nums' }}>
                            {[
                              entry.service,
                              entry.routeLabel,
                              entry.priceKes > 0
                                ? `${entry.kind === 'quote' && entry.quote.quotedPriceKes > 0 ? 'Quoted' : 'Est'}: Ksh ${entry.priceKes.toLocaleString()}`
                                : 'Price pending quote',
                            ].join(' · ')}
                          </div>

                          <div className="ops-meta">
                            {entry.notes ? `Details: ${entry.notes}` : 'No additional notes provided.'}
                          </div>

                          {entry.kind === 'quote' ? (
                            <div className="ops-btn-row">
                              <button
                                type="button"
                                className="ops-btn-primary"
                                onClick={() => jumpToItem('quotes', entry.id)}
                              >
                                Review in Quotes →
                              </button>
                              {!entry.quote.convertedTrackingNumber ? (
                                <button
                                  type="button"
                                  className="ops-btn-gold"
                                  disabled={busyKey === `inbox-conv-${entry.quote.quoteRef}`}
                                  onClick={async () => {
                                    setBusyKey(`inbox-conv-${entry.quote.quoteRef}`);
                                    try {
                                      const code = await convertQuoteToShipmentAdmin(entry.quote);
                                      onAddRecentTrack(code);
                                      flashNotice(
                                        `Approved ${entry.quote.quoteRef} and created tracking ${code}.`
                                      );
                                    } catch (err) {
                                      flashNotice(
                                        err instanceof Error ? err.message : 'Could not convert quote.'
                                      );
                                    } finally {
                                      setBusyKey('');
                                    }
                                  }}
                                >
                                  Approve &amp; Convert to Tracking
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  className="ops-btn-secondary"
                                  onClick={() => onQuickTrack(entry.quote.convertedTrackingNumber)}
                                >
                                  View Tracking ({entry.quote.convertedTrackingNumber})
                                </button>
                              )}
                              <a
                                className="wa-btn"
                                style={{ marginTop: 0 }}
                                href={buildCustomerQuoteWhatsAppUrl(entry.quote)}
                                target="_blank"
                                rel="noopener noreferrer"
                              >
                                WhatsApp Customer
                              </a>
                            </div>
                          ) : (
                            <div className="ops-btn-row">
                              {entry.booking.status === 'Pending Approval' && (
                                <>
                                  <button
                                    type="button"
                                    className="ops-btn-gold"
                                    disabled={busyKey === `inbox-app-${entry.booking.bookingRef}`}
                                    onClick={async () => {
                                      setBusyKey(`inbox-app-${entry.booking.bookingRef}`);
                                      try {
                                        await approveBookingAdmin(entry.booking);
                                        flashNotice(
                                          `Approved ${entry.booking.bookingRef} (${entry.booking.trackingNumber}).`
                                        );
                                      } catch (err) {
                                        flashNotice(
                                          err instanceof Error ? err.message : 'Could not approve booking.'
                                        );
                                      } finally {
                                        setBusyKey('');
                                      }
                                    }}
                                  >
                                    Approve Booking
                                  </button>
                                  <button
                                    type="button"
                                    className="ops-btn-danger"
                                    disabled={busyKey === `inbox-dec-${entry.booking.bookingRef}`}
                                    onClick={async () => {
                                      setBusyKey(`inbox-dec-${entry.booking.bookingRef}`);
                                      try {
                                        await declineBookingAdmin(
                                          entry.booking,
                                          'Declined during staff review.'
                                        );
                                        flashNotice(`Declined ${entry.booking.bookingRef}.`);
                                      } catch (err) {
                                        flashNotice(
                                          err instanceof Error ? err.message : 'Could not decline booking.'
                                        );
                                      } finally {
                                        setBusyKey('');
                                      }
                                    }}
                                  >
                                    Decline
                                  </button>
                                </>
                              )}
                              <button
                                type="button"
                                className="ops-btn-primary"
                                onClick={() => jumpToItem('shipments', entry.id)}
                              >
                                Manage Shipment →
                              </button>
                              <button
                                type="button"
                                className="ops-btn-secondary"
                                onClick={() => onQuickTrack(entry.booking.trackingNumber)}
                              >
                                Preview Tracking ({entry.booking.trackingNumber})
                              </button>
                              <a
                                className="wa-btn"
                                style={{ marginTop: 0 }}
                                href={buildCustomerBookingWhatsAppUrl(entry.booking)}
                                target="_blank"
                                rel="noopener noreferrer"
                              >
                                WhatsApp Customer
                              </a>
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              )}

              {activeTab === 'quotes' && (
                <div className="ops-list">
                  <div
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: '12px',
                      paddingBottom: '10px',
                      borderBottom: '1px solid #e5ecf6',
                    }}
                  >
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                      {(
                        [
                          ['all', `All (${quotes.length})`],
                          ['Pending Approval', `Pending (${quotes.filter((q) => q.status === 'Pending Approval').length})`],
                          ['Approved', `Approved (${quotes.filter((q) => q.status === 'Approved').length})`],
                          ['done', `Done (${quotes.filter((q) => q.status === 'Converted' || q.status === 'Closed').length})`],
                        ] as const
                      ).map(([value, label]) => (
                        <button
                          key={value}
                          type="button"
                          onClick={() => setQuoteStatusFilter(value)}
                          className={`ops-tab ${quoteStatusFilter === value ? 'active' : ''}`}
                          style={{ padding: '7px 13px', fontSize: '12px', whiteSpace: 'nowrap' }}
                        >
                          {label}
                        </button>
                      ))}
                    </div>

                    <input
                      type="search"
                      className="nuru-input"
                      aria-label="Search client quote requests"
                      placeholder="Search client name, phone, service, or ref..."
                      value={quoteSearch}
                      onChange={(e) => setQuoteSearch(e.target.value)}
                      style={{ maxWidth: '300px', padding: '9px 12px' }}
                    />
                  </div>

                  {filteredQuotes.length === 0 ? (
                    <p style={{ color: '#666' }}>
                      {quotes.length === 0
                        ? 'No quote requests yet. Submit one in "Get a Free Quote" above to see it here.'
                        : 'No quotes match your current filter or search.'}
                    </p>
                  ) : (
                    filteredQuotes.map((q) => {
                      const draft = quoteDrafts[q.quoteRef] || {
                        status: q.status,
                        quotedPriceKes: q.quotedPriceKes > 0 ? String(q.quotedPriceKes) : '',
                        staffNote: q.staffNote || '',
                      };
                      const statusClass = q.status.replace(/\s+/g, '');
                      const cardId = `quote-card-${q.quoteRef}`;
                      return (
                        <div
                          key={q.quoteRef}
                          id={cardId}
                          className="ops-item"
                          style={
                            focusedItemId === cardId
                              ? { outline: '2px solid #3479f6', outlineOffset: '2px' }
                              : undefined
                          }
                        >
                          <div className="ops-item-head">
                            <div className="ops-item-title">
                              {q.quoteRef} • {q.name} ({q.phone})
                            </div>
                            <span className={`ops-status ${statusClass}`}>{q.status}</span>
                          </div>
                          <div className="ops-meta">
                            {[
                              `Submitted ${formatSubmissionTime(q.createdAt, q.updatedAt)}`,
                              q.service,
                              q.from || q.to ? `${q.from || 'Origin TBD'} → ${q.to || 'Destination TBD'}` : '',
                              q.estimatedPriceKes > 0
                                ? `Calc Est: Ksh ${q.estimatedPriceKes.toLocaleString()}`
                                : '',
                              q.convertedTrackingNumber ? `Tracking: ${q.convertedTrackingNumber}` : '',
                            ]
                              .filter(Boolean)
                              .join('  •  ')}
                          </div>
                          <div className="ops-meta">
                            {q.notes ? `Client message: ${q.notes}` : 'No additional client notes.'}
                          </div>

                          <div className="ops-controls">
                            <select
                              className="nuru-input"
                              value={draft.status}
                              onChange={(e) =>
                                setQuoteDrafts((prev) => ({
                                  ...prev,
                                  [q.quoteRef]: { ...draft, status: e.target.value as QuoteStatus },
                                }))
                              }
                            >
                              {QUOTE_STATUSES.map((st) => (
                                <option key={st} value={st}>
                                  {st}
                                </option>
                              ))}
                            </select>
                            <input
                              className="nuru-input"
                              type="number"
                              min="0"
                              placeholder="Quoted price (KES)"
                              value={draft.quotedPriceKes}
                              onChange={(e) =>
                                setQuoteDrafts((prev) => ({
                                  ...prev,
                                  [q.quoteRef]: { ...draft, quotedPriceKes: e.target.value },
                                }))
                              }
                            />
                            <input
                              className="nuru-input"
                              type="text"
                              placeholder="Staff note / quote terms"
                              value={draft.staffNote}
                              onChange={(e) =>
                                setQuoteDrafts((prev) => ({
                                  ...prev,
                                  [q.quoteRef]: { ...draft, staffNote: e.target.value },
                                }))
                              }
                            />
                          </div>

                          <div className="ops-btn-row">
                            <button
                              type="button"
                              className="ops-btn-primary"
                              disabled={busyKey === `save-qt-${q.quoteRef}`}
                              onClick={async () => {
                                setBusyKey(`save-qt-${q.quoteRef}`);
                                try {
                                  await updateQuoteAdmin(q.quoteRef, {
                                    status: draft.status,
                                    quotedPriceKes: Number(draft.quotedPriceKes || 0),
                                    staffNote: draft.staffNote,
                                  });
                                  flashNotice(`Updated ${q.quoteRef}.`);
                                } catch (err) {
                                  flashNotice(err instanceof Error ? err.message : 'Could not update quote.');
                                } finally {
                                  setBusyKey('');
                                }
                              }}
                            >
                              Save Quote Update
                            </button>
                            {q.status === 'Pending Approval' && (
                              <button
                                type="button"
                                className="ops-btn-secondary"
                                disabled={busyKey === `quick-app-${q.quoteRef}`}
                                onClick={async () => {
                                  setBusyKey(`quick-app-${q.quoteRef}`);
                                  try {
                                    await updateQuoteAdmin(q.quoteRef, {
                                      status: 'Approved',
                                      quotedPriceKes: Number(draft.quotedPriceKes || q.quotedPriceKes || 0),
                                      staffNote: draft.staffNote,
                                    });
                                    flashNotice(`Marked ${q.quoteRef} as Approved.`);
                                  } catch (err) {
                                    flashNotice(err instanceof Error ? err.message : 'Could not approve quote.');
                                  } finally {
                                    setBusyKey('');
                                  }
                                }}
                              >
                                Mark Approved
                              </button>
                            )}
                            {q.status !== 'Closed' && (
                              <button
                                type="button"
                                className="ops-btn-secondary"
                                disabled={busyKey === `quick-done-${q.quoteRef}`}
                                onClick={async () => {
                                  setBusyKey(`quick-done-${q.quoteRef}`);
                                  try {
                                    await updateQuoteAdmin(q.quoteRef, {
                                      status: 'Closed',
                                      quotedPriceKes: Number(draft.quotedPriceKes || q.quotedPriceKes || 0),
                                      staffNote: draft.staffNote,
                                    });
                                    flashNotice(`Marked ${q.quoteRef} as Done / Closed.`);
                                  } catch (err) {
                                    flashNotice(err instanceof Error ? err.message : 'Could not close quote.');
                                  } finally {
                                    setBusyKey('');
                                  }
                                }}
                              >
                                Mark Done
                              </button>
                            )}
                            <a
                              className="wa-btn"
                              style={{ marginTop: 0 }}
                              href={buildCustomerQuoteWhatsAppUrl({
                                ...q,
                                quotedPriceKes: Number(draft.quotedPriceKes || q.quotedPriceKes || 0),
                                staffNote: draft.staffNote,
                              })}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              WhatsApp Customer
                            </a>
                            {!q.convertedTrackingNumber ? (
                              <button
                                type="button"
                                className="ops-btn-gold"
                                disabled={busyKey === `conv-qt-${q.quoteRef}`}
                                onClick={async () => {
                                  setBusyKey(`conv-qt-${q.quoteRef}`);
                                  try {
                                    const code = await convertQuoteToShipmentAdmin(q);
                                    onAddRecentTrack(code);
                                    flashNotice(`Approved ${q.quoteRef} and created shipment ${code}.`);
                                  } catch (err) {
                                    flashNotice(err instanceof Error ? err.message : 'Could not convert quote.');
                                  } finally {
                                    setBusyKey('');
                                  }
                                }}
                              >
                                Approve &amp; Convert to Tracking
                              </button>
                            ) : (
                              <button
                                type="button"
                                className="ops-btn-secondary"
                                onClick={() => onQuickTrack(q.convertedTrackingNumber)}
                              >
                                View Tracking ({q.convertedTrackingNumber})
                              </button>
                            )}
                            {confirmDeleteQuoteRef === q.quoteRef ? (
                              <>
                                <button
                                  type="button"
                                  className="ops-btn-danger"
                                  disabled={busyKey === `del-qt-${q.quoteRef}`}
                                  onClick={async () => {
                                    setBusyKey(`del-qt-${q.quoteRef}`);
                                    try {
                                      await deleteQuoteAdmin(q.quoteRef);
                                      setConfirmDeleteQuoteRef('');
                                      flashNotice(`Deleted quote ${q.quoteRef}.`);
                                    } catch (err) {
                                      flashNotice(err instanceof Error ? err.message : 'Could not delete quote.');
                                    } finally {
                                      setBusyKey('');
                                    }
                                  }}
                                >
                                  Confirm Delete
                                </button>
                                <button
                                  type="button"
                                  className="ops-btn-secondary"
                                  onClick={() => setConfirmDeleteQuoteRef('')}
                                >
                                  Cancel
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                className="ops-btn-danger"
                                onClick={() => setConfirmDeleteQuoteRef(q.quoteRef)}
                              >
                                Delete
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              )}
              {activeTab === 'shipments' && (
                <div className="ops-list">
                  {shipments.length === 0 ? (
                    <p style={{ color: '#666' }}>No shipments recorded yet.</p>
                  ) : (
                    shipments.map((s) => {
                      const bk = bookingsByTrack.get(s.trackingNumber);
                      const draft = shipDrafts[s.trackingNumber] || {
                        status: s.approved && SHIPMENT_STATUSES.includes(s.status) ? s.status : 'Order Received',
                        location: s.to,
                        eta: s.eta,
                        statusDetail: '',
                      };
                      const shipCardId = `shipment-card-${s.trackingNumber}`;
                      return (
                        <div
                          key={s.trackingNumber}
                          id={shipCardId}
                          className="ops-item"
                          style={
                            focusedItemId === shipCardId
                              ? { outline: '2px solid #3479f6', outlineOffset: '2px' }
                              : undefined
                          }
                        >
                          <div className="ops-item-head">
                            <div className="ops-item-title">
                              {s.trackingNumber} • {s.from} → {s.to}
                            </div>
                            <span className={`ops-status ${s.status.replace(/\s+/g, '')}`}>
                              {s.status}
                            </span>
                          </div>
                          <div className="ops-meta">
                            {[
                              bk ? `Booking ${bk.bookingRef} • ${bk.name} (${bk.phone})` : '',
                              s.service,
                              `ETA: ${s.eta}`,
                              `Updated: ${s.updatedAtLabel}`,
                            ]
                              .filter(Boolean)
                              .join('  •  ')}
                          </div>
                          <div className="ops-meta">{s.statusDetail}</div>
                          {!s.approved && s.status === 'Pending Approval' && bk ? (
                            <div className="ops-btn-row">
                              <button
                                type="button"
                                className="ops-btn-gold"
                                disabled={busyKey === `app-${bk.bookingRef}`}
                                onClick={async () => {
                                  setBusyKey(`app-${bk.bookingRef}`);
                                  try {
                                    await approveBookingAdmin(bk);
                                    flashNotice(`Approved ${bk.bookingRef}.`);
                                  } catch (err) {
                                    flashNotice(err instanceof Error ? err.message : 'Could not approve.');
                                  } finally {
                                    setBusyKey('');
                                  }
                                }}
                              >
                                Approve Booking
                              </button>
                              <button
                                type="button"
                                className="ops-btn-danger"
                                disabled={busyKey === `dec-${bk.bookingRef}`}
                                onClick={async () => {
                                  setBusyKey(`dec-${bk.bookingRef}`);
                                  try {
                                    await declineBookingAdmin(bk, 'Declined during staff review.');
                                    flashNotice(`Declined ${bk.bookingRef}.`);
                                  } catch (err) {
                                    flashNotice(err instanceof Error ? err.message : 'Could not decline.');
                                  } finally {
                                    setBusyKey('');
                                  }
                                }}
                              >
                                Decline Booking
                              </button>
                              <button
                                type="button"
                                className="ops-btn-secondary"
                                onClick={() => onQuickTrack(s.trackingNumber)}
                              >
                                Preview in Tracker →
                              </button>
                            </div>
                          ) : s.approved ? (
                            <>
                              <div className="ops-controls">
                                <select
                                  className="nuru-input"
                                  value={draft.status}
                                  onChange={(e) =>
                                    setShipDrafts((prev) => ({
                                      ...prev,
                                      [s.trackingNumber]: {
                                        ...draft,
                                        status: e.target.value as ShipmentStatus,
                                      },
                                    }))
                                  }
                                >
                                  {SHIPMENT_STATUSES.map((st) => (
                                    <option key={st} value={st}>
                                      {st}
                                    </option>
                                  ))}
                                </select>
                                <input
                                  className="nuru-input"
                                  type="text"
                                  placeholder="Current hub / location"
                                  value={draft.location}
                                  onChange={(e) =>
                                    setShipDrafts((prev) => ({
                                      ...prev,
                                      [s.trackingNumber]: { ...draft, location: e.target.value },
                                    }))
                                  }
                                />
                                <input
                                  className="nuru-input"
                                  type="text"
                                  placeholder="ETA (e.g. Tomorrow 2 PM)"
                                  value={draft.eta}
                                  onChange={(e) =>
                                    setShipDrafts((prev) => ({
                                      ...prev,
                                      [s.trackingNumber]: { ...draft, eta: e.target.value },
                                    }))
                                  }
                                />
                                <input
                                  className="nuru-input"
                                  type="text"
                                  placeholder="Milestone update note"
                                  value={draft.statusDetail}
                                  onChange={(e) =>
                                    setShipDrafts((prev) => ({
                                      ...prev,
                                      [s.trackingNumber]: { ...draft, statusDetail: e.target.value },
                                    }))
                                  }
                                />
                              </div>
                              <div className="ops-btn-row">
                                <button
                                  type="button"
                                  className="ops-btn-primary"
                                  disabled={busyKey === `ship-${s.trackingNumber}`}
                                  onClick={async () => {
                                    setBusyKey(`ship-${s.trackingNumber}`);
                                    try {
                                      await updateShipmentMilestoneAdmin(s, draft);
                                      setShipDrafts((prev) => ({
                                        ...prev,
                                        [s.trackingNumber]: { ...draft, statusDetail: '' },
                                      }));
                                      flashNotice(`Updated ${s.trackingNumber}.`);
                                    } catch (err) {
                                      flashNotice(err instanceof Error ? err.message : 'Could not update.');
                                    } finally {
                                      setBusyKey('');
                                    }
                                  }}
                                >
                                  Update Shipment
                                </button>
                                <button
                                  type="button"
                                  className="ops-btn-secondary"
                                  onClick={() => onQuickTrack(s.trackingNumber)}
                                >
                                  Preview in Tracker →
                                </button>
                              </div>
                            </>
                          ) : (
                            <div className="ops-btn-row">
                              <button
                                type="button"
                                className="ops-btn-secondary"
                                onClick={() => onQuickTrack(s.trackingNumber)}
                              >
                                Preview in Tracker →
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              )}
              {activeTab === 'security' && (
                <div className="ops-list">
                  {securityErr && <div className="ops-error">{securityErr}</div>}
                  {securityLoading ? <div className="ops-item"><span className="ops-meta">Loading security...</span></div> : !securityDoc ? (
                    <div className="ops-item"><div className="ops-item-title">Set Staff Dispatch Passcode &amp; Recovery Codes</div><p className="ops-meta">Store salted hash + 6 one-time codes.</p><form className="nuru-form" onSubmit={handleSetupPasscode} style={{ padding: 0, background: 'none' }}><input className="nuru-input" type="password" placeholder="Create staff passcode (8+ chars, upper, lower, number, symbol)" value={setupPass} onChange={(e) => setSetupPass(e.target.value)} required /><PasswordStrengthMeter password={setupPass} labelPrefix="Passcode strength" /><input className="nuru-input" type="password" placeholder="Confirm staff passcode" value={setupPassConf} onChange={(e) => setSetupPassConf(e.target.value)} required /><div className="ops-btn-row"><button type="submit" className="ops-btn-primary" disabled={busyKey === 'setup-pass'}>Save Passcode &amp; Generate Codes</button></div></form></div>
                  ) : (
                    <>
                      <div className="ops-item"><div className="ops-item-title">Change Staff Passcode</div><form className="nuru-form" onSubmit={handleChangePasscode} style={{ padding: 0, background: 'none' }}><input className="nuru-input" type="password" placeholder="Current passcode" value={curPass} onChange={(e) => setCurPass(e.target.value)} required /><input className="nuru-input" type="password" placeholder="New passcode" value={newPass} onChange={(e) => setNewPass(e.target.value)} required /><PasswordStrengthMeter password={newPass} labelPrefix="New passcode strength" /><input className="nuru-input" type="password" placeholder="Confirm new passcode" value={newPassConf} onChange={(e) => setNewPassConf(e.target.value)} required /><div className="ops-btn-row"><button type="submit" className="ops-btn-primary" disabled={busyKey === 'change-pass'}>Update Passcode</button></div></form></div>
                      <div className="ops-item"><div className="ops-item-title">Recover Forgotten Passcode ({securityDoc.recoveryCodeHashes.length} unused codes)</div><form className="nuru-form" onSubmit={handleRecoverPasscode} style={{ padding: 0, background: 'none' }}><input className="nuru-input" type="text" placeholder="One-time recovery code (NR-XXXX-XXXX)" value={recoverCode} onChange={(e) => setRecoverCode(e.target.value)} required /><input className="nuru-input" type="password" placeholder="New passcode" value={recoverNewPass} onChange={(e) => setRecoverNewPass(e.target.value)} required /><PasswordStrengthMeter password={recoverNewPass} labelPrefix="New passcode strength" /><input className="nuru-input" type="password" placeholder="Confirm new passcode" value={recoverNewPassConf} onChange={(e) => setRecoverNewPassConf(e.target.value)} required /><div className="ops-btn-row"><button type="submit" className="ops-btn-gold" disabled={busyKey === 'recover-pass'}>Reset Passcode Using Recovery Code</button></div></form></div>
                      <div className="ops-item"><div className="ops-item-title">Generate Fresh Recovery Codes</div><form className="nuru-form" onSubmit={handleRegenerateCodes} style={{ padding: 0, background: 'none' }}><input className="nuru-input" type="password" placeholder="Confirm current passcode" value={regenPass} onChange={(e) => setRegenPass(e.target.value)} required /><div className="ops-btn-row"><button type="submit" className="ops-btn-secondary" disabled={busyKey === 'regen-codes'}>Generate New Recovery Codes</button></div></form></div>
                    </>
                  )}
                  <div className="ops-item"><div className="ops-item-title">Account Sign-In &amp; Password Reset</div><p className="ops-meta">Your sign-in is Email &amp; Password ({user.email}).</p><div className="ops-btn-row"><button type="button" className="ops-btn-secondary" disabled={busyKey === 'auth-reset'} onClick={handleSendAuthReset}>Send Password Reset Email</button></div></div>
                  {isOwner && (
                    <div className="ops-item"><div className="ops-item-title">Authorized Staff Accounts</div><p className="ops-meta">Grant staff access via User ID. They must also have Firestore doc /admins/{'{uid}'} with role = staff administrator.</p>
                      {staffAdmins.length > 0 && <div className="ops-list">{staffAdmins.map((adm) => <div key={adm.uid} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', padding: '8px 12px', background: '#fff', borderRadius: '8px', border: '1px solid #e2eaf5' }}><span className="ops-meta"><b>{adm.email}</b> ({adm.uid})</span><button type="button" className="ops-btn-danger" style={{ padding: '6px 12px', borderRadius: '6px', fontSize: '12px' }} disabled={busyKey === `rm-admin-${adm.uid}`} onClick={() => handleRemoveStaffAdmin(adm.uid)}>Remove</button></div>)}</div>}
                      <form className="nuru-form" onSubmit={handleAddStaffAdmin} style={{ padding: 0, background: 'none' }}><div className="ops-controls"><input className="nuru-input" type="text" placeholder="Staff User ID (UID)" value={newAdminUid} onChange={(e) => setNewAdminUid(e.target.value)} required /><input className="nuru-input" type="email" placeholder="Staff email" value={newAdminEmail} onChange={(e) => setNewAdminEmail(e.target.value)} required /></div><div className="ops-btn-row"><button type="submit" className="ops-btn-primary" disabled={busyKey === 'add-admin'}>Authorize Staff Account</button></div></form>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}