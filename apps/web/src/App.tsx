import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Activity, AlertTriangle, ArrowDownRight, ArrowUpRight, Bell, Check, CheckCircle2,
  ChevronDown, CircleHelp, Clock3, Cloud, Command, Download, FilePenLine, Inbox, LayoutDashboard,
  LoaderCircle, LogOut, Mail, Menu, RefreshCw, Search, Send, Settings2, ShieldCheck,
  Sparkles, Trash2, X, Zap
} from 'lucide-react';

type View = 'overview' | 'emails' | 'drafts' | 'activity' | 'settings';
type Dashboard = {
  stats: { total: number; urgent: number; high: number; awaiting: number; bounces: number; pendingDrafts: number };
  connection: { email: string; last_synced_at: string | null; initial_sync_complete: boolean } | null;
  runs: Run[];
  recentEmails: Email[];
  schedule: { time: string; timezone: string; cronUtc: string; enabled: boolean };
};
type Run = { id: string; status: string; trigger_type: string; started_at: string; completed_at: string | null; synced_count: number; analyzed_count: number; drafts_created: number; error_message?: string | null };
type Email = { gmail_message_id: string; thread_id?: string; from_name: string | null; from_email: string | null; subject: string; received_at: string | null; category: string | null; priority: string | null; requires_reply: boolean; is_bounce: boolean; analysis_state?: 'pending' | 'retrying' | 'completed' | 'failed'; analysis_attempts?: number; last_analysis_error?: string | null; snippet?: string; body?: string; analysis?: { summary?: string; actionItems?: string[]; deadlines?: { item: string; date: string | null }[]; confidence?: number } | null };
type Draft = { id: string; to_email: string; subject: string; body: string; status: string; created_at: string; from_name: string | null; from_email: string | null; original_subject: string; gmail_sent_message_id?: string | null; sent_at?: string | null };
type AutoSendCategory = 'personal' | 'work' | 'academic';
type AutoSendSettings = { enabled: boolean; allowedRecipients: string[]; allowedCategories: AutoSendCategory[]; dailyLimit: number; sentLast24Hours: number; minConfidence: number; maxSourceAgeHours: number };
type ActivityItem = { id: number; action: string; entity_type: string | null; entity_id: string | null; details: Record<string, unknown>; created_at: string };
type Settings = { connection: Dashboard['connection']; timezone: string; scheduledTime: string; cronUtc: string; sendingPolicy: string; initialSyncDays: number; maxAiEmailsPerRun: number; aiProcessingConsent: boolean; aiProcessingConsentAt: string | null; scheduleConfigured: boolean; capabilities: Record<string, boolean>; autoSend: AutoSendSettings };

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) }
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || `Request failed (${response.status})`);
  return payload as T;
}

const nav: { id: View; label: string; icon: typeof LayoutDashboard; hint?: string }[] = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'emails', label: 'Email intelligence', icon: Inbox },
  { id: 'drafts', label: 'Draft approvals', icon: FilePenLine },
  { id: 'activity', label: 'Agent activity', icon: Activity },
  { id: 'settings', label: 'Settings', icon: Settings2 }
];

function formatDate(value?: string | null) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Unknown date';
  return new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}
function initials(value?: string | null) {
  return (value || 'Mail').split(/[\s@._-]+/).filter(Boolean).slice(0, 2).map((x) => x[0]?.toUpperCase()).join('') || 'M';
}
function Badge({ children, tone = 'neutral' }: { children: ReactNode; tone?: string }) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}
function Button({ children, onClick, variant = 'primary', disabled = false, className = '', title, ariaLabel }: { children: ReactNode; onClick?: () => void; variant?: 'primary' | 'secondary' | 'ghost' | 'danger'; disabled?: boolean; className?: string; title?: string; ariaLabel?: string }) {
  return <button type="button" className={`button button-${variant} ${className}`} disabled={disabled} onClick={onClick} title={title} aria-label={ariaLabel}>{children}</button>;
}

function useDialogAccessibility(onCancel: () => void, busy: boolean) {
  const dialogRef = useRef<HTMLElement | null>(null);
  const cancelRef = useRef(onCancel);
  const busyRef = useRef(busy);
  cancelRef.current = onCancel;
  busyRef.current = busy;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusable = () => Array.from(dialog.querySelectorAll<HTMLElement>(
      'a[href], button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), [tabindex]:not([tabindex="-1"])'
    )).filter((element) => element.getClientRects().length > 0);
    const first = focusable()[0];
    (first ?? dialog).focus();

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        if (!busyRef.current) {
          event.preventDefault();
          cancelRef.current();
        }
        return;
      }
      if (event.key !== 'Tab') return;
      const elements = focusable();
      if (!elements.length) {
        event.preventDefault();
        dialog?.focus();
        return;
      }
      const firstElement = elements[0]!;
      const lastElement = elements[elements.length - 1]!;
      if (event.shiftKey && (document.activeElement === firstElement || !dialog?.contains(document.activeElement))) {
        event.preventDefault();
        lastElement.focus();
      } else if (!event.shiftKey && (document.activeElement === lastElement || !dialog?.contains(document.activeElement))) {
        event.preventDefault();
        firstElement.focus();
      }
    }

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, []);

  return dialogRef;
}

export default function App() {
  const [authenticated, setAuthenticated] = useState<boolean | null>(null);
  const [gmail, setGmail] = useState<Dashboard['connection']>(null);
  const [view, setView] = useState<View>('overview');
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [emails, setEmails] = useState<Email[]>([]);
  const [emailOffset, setEmailOffset] = useState(0);
  const [hasMoreEmails, setHasMoreEmails] = useState(false);
  const [loadingMoreEmails, setLoadingMoreEmails] = useState(false);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [runs, setRuns] = useState<Run[]>([]);
  const [activity, setActivity] = useState<ActivityItem[]>([]);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [mobileNav, setMobileNav] = useState(false);
  const [search, setSearch] = useState('');
  const [showConsent, setShowConsent] = useState(false);
  const [consentChecked, setConsentChecked] = useState(false);
  const [showDeleteData, setShowDeleteData] = useState(false);
  const [deleteConfirmation, setDeleteConfirmation] = useState('');
  const [deletePassword, setDeletePassword] = useState('');
  const sidebarRef = useRef<HTMLElement | null>(null);
  const menuButtonRef = useRef<HTMLButtonElement | null>(null);
  const toastTimer = useRef<number | undefined>(undefined);

  const loadWorkspace = useCallback(async () => {
    const [summary, emailRows, draftRows, runRows, activityRows, settingsRow] = await Promise.all([
      api<Dashboard>('/api/dashboard'), api<Email[]>('/api/emails?limit=100'), api<Draft[]>('/api/drafts'),
      api<Run[]>('/api/runs'), api<ActivityItem[]>('/api/activity'), api<Settings>('/api/settings')
    ]);
    setDashboard(summary); setGmail(summary.connection); setEmails(emailRows); setEmailOffset(emailRows.length);
    setHasMoreEmails(emailRows.length < summary.stats.total); setDrafts(draftRows);
    setRuns(runRows); setActivity(activityRows); setSettings(settingsRow);
  }, []);

  const loadMoreEmails = useCallback(async () => {
    if (!hasMoreEmails || loadingMoreEmails) return;
    setLoadingMoreEmails(true);
    try {
      const nextOffset = emailOffset;
      const nextRows = await api<Email[]>(`/api/emails?limit=100&offset=${nextOffset}`);
      setEmails((current) => {
        const existing = new Set(current.map((email) => email.gmail_message_id));
        return [...current, ...nextRows.filter((email) => !existing.has(email.gmail_message_id))];
      });
      setEmailOffset(nextOffset + nextRows.length);
      setHasMoreEmails(nextRows.length === 100 && nextOffset + nextRows.length < (dashboard?.stats.total ?? nextOffset + nextRows.length + 1));
    } catch (reason) { reportError(reason); }
    finally { setLoadingMoreEmails(false); }
  }, [dashboard?.stats.total, emailOffset, hasMoreEmails, loadingMoreEmails]);

  useEffect(() => {
    let active = true;
    async function bootstrap() {
      try {
        const status = await api<{ authenticated: boolean; gmail: Dashboard['connection'] }>('/api/auth/status');
        if (!active) return;
        setAuthenticated(status.authenticated);
        setGmail(status.gmail);
        if (status.authenticated) {
          try { await loadWorkspace(); }
          catch (reason) { if (active) reportError(reason); }
        }
      } catch (reason) {
        if (active) {
          setAuthenticated(false);
          reportError(reason);
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    void bootstrap();
    return () => { active = false; };
  }, [loadWorkspace]);

  useEffect(() => {
    if (!mobileNav) return;
    const previousOverflow = document.body.style.overflow;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    document.body.style.overflow = 'hidden';
    const focusable = () => Array.from(sidebarRef.current?.querySelectorAll<HTMLElement>(
      'button:not(:disabled), a[href], input:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'
    ) ?? []).filter((element) => element.getClientRects().length > 0);
    const initialTarget = sidebarRef.current?.querySelector<HTMLElement>('.sidebar-close, .nav-link');
    initialTarget?.focus();
    function closeOnKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') { event.preventDefault(); setMobileNav(false); return; }
      if (event.key !== 'Tab') return;
      const elements = focusable();
      if (!elements.length) { event.preventDefault(); return; }
      const first = elements[0];
      const last = elements[elements.length - 1];
      if (event.shiftKey && (document.activeElement === first || !sidebarRef.current?.contains(document.activeElement))) {
        event.preventDefault(); last.focus();
      } else if (!event.shiftKey && (document.activeElement === last || !sidebarRef.current?.contains(document.activeElement))) {
        event.preventDefault(); first.focus();
      }
    }
    function closeOnResize() { if (window.innerWidth > 680) setMobileNav(false); }
    window.addEventListener('keydown', closeOnKeyDown);
    window.addEventListener('resize', closeOnResize);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', closeOnKeyDown);
      window.removeEventListener('resize', closeOnResize);
      if (previousFocus?.isConnected) previousFocus.focus();
      else menuButtonRef.current?.focus();
    };
  }, [mobileNav]);

  useEffect(() => () => {
    if (toastTimer.current !== undefined) window.clearTimeout(toastTimer.current);
  }, []);

  const notify = (text: string) => {
    if (toastTimer.current !== undefined) window.clearTimeout(toastTimer.current);
    setMessage(text); setError('');
    toastTimer.current = window.setTimeout(() => { setMessage(''); toastTimer.current = undefined; }, 4500);
  };
  const reportError = (reason: unknown) => {
    if (toastTimer.current !== undefined) window.clearTimeout(toastTimer.current);
    toastTimer.current = undefined;
    setError(reason instanceof Error ? reason.message : 'Something went wrong.'); setMessage('');
  };

  function openGmailConsent() {
    setConsentChecked(false);
    setShowConsent(true);
  }
  async function confirmGmailConsent() {
    setBusy(true); setError('');
    try {
      await api('/api/auth/ai-consent', { method: 'POST', body: JSON.stringify({ accepted: true }) });
      setShowConsent(false);
      window.location.assign('/auth/google');
    } catch (e) { reportError(e); }
    finally { setBusy(false); }
  }
  async function revokeAiConsent() {
    if (!window.confirm('Revoke permission for future AI email processing? Existing mailbox data already stored by NousDūta will remain until separately deleted.')) return;
    setBusy(true); setError('');
    try {
      const result = await api<{ message: string }>('/api/auth/ai-consent/revoke', { method: 'POST' });
      await loadWorkspace();
      notify(result.message);
    } catch (e) { reportError(e); }
    finally { setBusy(false); }
  }

  async function exportPersonalData() {
    setBusy(true); setError('');
    try {
      const response = await fetch('/api/privacy/export', { credentials: 'same-origin' });
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        throw new Error(payload.error || `Export failed (${response.status}).`);
      }
      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = `nousduta-data-export-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
      notify('Your NousDūta data export has been downloaded.');
    } catch (e) { reportError(e); }
    finally { setBusy(false); }
  }

  function openDeleteData() {
    setDeleteConfirmation('');
    setDeletePassword('');
    setError('');
    setShowDeleteData(true);
  }

  function closeDeleteData() {
    if (busy) return;
    setShowDeleteData(false);
    setDeleteConfirmation('');
    setDeletePassword('');
  }

  async function confirmDeleteData() {
    if (deleteConfirmation !== 'DELETE_MY_DATA' || !deletePassword) return;
    setBusy(true); setError('');
    try {
      const result = await api<{ message: string; googleTokenRevocationConfirmed: boolean | null }>('/api/privacy/delete', {
        method: 'POST',
        body: JSON.stringify({ confirmation: deleteConfirmation, password: deletePassword })
      });
      setShowDeleteData(false);
      setDeletePassword('');
      setDeleteConfirmation('');
      setAuthenticated(false);
      setGmail(null);
      setDashboard(null);
      setEmails([]);
      setDrafts([]);
      setRuns([]);
      setActivity([]);
      setSettings(null);
      window.alert(result.message + (result.googleTokenRevocationConfirmed === false
        ? '\\n\\nGoogle token revocation could not be confirmed. Revoke NousDūta access from your Google Account security settings.'
        : ''));
    } catch (e) { reportError(e); }
    finally { setBusy(false); }
  }

  async function login(password: string) {
    setBusy(true); setError('');
    try { await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ password }) }); setAuthenticated(true); await loadWorkspace(); }
    catch (e) { reportError(e); }
    finally { setBusy(false); }
  }
  async function logout() {
    setBusy(true); setError('');
    try {
      await api('/api/auth/logout', { method: 'POST' });
      setAuthenticated(false); setGmail(null); setDashboard(null); setEmails([]); setDrafts([]);
      setRuns([]); setActivity([]); setSettings(null); setMobileNav(false); setView('overview');
      notify('You have been signed out.');
    } catch (reason) { reportError(reason); }
    finally { setBusy(false); }
  }
  async function refresh() {
    setBusy(true); setError('');
    try { await loadWorkspace(); notify('Workspace refreshed.'); } catch (e) { reportError(e); }
    finally { setBusy(false); }
  }
  async function runNow() {
    setBusy(true); setError('');
    try { const result = await api<{ message: string }>('/api/agent/run-now', { method: 'POST' }); notify(result.message); }
    catch (e) { reportError(e); }
    finally { setBusy(false); }
  }

  async function retryEmailAnalysis(id: string): Promise<boolean> {
    setBusy(true); setError('');
    try {
      const result = await api<{ message: string }>(`/api/emails/${encodeURIComponent(id)}/retry-analysis`, { method: 'POST' });
      await loadWorkspace();
      notify(result.message);
      return true;
    } catch (reason) { reportError(reason); return false; }
    finally { setBusy(false); }
  }
  async function approveDraft(id: string) {
    setBusy(true); setError('');
    try {
      const result = await api<{ message: string }>(`/api/drafts/${encodeURIComponent(id)}/approve`, { method: 'POST' });
      await loadWorkspace(); notify(result.message);
    } catch (reason) { reportError(reason); }
    finally { setBusy(false); }
  }
  async function rejectDraft(id: string) {
    setBusy(true); setError('');
    try {
      await api(`/api/drafts/${encodeURIComponent(id)}/reject`, { method: 'POST' });
      await loadWorkspace(); notify('Draft rejected.');
    } catch (reason) { reportError(reason); }
    finally { setBusy(false); }
  }
  async function saveDraft(id: string, body: string): Promise<boolean> {
    if (!body.trim()) { reportError(new Error('A reply cannot be empty.')); return false; }
    setBusy(true); setError('');
    try {
      await api(`/api/drafts/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify({ body }) });
      await loadWorkspace(); notify('Draft changes saved.'); return true;
    } catch (reason) { reportError(reason); return false; }
    finally { setBusy(false); }
  }

  async function saveAutoSend(configuration: { enabled: boolean; allowedRecipients: string[]; allowedCategories: AutoSendCategory[]; dailyLimit: number; confirmation?: string }) {
    setBusy(true); setError('');
    try {
      const result = await api<{ message: string }>('/api/settings/auto-send', { method: 'POST', body: JSON.stringify(configuration) });
      await loadWorkspace();
      notify(result.message);
    } catch (e) { reportError(e); }
    finally { setBusy(false); }
  }

  async function reconcileAutoSend(id: string, resolution: 'sent' | 'not_sent') {
    const prompt = resolution === 'sent'
      ? 'Confirm only after you can see this reply in Gmail Sent. Mark it as sent?'
      : 'Confirm that you checked Gmail Sent and the reply is not there. This will return it to review, not automatic sending.';
    if (!window.confirm(prompt)) return;
    setBusy(true); setError('');
    try {
      const result = await api<{ message: string }>(`/api/drafts/${id}/reconcile-send`, {
        method: 'POST', body: JSON.stringify({ resolution, confirmation: 'I_CHECKED_GMAIL_SENT' })
      });
      await loadWorkspace();
      notify(result.message);
    } catch (e) { reportError(e); }
    finally { setBusy(false); }
  }

  const filteredEmails = useMemo(() => {
    const query = search.toLowerCase().trim();
    return emails.filter((email) => !query || [email.subject, email.from_name, email.from_email, email.snippet, email.analysis?.summary, email.category, email.priority]
      .filter(Boolean).join(' ').toLowerCase().includes(query));
  }, [emails, search]);

  if (loading || authenticated === null) return <div className="boot-screen"><div className="brand-mark"><Sparkles size={22} /></div><span>Loading NousDūta</span><LoaderCircle className="spin" size={18} /></div>;
  if (!authenticated) return <Login onLogin={login} busy={busy} error={error} />;

  const connected = Boolean(gmail);
  const activeItem = nav.find((item) => item.id === view);
  const scheduledTime = settings?.scheduledTime || dashboard?.schedule.time || '09:00';
  const scheduleTimezone = settings?.timezone || dashboard?.schedule.timezone || 'Asia/Kolkata';

  return <div className="app-shell">
    <a className="skip-link" href="#main-content">Skip to content</a>
    {mobileNav && <button className="sidebar-backdrop" type="button" aria-label="Close navigation menu" onClick={() => setMobileNav(false)} />}
    <aside ref={sidebarRef} id="workspace-sidebar" className={`sidebar ${mobileNav ? 'sidebar-open' : ''}`} aria-label="Workspace sidebar" tabIndex={-1}>
      <div className="brand"><div className="brand-mark"><Sparkles size={19} /></div><div><strong>NousDūta</strong><span>PERSONAL AGENT</span></div><button className="icon-button sidebar-close" type="button" aria-label="Close navigation" onClick={() => setMobileNav(false)}><X size={18} /></button></div>
      <div className="workspace-label">WORKSPACE</div>
      <nav className="side-nav" aria-label="Workspace navigation">{nav.map((item) => {
        const Icon = item.icon;
        return <button key={item.id} type="button" aria-current={view === item.id ? 'page' : undefined} onClick={() => { setView(item.id); setMobileNav(false); }} className={`nav-link ${view === item.id ? 'active' : ''}`}>
          <Icon size={18} strokeWidth={1.8} aria-hidden="true" /><span>{item.label}</span>{item.id === 'drafts' && drafts.filter((d) => d.status === 'pending').length > 0 && <i aria-label={`${drafts.filter((d) => d.status === 'pending').length} pending drafts`}>{drafts.filter((d) => d.status === 'pending').length}</i>}
        </button>;
      })}</nav>
      <div className="sidebar-spacer" />
      <div className="sidebar-status">
        <div className="status-heading"><span className={`status-dot ${connected ? 'online' : ''}`} />{connected ? 'Gmail connected' : 'Gmail not connected'}</div>
        <p>{connected ? gmail?.email : 'Connect your mailbox to begin email analysis.'}</p>
        {!connected && <Button variant="secondary" className="connect-small" onClick={() => openGmailConsent()}>Connect Gmail <ArrowUpRight size={14} /></Button>}
      </div>
      <div className="profile-row"><div className="avatar avatar-user">{initials(gmail?.email || 'Owner')}</div><div className="profile-text"><strong>Personal workspace</strong><span title={gmail?.email || 'Owner access'}>{gmail?.email || 'Owner access'}</span></div><button className="icon-button" type="button" aria-label="Sign out" title="Sign out" onClick={logout} disabled={busy}><LogOut size={17} /></button></div>
    </aside>

    <main id="main-content" className="main-area" inert={mobileNav}>
      <header className="topbar">
        <div className="topbar-left"><button ref={menuButtonRef} className="icon-button menu-button" type="button" aria-label="Open navigation menu" aria-controls="workspace-sidebar" aria-expanded={mobileNav} onClick={() => setMobileNav(true)}><Menu size={20} /></button><div className="breadcrumb">Workspace <span>/</span> <strong>{activeItem?.label}</strong></div></div>
        <div className="topbar-actions"><div className="schedule-pill" title={settings?.scheduleConfigured ? 'Cloud schedule attested' : 'Cloud schedule not yet verified'}><span className={`status-dot ${settings?.scheduleConfigured ? 'online' : ''}`} /><span>{settings?.scheduleConfigured ? 'Daily run' : 'Schedule'}</span><b>{settings?.scheduleConfigured ? `${scheduledTime} ${scheduleTimezone}` : 'Not verified'}</b></div><button className="icon-button" type="button" aria-label="Refresh workspace" title="Refresh" onClick={refresh} disabled={busy}><RefreshCw size={17} className={busy ? 'spin' : ''} /></button><div className="avatar avatar-user top-avatar">{initials(gmail?.email || 'Owner')}</div></div>
      </header>
      {(message || error) && <div className={`toast ${error ? 'toast-error' : ''}`} role={error ? 'alert' : 'status'} aria-live={error ? 'assertive' : 'polite'}><span>{error || message}</span><button type="button" aria-label="Dismiss notification" onClick={() => { setMessage(''); setError(''); }}><X size={15} /></button></div>}

      {!connected && view !== 'settings' && <div className="connect-banner"><div className="banner-icon"><Mail size={20} /></div><div><strong>Connect your Gmail account to activate NousDūta</strong><p>Read and analyse email, then prepare replies. Automatic sending remains off until the mailbox owner explicitly enables it in Settings.</p></div><Button onClick={() => openGmailConsent()}>Connect Gmail <ArrowUpRight size={15} /></Button></div>}

      {view === 'overview' && <DashboardView dashboard={dashboard} onNavigate={setView} onRefresh={refresh} onRun={runNow} busy={busy} autoSendEnabled={Boolean(settings?.autoSend.enabled)} canRun={Boolean(connected && settings?.aiProcessingConsent)} initialSyncDays={settings?.initialSyncDays ?? 90} />}
      {view === 'emails' && <EmailsView emails={filteredEmails} loadedCount={emails.length} totalCount={dashboard?.stats.total ?? emails.length} hasMore={hasMoreEmails} loadingMore={loadingMoreEmails} onLoadMore={loadMoreEmails} search={search} setSearch={setSearch} onRetryAnalysis={retryEmailAnalysis} busy={busy} />}
      {view === 'drafts' && <DraftsView drafts={drafts} onApprove={approveDraft} onReject={rejectDraft} onSave={saveDraft} onReconcileSend={reconcileAutoSend} busy={busy} autoSendEnabled={Boolean(settings?.autoSend.enabled)} />}
      {view === 'activity' && <ActivityView runs={runs} activity={activity} failedEmails={emails.filter((email) => email.analysis_state === 'failed')} onRetryAnalysis={retryEmailAnalysis} busy={busy} />}
      {view === 'settings' && <SettingsView settings={settings} onConnect={openGmailConsent} onRevokeConsent={revokeAiConsent} onExportData={exportPersonalData} onDeleteData={openDeleteData} onRun={runNow} onRefresh={refresh} onSaveAutoSend={saveAutoSend} busy={busy} />}

      <footer className="footer"><span>NousDūta · Private email intelligence</span><span><ShieldCheck size={13} /> {settings?.autoSend.enabled ? 'Owner-authorized auto-replies enabled' : 'Automatic sending is off by default'}</span></footer>
      {showConsent && <GmailConsentModal checked={consentChecked} busy={busy} onCheckedChange={setConsentChecked} onCancel={() => setShowConsent(false)} onConfirm={confirmGmailConsent} />}
      {showDeleteData && <DeleteDataModal
        confirmation={deleteConfirmation}
        password={deletePassword}
        busy={busy}
        error={error}
        onConfirmationChange={setDeleteConfirmation}
        onPasswordChange={setDeletePassword}
        onCancel={closeDeleteData}
        onConfirm={confirmDeleteData}
      />}
    </main>
  </div>;
}

function Login({ onLogin, busy, error }: { onLogin: (password: string) => void; busy: boolean; error: string }) {
  const [password, setPassword] = useState('');
  return <div className="login-screen"><div className="login-glow glow-one" /><div className="login-glow glow-two" /><div className="login-card">
    <div className="brand-mark login-mark"><Sparkles size={22} /></div><div className="eyebrow">YOUR PRIVATE EMAIL COMMAND CENTER</div><h1>Inbox clarity,<br /><span>without the busywork.</span></h1><p className="login-copy">Sign in to your personal NousDūta workspace. Your Gmail connection and agent controls are protected.</p>
    <form onSubmit={(e) => { e.preventDefault(); onLogin(password); }}><label htmlFor="password">Workspace password</label><input id="password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Enter your workspace password" autoComplete="current-password" required /><button className="button button-primary login-submit" disabled={busy || !password}>{busy ? <LoaderCircle className="spin" size={17} /> : 'Open workspace'} <ArrowUpRight size={16} /></button></form>
    {error && <div id="login-error" className="login-error" role="alert"><AlertTriangle size={15} />{error}</div>}
    <div className="login-foot"><ShieldCheck size={14} /> Single-user access · Encrypted OAuth tokens</div>
  </div><div className="login-wordmark">NOUSDŪTA <span>PERSONAL AGENT</span></div></div>;
}

function DashboardView({ dashboard, onNavigate, onRefresh, onRun, busy, autoSendEnabled, canRun, initialSyncDays }: { dashboard: Dashboard | null; onNavigate: (view: View) => void; onRefresh: () => void; onRun: () => void; busy: boolean; autoSendEnabled: boolean; canRun: boolean; initialSyncDays: number }) {
  const stats = dashboard?.stats;
  const needsSetup = !canRun;
  const schedule = dashboard?.schedule;
  const recentRuns = dashboard?.runs ?? [];
  return <section className="page-content">
    <div className="page-heading"><div><div className="eyebrow">{new Intl.DateTimeFormat('en-IN', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date()).toUpperCase()} · YOUR DAILY BRIEFING</div><h1>Your daily briefing<span className="heading-period">.</span></h1><p>Your mailbox, distilled into what matters.</p></div><div className="heading-actions"><Button variant="secondary" onClick={onRefresh} disabled={busy}><RefreshCw size={15} /> Refresh</Button><Button onClick={onRun} disabled={busy || needsSetup} title={needsSetup ? 'Connect Gmail and accept AI-processing consent to run the agent.' : 'Start a manual mailbox sync and analysis run.'}><Zap size={15} /> Run agent now</Button></div></div>
    <div className="hero-panel"><div className="hero-copy"><div className="hero-kicker"><span className="hero-spark"><Sparkles size={13} /></span> YOUR EMAIL, UNDER CONTROL</div><h2>Less inbox. <em>More focus.</em></h2><p>NousDūta scans your mailbox, surfaces important conversations and prepares thoughtful replies. Eligible replies can be sent automatically only under the owner's separate opt-in rules.</p><div className="hero-meta"><span><Clock3 size={14} /> {schedule?.enabled ? `Daily run · ${schedule.time} ${schedule.timezone}` : 'Cloud schedule not yet verified'}</span><span><ShieldCheck size={14} /> {autoSendEnabled ? 'Owner rules gate automatic replies' : 'Never sends without owner opt-in'}</span></div></div><div className="hero-visual"><div className="orbit orbit-a" /><div className="orbit orbit-b" /><div className="hero-core"><Sparkles size={34} /></div><div className="float-card float-card-top"><span className="float-dot" /><div><b>Inbox intelligence</b><small>Continuous context</small></div><CheckCircle2 size={17} /></div><div className="float-card float-card-bottom"><span className="mini-icon"><FilePenLine size={16} /></span><div><b>Reply ready</b><small>Review or owner-authorized sending</small></div></div></div></div>
    <div className="section-head"><div><h2>Mailbox pulse</h2><p>Overview of your latest email activity</p></div><span className="muted-label">{initialSyncDays.toLocaleString('en-IN')} DAY LOOKBACK</span></div>
    <div className="stats-grid">
      <StatCard label="Emails indexed" value={stats?.total ?? 0} note="Across mailbox folders" icon={Mail} tone="purple" />
      <StatCard label="Urgent attention" value={stats?.urgent ?? 0} note="Time-sensitive messages" icon={AlertTriangle} tone="orange" />
      <StatCard label="Need a reply" value={stats?.awaiting ?? 0} note="Conversations to review" icon={Send} tone="blue" />
      <StatCard label="Drafts awaiting" value={stats?.pendingDrafts ?? 0} note="Approve or reject" icon={FilePenLine} tone="green" />
    </div>
    <div className="content-grid">
      <div className="panel recent-panel"><div className="panel-heading"><div><h3>Recent conversations</h3><p>What has recently landed in your mailbox</p></div><button className="text-link" onClick={() => onNavigate('emails')}>View all <ArrowUpRight size={14} /></button></div>
        {dashboard?.recentEmails?.length ? <div className="recent-list">{dashboard.recentEmails.map((email) => <EmailRow key={email.gmail_message_id} email={email} />)}</div> : <EmptyState icon={Inbox} title="Your inbox is waiting" detail="Connect Gmail and run the first scan to see your email intelligence here." />}
      </div>
      <div className="panel agent-panel"><div className="panel-heading"><div><h3>Agent status</h3><p>Cloud automation health</p></div><Badge tone={dashboard?.schedule.enabled ? 'green' : 'orange'}>{dashboard?.schedule.enabled ? 'Cloud schedule attested' : 'Not verified'}</Badge></div>
        <div className="agent-status-main"><div className="agent-status-icon"><Cloud size={22} /></div><div><strong>{dashboard?.schedule.enabled ? 'Cloud schedule verified' : 'Cloud schedule not verified'}</strong><span>{dashboard?.schedule.enabled ? 'The owner has attested that the worker is scheduled' : 'Confirm the scheduler is deployed and enabled before relying on daily runs'}</span></div></div>
        <div className="agent-detail"><span>Daily execution</span><b>{schedule?.enabled ? `${schedule.time} ${schedule.timezone}` : 'Not verified'}</b></div><div className="agent-detail"><span>Sending policy</span><Badge tone={autoSendEnabled ? 'green' : 'blue'}>{autoSendEnabled ? 'Owner opt-in enabled' : 'Manual review'}</Badge></div><div className="agent-detail"><span>Latest run</span><b>{recentRuns[0] ? formatDate(recentRuns[0].started_at) : 'Not run yet'}</b></div>
        <div className="agent-note"><ShieldCheck size={16} /><span>{autoSendEnabled ? 'Only replies that meet the owner’s recipient, category, confidence and rate-limit rules may be sent. Other replies remain for review.' : 'Replies are saved for review. Automatic sending remains disabled until the owner explicitly enables it in Settings.'} Delete, archive and forwarding actions are unavailable.</span></div><button className="panel-bottom-link" onClick={() => onNavigate('settings')}>Manage agent settings <ArrowUpRight size={14} /></button>
      </div>
    </div>
    <div className="panel runs-panel"><div className="panel-heading"><div><h3>Execution history</h3><p>Recent cloud agent runs</p></div><button className="text-link" onClick={() => onNavigate('activity')}>See activity <ArrowUpRight size={14} /></button></div>
      {recentRuns.length ? <div className="runs-table"><div className="runs-header"><span>RUN</span><span>STARTED</span><span>EMAILS SYNCED</span><span>ANALYSED</span><span>STATUS</span></div>{recentRuns.slice(0, 4).map((run) => <div className="runs-row" key={run.id}><span className="run-name"><span className="run-dot" />{run.trigger_type === 'manual' ? 'Manual run' : 'Daily run'}</span><span>{formatDate(run.started_at)}</span><span>{run.synced_count}</span><span>{run.analyzed_count}</span><span><Badge tone={run.status === 'succeeded' ? 'green' : run.status === 'failed' ? 'red' : run.status === 'partial' ? 'orange' : 'neutral'}>{run.status}</Badge></span></div>)}</div> : <div className="empty-inline">No executions recorded yet. Your first run will appear here.</div>}
    </div>
  </section>;
}

function StatCard({ label, value, note, icon: Icon, tone }: { label: string; value: number; note: string; icon: typeof Mail; tone: string }) {
  return <div className="stat-card"><div className={`stat-icon ${tone}`}><Icon size={18} /></div><div className="stat-label">{label}</div><div className="stat-value">{value.toLocaleString('en-IN')}</div><div className="stat-note">{note}</div></div>;
}
function EmailRow({ email }: { email: Email }) {
  const tone = email.priority === 'urgent' ? 'red' : email.priority === 'high' ? 'orange' : 'neutral';
  return <div className="email-row"><div className="avatar">{initials(email.from_name || email.from_email)}</div><div className="email-main"><div className="email-topline"><strong>{email.from_name || email.from_email || 'Unknown sender'}</strong><span>{formatDate(email.received_at)}</span></div><div className="email-subject">{email.subject}</div><div className="email-summary">{email.analysis?.summary || email.snippet || 'Awaiting analysis'}</div><div className="email-tags">{email.category && <Badge>{email.category}</Badge>}{email.priority && <Badge tone={tone}>{email.priority}</Badge>}{email.requires_reply && <Badge tone="blue">Reply needed</Badge>}{email.is_bounce && <Badge tone="red">Bounce</Badge>}{email.analysis_state === 'failed' && <Badge tone="red">Analysis failed</Badge>}{email.analysis_state === 'retrying' && <Badge tone="orange">Retry scheduled</Badge>}</div></div></div>;
}
function EmptyState({ icon: Icon, title, detail }: { icon: typeof Inbox; title: string; detail: string }) {
  return <div className="empty-state"><div><Icon size={23} /></div><strong>{title}</strong><p>{detail}</p></div>;
}

function EmailsView({ emails, loadedCount, totalCount, hasMore, loadingMore, onLoadMore, search, setSearch, onRetryAnalysis, busy }: { emails: Email[]; loadedCount: number; totalCount: number; hasMore: boolean; loadingMore: boolean; onLoadMore: () => void; search: string; setSearch: (value: string) => void; onRetryAnalysis: (id: string) => Promise<boolean>; busy: boolean }) {
  const [selected, setSelected] = useState<string | null>(null);
  const [selectedDetail, setSelectedDetail] = useState<Email | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [detailRequestKey, setDetailRequestKey] = useState(0);
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [priorityFilter, setPriorityFilter] = useState('all');
  const categories = useMemo(() => [...new Set(emails.map((email) => email.category).filter((value): value is string => Boolean(value)))].sort(), [emails]);
  const priorities = useMemo(() => [...new Set(emails.map((email) => email.priority).filter((value): value is string => Boolean(value)))].sort(), [emails]);
  const visibleEmails = useMemo(() => {
    const query = search.toLowerCase().trim();
    return emails.filter((email) => {
      const matchesSearch = !query || [email.subject, email.from_name, email.from_email, email.snippet, email.analysis?.summary, email.category, email.priority]
        .filter(Boolean).join(' ').toLowerCase().includes(query);
      const matchesCategory = categoryFilter === 'all' || email.category === categoryFilter;
      const matchesPriority = priorityFilter === 'all' || email.priority === priorityFilter;
      return matchesSearch && matchesCategory && matchesPriority;
    });
  }, [emails, search, categoryFilter, priorityFilter]);
  useEffect(() => {
    if (!selected) { setSelectedDetail(null); setDetailLoading(false); setDetailError(''); return; }
    let active = true;
    setSelectedDetail(null);
    setDetailError('');
    setDetailLoading(true);
    api<Email>(`/api/emails/${encodeURIComponent(selected)}`)
      .then((detail) => { if (active) setSelectedDetail(detail); })
      .catch((reason) => { if (active) { setSelectedDetail(null); setDetailError(reason instanceof Error ? reason.message : 'Message details could not be loaded.'); } })
      .finally(() => { if (active) setDetailLoading(false); });
    return () => { active = false; };
  }, [selected, detailRequestKey]);
  useEffect(() => {
    if (selected && !emails.some((email) => email.gmail_message_id === selected)) setSelected(null);
  }, [emails, selected]);
  const selectedEmail = selectedDetail?.gmail_message_id === selected ? selectedDetail : emails.find((email) => email.gmail_message_id === selected);
  return <section className="page-content"><div className="page-heading"><div><div className="eyebrow">MAILBOX INTELLIGENCE</div><h1>Email intelligence<span className="heading-period">.</span></h1><p>Prioritised conversations, summaries and next actions.</p></div><div className="result-count" aria-live="polite">{visibleEmails.length.toLocaleString('en-IN')} matching · {loadedCount.toLocaleString('en-IN')} loaded · {totalCount.toLocaleString('en-IN')} total</div></div>
    <div className="toolbar"><div className="search-field"><Search size={16} aria-hidden="true" /><input aria-label="Search indexed emails" type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search sender, subject, summary or category..." /></div><Badge tone="blue">Read and analyse only</Badge></div>
    <div className="email-filter-row" aria-label="Email filters">
      <label className="filter-field">Category
        <select aria-label="Filter emails by category" value={categoryFilter} onChange={(event) => setCategoryFilter(event.target.value)}>
          <option value="all">All categories</option>
          {categories.map((category) => <option key={category} value={category}>{category[0]!.toUpperCase() + category.slice(1)}</option>)}
        </select>
      </label>
      <label className="filter-field">Priority
        <select aria-label="Filter emails by priority" value={priorityFilter} onChange={(event) => setPriorityFilter(event.target.value)}>
          <option value="all">All priorities</option>
          {priorities.map((priority) => <option key={priority} value={priority}>{priority[0]!.toUpperCase() + priority.slice(1)}</option>)}
        </select>
      </label>
      <button type="button" className="text-link filter-reset" onClick={() => { setCategoryFilter('all'); setPriorityFilter('all'); setSearch(''); }}>Clear filters</button>
    </div>
    <div className="panel email-browser"><div className="list-header"><span>CONVERSATION</span><span>CLASSIFICATION</span><span>RECEIVED</span></div>
      {visibleEmails.length ? visibleEmails.map((email) => <button type="button" className={`browser-row ${selected === email.gmail_message_id ? 'selected' : ''}`} key={email.gmail_message_id} aria-expanded={selected === email.gmail_message_id} onClick={() => setSelected(selected === email.gmail_message_id ? null : email.gmail_message_id)}>
        <div className="browser-sender"><div className="avatar">{initials(email.from_name || email.from_email)}</div><div><strong>{email.from_name || email.from_email || 'Unknown sender'}</strong><span>{email.subject}</span><small>{email.analysis?.summary || email.snippet || 'Not analysed yet'}</small></div></div>
        <div className="browser-class"><Badge>{email.category || 'pending'}</Badge><Badge tone={email.priority === 'urgent' ? 'red' : email.priority === 'high' ? 'orange' : 'neutral'}>{email.priority || 'unranked'}</Badge>{email.requires_reply && <Badge tone="blue">Reply needed</Badge>}{email.analysis_state === 'failed' && <Badge tone="red">Analysis failed</Badge>}{email.analysis_state === 'retrying' && <Badge tone="orange">Retry scheduled</Badge>}</div>
        <div className="browser-date">{formatDate(email.received_at)}</div>
      </button>) : <EmptyState icon={Mail} title="No matching emails" detail={hasMore ? 'No matches in the messages loaded so far. Load older messages to expand your search.' : 'Clear the search or filters, or connect Gmail to synchronise your mailbox.'} />}
      {hasMore && <div className="load-more-row"><div><strong>{search ? 'Search older messages' : 'Continue through your mailbox'}</strong><span>Search currently covers {loadedCount.toLocaleString('en-IN')} loaded messages.</span></div><Button variant="secondary" onClick={onLoadMore} disabled={loadingMore}>{loadingMore ? <LoaderCircle className="spin" size={15} /> : <ArrowDownRight size={15} />} {loadingMore ? 'Loading…' : 'Load older messages'}</Button></div>}
    </div>
    {selectedEmail && <div className="panel email-detail"><div className="panel-heading"><div><div className="eyebrow">MESSAGE DETAIL</div><h3>{selectedEmail.subject}</h3><p>From {selectedEmail.from_email || 'unknown sender'} · {formatDate(selectedEmail.received_at)}</p></div><button className="icon-button" type="button" aria-label="Close message details" onClick={() => setSelected(null)}><X size={17} /></button></div><div className="detail-summary"><strong>AI summary</strong><p>{selectedEmail.analysis?.summary || 'No summary available yet.'}</p></div>{detailError ? <div className="detail-load-error" role="alert">{detailError} <button type="button" onClick={() => setDetailRequestKey((current) => current + 1)} className="text-link">Retry</button></div> : <div className="detail-body" aria-live="polite">{detailLoading ? 'Loading message content…' : selectedEmail.body || selectedEmail.snippet || 'Message content unavailable.'}</div>}{selectedEmail.analysis_state === 'failed' && <div className="detail-actions"><strong>Analysis needs attention</strong><p>The message reached the retry limit after {selectedEmail.analysis_attempts ?? 0} attempts. You can put it back into the queue after checking the provider credentials or service limits.</p><Button variant="secondary" onClick={async () => { const retried = await onRetryAnalysis(selectedEmail.gmail_message_id); if (retried) setSelectedDetail((current) => current?.gmail_message_id === selectedEmail.gmail_message_id ? { ...current, analysis_state: 'pending', analysis_attempts: 0, last_analysis_error: null } : current); }} disabled={busy}>Retry analysis <RefreshCw size={15} /></Button></div>}{Boolean(selectedEmail.analysis?.actionItems?.length || selectedEmail.analysis?.deadlines?.length) && <div className="detail-actions">{Boolean(selectedEmail.analysis?.actionItems?.length) && <><strong>Action items</strong>{selectedEmail.analysis?.actionItems?.map((item, index) => <p key={`a-${index}`}><CheckCircle2 size={15} />{item}</p>)}</>}{Boolean(selectedEmail.analysis?.deadlines?.length) && <><strong className="deadline-heading">Explicit deadlines</strong>{selectedEmail.analysis?.deadlines?.map((item, index) => <p key={`d-${index}`}><Clock3 size={15} />{item.item} {item.date ? `— ${item.date}` : '— date not explicit'}</p>)}</>}</div>}</div>}
  </section>;
}

function DraftsView({ drafts, onApprove, onReject, onSave, onReconcileSend, busy, autoSendEnabled }: { drafts: Draft[]; onApprove: (id: string) => void; onReject: (id: string) => void; onSave: (id: string, body: string) => Promise<boolean>; onReconcileSend: (id: string, resolution: 'sent' | 'not_sent') => void; busy: boolean; autoSendEnabled: boolean }) {
  const [edits, setEdits] = useState<Record<string, string>>({});
  const pending = drafts.filter((draft) => draft.status === 'pending');
  const completed = drafts.filter((draft) => draft.status !== 'pending');
  async function approveAfterSavingChanges(draft: Draft) {
    const editedBody = edits[draft.id];
    if (editedBody !== undefined && editedBody !== draft.body) {
      const saved = await onSave(draft.id, editedBody);
      if (!saved) return;
    }
    onApprove(draft.id);
  }
  return <section className="page-content"><div className="page-heading"><div><div className="eyebrow">HUMAN-IN-THE-LOOP</div><h1>Draft approvals<span className="heading-period">.</span></h1><p>Unmatched replies stay pending until you approve or reject them. Only owner-authorized matches can be sent automatically.</p></div><div className="result-count"><span className="status-dot online" /> {pending.length} pending review</div></div>
    <div className="approval-banner"><div className="approval-icon"><ShieldCheck size={21} /></div><div><strong>{autoSendEnabled ? 'Only owner-authorized matches may be sent' : 'Automatic sending is off'}</strong><p>Replies that do not satisfy your saved automation rules remain here for review. Approving one saves it to Gmail Drafts; it is not sent by that approval.</p></div></div>
    {pending.length ? <div className="draft-list">{pending.map((draft) => <div className="panel draft-card" key={draft.id}><div className="draft-card-head"><div className="draft-avatar"><FilePenLine size={18} /></div><div className="draft-head-text"><strong>Reply to {draft.from_name || draft.to_email}</strong><span>Re: {draft.original_subject || draft.subject}</span></div><Badge tone="orange">Awaiting approval</Badge></div><div className="draft-meta"><span>TO <b>{draft.to_email}</b></span><span>CREATED <b>{formatDate(draft.created_at)}</b></span></div><div className="draft-subject"><span>SUBJECT</span><strong>{draft.subject}</strong></div><label className="draft-label">SUGGESTED REPLY</label><textarea aria-label={`Reply text for ${draft.to_email}`} value={edits[draft.id] ?? draft.body} onChange={(e) => setEdits((previous) => ({ ...previous, [draft.id]: e.target.value }))} rows={7} />
      {edits[draft.id] !== undefined && edits[draft.id] !== draft.body && <div className="draft-unsaved">Unsaved changes · {edits[draft.id].trim().length.toLocaleString('en-IN')} characters</div>}
      <div className="draft-actions"><span className="draft-hint"><Sparkles size={14} /> AI-generated · Review before approval</span><div><Button variant="danger" onClick={() => onReject(draft.id)} disabled={busy}><X size={15} /> Reject</Button><Button variant="secondary" onClick={() => void onSave(draft.id, edits[draft.id] ?? draft.body)} disabled={busy || edits[draft.id] === undefined || edits[draft.id] === draft.body || !edits[draft.id]?.trim()}><Check size={15} /> Save edits</Button><Button onClick={() => void approveAfterSavingChanges(draft)} disabled={busy || (edits[draft.id] !== undefined && !edits[draft.id].trim())}><CheckCircle2 size={15} /> Approve to Gmail Drafts</Button></div></div>
    </div>)}</div> : <div className="panel empty-drafts"><EmptyState icon={CheckCircle2} title="You're all caught up" detail="There are no replies awaiting your review. New suggestions will appear here after an agent run." /></div>}
    {completed.length > 0 && <div className="section-head completed-head"><div><h2>Previously handled</h2><p>Saved drafts, sent replies, rejected items and outcomes needing reconciliation</p></div></div>}
    {completed.map((draft) => <div className="completed-draft" key={draft.id}><div><strong>{draft.subject}</strong><span>{draft.to_email}{draft.sent_at ? ` · ${formatDate(draft.sent_at)}` : ''}</span></div><Badge tone={draft.status === 'sent_automatically' || draft.status === 'created_in_gmail' ? 'green' : draft.status === 'send_failed' ? 'red' : 'neutral'}>{draft.status === 'sent_automatically' ? 'Sent automatically' : draft.status === 'created_in_gmail' ? 'Saved to Gmail Drafts' : draft.status === 'creating' ? 'Saving to Gmail...' : draft.status === 'sending' ? 'Sending…' : draft.status === 'send_failed' ? 'Send outcome unclear' : draft.status === 'superseded' ? 'Superseded by later message' : draft.status === 'failed' ? 'Needs Gmail check' : 'Rejected'}</Badge>{draft.status === 'send_failed' && <div className="send-reconcile-actions"><span>Check Gmail Sent before choosing either option.</span><Button variant="secondary" onClick={() => onReconcileSend(draft.id, 'sent')} disabled={busy}>I found it in Sent</Button><Button variant="danger" onClick={() => onReconcileSend(draft.id, 'not_sent')} disabled={busy}>It is not in Sent</Button></div>}</div>)}
  </section>;
}

function ActivityView({ runs, activity, failedEmails, onRetryAnalysis, busy }: {
  runs: Run[];
  activity: ActivityItem[];
  failedEmails: Email[];
  onRetryAnalysis: (id: string) => Promise<boolean>;
  busy: boolean;
}) {
  return <section className="page-content"><div className="page-heading"><div><div className="eyebrow">OBSERVABILITY</div><h1>Agent activity<span className="heading-period">.</span></h1><p>Execution history and a traceable record of important agent actions.</p></div></div>
    <div className="section-head"><div><h2>Analysis retry queue</h2><p>Messages that exhausted automatic attempts and need an operator retry.</p></div><Badge tone={failedEmails.length ? 'orange' : 'green'}>{failedEmails.length} failed</Badge></div>
    {failedEmails.length ? <div className="panel retry-queue" role="region" aria-label="Failed email analysis retries">
      {failedEmails.map((email) => <div className="retry-queue-row" key={email.gmail_message_id}>
        <div><strong>{email.subject}</strong><span>{email.from_email || email.from_name || 'Unknown sender'} · {email.analysis_attempts ?? 0} attempts</span>
          {email.last_analysis_error && <small>{email.last_analysis_error}</small>}
        </div>
        <Button variant="secondary" onClick={() => void onRetryAnalysis(email.gmail_message_id)} disabled={busy} title={`Retry analysis for ${email.subject}`} ariaLabel={`Retry analysis for ${email.subject}`}>Retry analysis <RefreshCw size={14} /></Button>
      </div>)}
    </div> : <div className="empty-inline" role="status">No failed analyses require a retry.</div>}
    <div className="section-head"><div><h2>Scheduled and manual runs</h2><p>Each run records what it processed and whether it completed.</p></div></div>
    <div className="panel activity-table"><div className="activity-header"><span>EXECUTION</span><span>STARTED</span><span>SYNCED</span><span>ANALYSED</span><span>DRAFTS</span><span>STATUS</span></div>
      {runs.length ? runs.map((run) => <div className="activity-row" key={run.id}><div><strong>{run.trigger_type === 'manual' ? 'Manual execution' : 'Daily scheduled run'}</strong><small>{run.id.slice(0, 8)}</small></div><span>{formatDate(run.started_at)}</span><span>{run.synced_count}</span><span>{run.analyzed_count}</span><span>{run.drafts_created}</span><Badge tone={run.status === 'succeeded' ? 'green' : run.status === 'failed' ? 'red' : 'neutral'}>{run.status}</Badge>{run.error_message && <div className="run-error">{run.error_message}</div>}</div>) : <EmptyState icon={Activity} title="No runs recorded" detail="The worker will write a run record every time the cloud schedule executes." />}
    </div>
    <div className="section-head"><div><h2>Audit trail</h2><p>Approvals, rejections and integration changes.</p></div></div>
    <div className="panel audit-list">{activity.length ? activity.map((item) => <div className="audit-row" key={item.id}><div className="audit-icon"><ShieldCheck size={16} /></div><div><strong>{item.action.replaceAll('.', ' ')}</strong><span>{item.entity_type || 'system'} {item.entity_id ? `· ${item.entity_id.slice(0, 10)}` : ''}</span></div><time>{formatDate(item.created_at)}</time></div>) : <div className="empty-inline">No audit events yet.</div>}</div>
  </section>;
}

function SettingsView({ settings, onConnect, onRevokeConsent, onExportData, onDeleteData, onRun, onRefresh, onSaveAutoSend, busy }: {
  settings: Settings | null;
  onConnect: () => void;
  onRevokeConsent: () => void;
  onExportData: () => void;
  onDeleteData: () => void;
  onRun: () => void;
  onRefresh: () => void;
  onSaveAutoSend: (configuration: { enabled: boolean; allowedRecipients: string[]; allowedCategories: AutoSendCategory[]; dailyLimit: number; confirmation?: string }) => Promise<void>;
  busy: boolean;
}) {
  const connected = Boolean(settings?.connection);
  const autoSend = settings?.autoSend;
  const [autoSendEnabled, setAutoSendEnabled] = useState(autoSend?.enabled ?? false);
  const [recipientsText, setRecipientsText] = useState((autoSend?.allowedRecipients ?? []).join('\n'));
  const [categories, setCategories] = useState<AutoSendCategory[]>(autoSend?.allowedCategories ?? ['personal', 'work', 'academic']);
  const [dailyLimit, setDailyLimit] = useState(autoSend?.dailyLimit ?? 5);
  const [confirmation, setConfirmation] = useState('');

  useEffect(() => {
    setAutoSendEnabled(autoSend?.enabled ?? false);
    setRecipientsText((autoSend?.allowedRecipients ?? []).join('\n'));
    setCategories(autoSend?.allowedCategories ?? ['personal', 'work', 'academic']);
    setDailyLimit(autoSend?.dailyLimit ?? 5);
    setConfirmation('');
  }, [autoSend]);

  const recipientList = [...new Set(recipientsText.split(/[;,\r\n]+/).map((address) => address.trim().toLowerCase()).filter(Boolean))];
  const recipientIsValid = (address: string) => /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(address);
  const invalidRecipients = recipientList.filter((address) => !recipientIsValid(address));
  const canSaveAutoSend = !busy &&
    (!autoSendEnabled || (
      connected &&
      Boolean(settings?.aiProcessingConsent) &&
      recipientList.length > 0 &&
      invalidRecipients.length === 0 &&
      categories.length > 0 &&
      Number.isInteger(dailyLimit) &&
      dailyLimit >= 1 && dailyLimit <= 20 &&
      confirmation === 'ENABLE_AUTO_SEND'
    ));

  function toggleCategory(category: AutoSendCategory, checked: boolean) {
    setCategories((current) => checked
      ? [...new Set([...current, category])]
      : current.filter((value) => value !== category));
  }

  return <section className="page-content"><div className="page-heading"><div><div className="eyebrow">CONFIGURATION</div><h1>Agent settings<span className="heading-period">.</span></h1><p>Mailbox connection, schedule and the guardrails that govern the agent.</p></div><Button variant="secondary" onClick={onRefresh} disabled={busy}><RefreshCw size={15} /> Refresh status</Button></div>
    <div className="settings-grid">
      <div className="panel setting-card"><div className="setting-icon"><Mail size={19} /></div><div className="setting-title"><h3>Gmail connection</h3><Badge tone={connected ? 'green' : 'orange'}>{connected ? 'Connected' : 'Not connected'}</Badge></div><p>{settings?.connection?.email || 'Connect a Google account to allow mailbox analysis and draft creation.'}</p><div className="setting-foot">{connected ? `Initial scan ${settings?.connection?.initial_sync_complete ? 'completed' : 'pending'} · Last sync ${formatDate(settings?.connection?.last_synced_at)}` : 'OAuth uses offline access so cloud runs can work while you are away.'}</div><Button variant="secondary" onClick={onConnect}>{connected ? 'Reconnect Gmail' : 'Connect Gmail'} <ArrowUpRight size={15} /></Button></div>
      <div className="panel setting-card"><div className="setting-icon"><Clock3 size={19} /></div><div className="setting-title"><h3>Daily automation</h3><Badge tone={settings?.scheduleConfigured ? 'green' : 'orange'}>{settings?.scheduleConfigured ? 'Enabled' : 'Not verified'}</Badge></div><p>Scheduled execution is handled by the cloud scheduler, not by a timer on your laptop. This status is an operator attestation and must only be enabled after confirming the deployed schedule and a successful controlled run.</p><div className="schedule-detail"><span>Local schedule time</span><b>{settings?.scheduledTime || '09:00'} · {settings?.timezone || 'Asia/Kolkata'}</b><span>UTC cron expression</span><b className="mono">{settings?.cronUtc || '30 3 * * *'}</b></div><Button variant="secondary" onClick={onRun} disabled={busy || !connected || !settings?.aiProcessingConsent}>Run agent now <Zap size={15} /></Button></div>
      <div className="panel setting-card"><div className="setting-icon"><ShieldCheck size={19} /></div><div className="setting-title"><h3>Approval and safety</h3><Badge tone={autoSend?.enabled ? 'green' : 'blue'}>{autoSend?.enabled ? 'Owner opt-in active' : 'Review-first'}</Badge></div><p>Manual review remains the default. Automatic replies are separately enabled by the owner and are limited by the saved recipient allowlist, selected categories, confidence threshold and rolling daily cap.</p><div className="capability-list"><span><CheckCircle2 size={15} /> Read and classify email</span><span><CheckCircle2 size={15} /> Save a Gmail Draft after approval</span><span><Send size={15} /> Optional owner-authorized automatic replies · {autoSend?.enabled ? 'Enabled' : 'Disabled'}</span><span><X size={15} /> Delete, archive or forward messages</span></div></div>
      <div className="panel setting-card"><div className="setting-icon"><Sparkles size={19} /></div><div className="setting-title"><h3>Intelligence settings</h3><Badge>OpenAI</Badge></div><p>AI analyses email content for priority, summaries, actions, bounce notifications and reply suggestions.</p><div className="schedule-detail"><span>Historical scan window</span><b>{settings?.initialSyncDays ?? 90} days</b><span>Maximum AI messages per run</span><b>{settings?.maxAiEmailsPerRun ?? 250}</b><span>Sending policy</span><b>{autoSend?.enabled ? 'Owner opt-in' : 'Approval required'}</b></div></div>
    </div>

    <div className="panel setting-card consent-setting auto-send-setting">
      <div className="setting-title"><h3>Optional automatic replies</h3><Badge tone={autoSend?.enabled ? 'green' : 'orange'}>{autoSend?.enabled ? 'Enabled' : 'Off by default'}</Badge></div>
      <p>Enable only when you want NousDūta to send narrowly scoped replies on your behalf. This is separate from AI-processing consent and is disabled unless you explicitly opt in here.</p>
      <label className="automation-toggle">
        <input type="checkbox" checked={autoSendEnabled} onChange={(event) => { setAutoSendEnabled(event.target.checked); setConfirmation(''); }} />
        <span><strong>Allow automatic sending</strong><small>{!connected ? 'Connect Gmail first.' : !settings?.aiProcessingConsent ? 'Accept AI-processing consent first.' : 'You can disable this at any time from Settings.'}</small></span>
      </label>
      <label className="automation-field">Exact recipient addresses allowed for automatic replies
        <textarea aria-label="Allowed automatic-reply email addresses" rows={4} value={recipientsText} onChange={(event) => setRecipientsText(event.target.value)} placeholder="person@example.com&#10;colleague@example.com" />
        <small>Separate addresses with new lines, commas or semicolons. Both the original sender and actual Reply-To/From recipient must be allowlisted; include both if they differ.</small>
        {invalidRecipients.length > 0 && <small className="field-error">Invalid email address: {invalidRecipients[0]}</small>}
      </label>
      <div className="automation-field"><span>Categories eligible for automatic replies</span>
        <div className="automation-category-list">
          {(['personal', 'work', 'academic'] as const).map((category) => <label key={category}><input type="checkbox" checked={categories.includes(category)} onChange={(event) => toggleCategory(category, event.target.checked)} /> {category[0].toUpperCase() + category.slice(1)}</label>)}
        </div>
        <small>Finance, shopping, travel, promotional, newsletter, notification and bounce categories are never auto-sent.</small>
      </div>
      <label className="automation-field">Maximum automatic sends in a rolling 24-hour period
        <input aria-label="Maximum automatic sends per rolling 24 hours" type="number" min={1} max={20} step={1} value={dailyLimit} onChange={(event) => setDailyLimit(Math.min(20, Math.max(1, Number.parseInt(event.target.value, 10) || 1)))} />
      </label>
      <div className="schedule-detail"><span>Sends or unresolved attempts in the last 24 hours</span><b>{autoSend?.sentLast24Hours ?? 0} / {autoSend?.dailyLimit ?? 5}</b><span>Minimum AI confidence</span><b>{Math.round((autoSend?.minConfidence ?? 0.95) * 100)}%</b><span>Maximum source-message age</span><b>{autoSend?.maxSourceAgeHours ?? 24} hours</b></div>
      <div className="automation-safety-note"><ShieldCheck size={16} /><span>Only fresh, latest unanswered inbound messages are eligible. Both the original sender and actual Reply-To/From recipient must match your allowlist. Spam, trash, drafts, bounces and promotional messages are blocked. Uncertain Gmail send outcomes are never retried automatically; you must check Gmail Sent.</span></div>
      {autoSendEnabled && <label className="automation-field automation-confirm">Type <code>ENABLE_AUTO_SEND</code> to confirm that you authorize NousDūta to send eligible replies.
        <input aria-label="Type ENABLE_AUTO_SEND to confirm" value={confirmation} onChange={(event) => setConfirmation(event.target.value)} autoComplete="off" spellCheck={false} placeholder="ENABLE_AUTO_SEND" />
      </label>}
      <div className="setting-actions"><Button onClick={() => void onSaveAutoSend({
        enabled: autoSendEnabled,
        allowedRecipients: recipientList,
        allowedCategories: categories,
        dailyLimit,
        ...(autoSendEnabled ? { confirmation } : {})
      })} disabled={!canSaveAutoSend}>Save automatic reply settings</Button></div>
      <div className="setting-foot">The default is off. Disabling automation stops future automatic sends; any message already in-flight may finish before the setting change is confirmed.</div>
    </div>

    <div className="panel setting-card consent-setting"><div className="setting-title"><h3>AI data processing consent</h3><Badge tone={settings?.aiProcessingConsent ? 'green' : 'orange'}>{settings?.aiProcessingConsent ? 'Active' : 'Not accepted'}</Badge></div><p>NousDūta sends message text and selected headers to OpenAI for classification, summarisation and reply suggestions. Revoking consent also disables automatic sending, but does not erase content already stored in your database.</p><div className="setting-foot">{settings?.aiProcessingConsentAt ? `Accepted ${formatDate(settings.aiProcessingConsentAt)}` : 'Consent is required before Gmail can be connected.'}</div><div className="setting-actions">{!settings?.aiProcessingConsent ? <Button onClick={onConnect}>Review privacy notice</Button> : <Button variant="danger" onClick={onRevokeConsent} disabled={busy}>Revoke AI consent</Button>}</div></div>
    <div className="panel setting-card consent-setting">
      <div className="setting-title"><h3>Your data</h3><Badge tone="blue">Account controls</Badge></div>
      <p>Download a portable copy of the mailbox data stored by NousDūta, or permanently remove the application's local data and Google OAuth credentials. These controls do not change messages or drafts inside Gmail.</p>
      <div className="setting-actions">
        <Button variant="secondary" onClick={onExportData} disabled={busy}><Download size={15} /> Export my data</Button>
        <Button variant="danger" onClick={onDeleteData} disabled={busy}><Trash2 size={15} /> Delete all NousDūta data</Button>
      </div>
      <div className="setting-foot">Deletion requires the exact confirmation phrase and your workspace password. Google access revocation is attempted as part of deletion.</div>
    </div>
    <div className="privacy-callout"><ShieldCheck size={18} /><div><strong>Private data handling</strong><p>OAuth tokens and stored message bodies are encrypted by the application. OpenAI API inputs are sent with storage disabled; provider abuse-monitoring retention may still apply. Review provider data controls and Google OAuth restricted-scope requirements before connecting a personal mailbox.</p></div></div>
  </section>;
}

function GmailConsentModal({ checked, busy, onCheckedChange, onCancel, onConfirm }: {
  checked: boolean; busy: boolean; onCheckedChange: (value: boolean) => void; onCancel: () => void; onConfirm: () => void;
}) {
  const dialogRef = useDialogAccessibility(onCancel, busy);
  return <div className="consent-backdrop" role="presentation">
    <section ref={dialogRef} className="consent-modal" role="dialog" aria-modal="true" aria-labelledby="consent-title" tabIndex={-1}>
      <div className="consent-icon"><ShieldCheck size={23} /></div>
      <div className="eyebrow">BEFORE CONNECTING GMAIL</div>
      <h2 id="consent-title">Your email stays yours. Here is what processing means.</h2>
      <p>To classify messages, summarise conversations and prepare reply suggestions, NousDūta sends email text and selected headers from your mailbox to the OpenAI API.</p>
      <p>OpenAI says API data is not used to train its models by default. Standard abuse-monitoring retention may still apply (typically up to 30 days). The app stores mailbox content and OAuth tokens encrypted in your PostgreSQL database.</p>
      <p>Automatic replies are off by default. Approved suggestions are saved to Gmail Drafts for you to review and send yourself. You can separately enable narrowly scoped automatic replies in Settings; those are limited by your recipient allowlist, selected categories, confidence threshold and daily cap.</p>
      <div className="consent-links">
        <a href="/privacy.html" target="_blank" rel="noreferrer">Read the NousDūta privacy notice</a>
        <a href="https://platform.openai.com/docs/guides/your-data" target="_blank" rel="noreferrer">Review OpenAI API data controls</a>
      </div>
      <label className="consent-check">
        <input type="checkbox" checked={checked} onChange={(event) => onCheckedChange(event.target.checked)} />
        <span>I understand that my email content and selected headers will be processed by OpenAI for this service.</span>
      </label>
      <div className="consent-buttons">
        <Button variant="secondary" onClick={onCancel} disabled={busy}>Cancel</Button>
        <Button onClick={onConfirm} disabled={!checked || busy}>{busy ? <LoaderCircle size={15} className="spin" /> : 'Accept and continue'} <ArrowUpRight size={15} /></Button>
      </div>
    </section>
  </div>;
}


function DeleteDataModal({ confirmation, password, busy, error, onConfirmationChange, onPasswordChange, onCancel, onConfirm }: {
  confirmation: string;
  password: string;
  busy: boolean;
  error: string;
  onConfirmationChange: (value: string) => void;
  onPasswordChange: (value: string) => void;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const canDelete = confirmation === 'DELETE_MY_DATA' && password.length > 0 && !busy;
  const dialogRef = useDialogAccessibility(onCancel, busy);
  return <div className="consent-backdrop" role="presentation">
    <section ref={dialogRef} className="consent-modal" role="dialog" aria-modal="true" aria-labelledby="delete-data-title" tabIndex={-1}>
      <div className="consent-icon"><Trash2 size={23} /></div>
      <div className="eyebrow">PERMANENT ACCOUNT DATA REMOVAL</div>
      <h2 id="delete-data-title">Delete the data NousDūta stores.</h2>
      <p>This removes locally stored mailbox content, AI analysis, suggested drafts, automatic-reply settings, OAuth credentials, execution history, consent records and active sessions. NousDūta will attempt to revoke Google access.</p>
      <p><strong>This does not delete messages or existing drafts inside Gmail.</strong> If Google cannot confirm token revocation, you will need to revoke access in your Google Account settings.</p>
      <label htmlFor="delete-confirmation">Type <code>DELETE_MY_DATA</code> to confirm</label>
      <input
        id="delete-confirmation"
        value={confirmation}
        onChange={(event) => onConfirmationChange(event.target.value)}
        autoComplete="off"
        spellCheck={false}
        placeholder="DELETE_MY_DATA"
      />
      <label htmlFor="delete-password">Workspace password</label>
      <input
        id="delete-password"
        type="password"
        value={password}
        onChange={(event) => onPasswordChange(event.target.value)}
        autoComplete="current-password"
        placeholder="Re-enter your workspace password"
      />
      {error && <div className="login-error"><AlertTriangle size={15} />{error}</div>}
      <div className="consent-buttons">
        <Button variant="secondary" onClick={onCancel} disabled={busy}>Cancel</Button>
        <Button variant="danger" onClick={onConfirm} disabled={!canDelete}>{busy ? <LoaderCircle size={15} className="spin" /> : 'Permanently delete data'} <Trash2 size={15} /></Button>
      </div>
    </section>
  </div>;
}
