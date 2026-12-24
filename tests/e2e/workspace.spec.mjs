import { expect, test } from '@playwright/test';

const pendingDraft = {
  id: 'draft-1',
  to_email: 'alex@example.test',
  subject: 'Re: Project update',
  body: 'Thanks for the update. I will review the details and respond shortly.',
  status: 'pending',
  created_at: '2026-12-20T10:00:00.000Z',
  from_name: 'Alex Example',
  from_email: 'alex@example.test',
  original_subject: 'Project update'
};

function syntheticEmail(id, overrides = {}) {
  return {
    gmail_message_id: id,
    thread_id: `thread-${id}`,
    from_name: `Sender ${id}`,
    from_email: `sender-${id}@example.test`,
    subject: `Message ${id}`,
    received_at: '2026-12-20T09:00:00.000Z',
    category: 'work',
    priority: 'low',
    requires_reply: false,
    is_bounce: false,
    analysis_state: 'completed',
    analysis_attempts: 0,
    last_analysis_error: null,
    snippet: `Synthetic body summary ${id}`,
    ...overrides
  };
}

function dashboardPayload(state) {
  return {
    stats: {
      total: state.emails.length,
      urgent: state.emails.filter((email) => email.priority === 'urgent').length,
      high: state.emails.filter((email) => email.priority === 'high').length,
      awaiting: state.emails.filter((email) => email.requires_reply).length,
      bounces: state.emails.filter((email) => email.is_bounce).length,
      pendingDrafts: state.draftStatus === 'pending' ? 1 : 0
    },
    connection: state.gmailConnected ? { email: 'nousduta-test@example.test', last_synced_at: null, initial_sync_complete: true } : null,
    runs: state.runs,
    recentEmails: state.emails.slice(0, 6),
    schedule: { time: '09:00', timezone: 'Asia/Kolkata', cronUtc: '30 3 * * *', enabled: false }
  };
}

function settingsPayload(state) {
  return {
    connection: state.gmailConnected ? { email: 'nousduta-test@example.test', last_synced_at: null, initial_sync_complete: true } : null,
    timezone: 'Asia/Kolkata',
    scheduledTime: '09:00',
    cronUtc: '30 3 * * *',
    sendingPolicy: 'review-first',
    initialSyncDays: 90,
    maxAiEmailsPerRun: 250,
    aiProcessingConsent: state.aiConsent,
    aiProcessingConsentAt: state.aiConsent ? '2026-12-20T10:00:00.000Z' : null,
    scheduleConfigured: false,
    capabilities: {},
    autoSend: { ...state.autoSend, allowedRecipients: [...state.autoSend.allowedRecipients], allowedCategories: [...state.autoSend.allowedCategories] }
  };
}

async function installMockApi(page, options = {}) {
  const state = {
    authenticated: options.authenticated ?? false,
    aiConsent: options.aiConsent ?? false,
    gmailConnected: options.gmailConnected ?? false,
    draftStatus: 'pending',
    emails: [...(options.emails ?? [])],
    runs: [...(options.runs ?? [])],
    activity: [...(options.activity ?? [])],
    autoSend: options.autoSend ?? {
      enabled: false, allowedRecipients: [], allowedCategories: ['personal', 'work', 'academic'],
      dailyLimit: 5, sentLast24Hours: 0, minConfidence: 0.95, maxSourceAgeHours: 24
    },
    failFirstEmailDetail: options.failFirstEmailDetail ?? false,
    detailFailureConsumed: false,
    detailRequests: 0,
    loginAttempts: 0,
    exportRequests: 0,
    approvalRequests: 0,
    sendRequests: 0,
    consentRequests: 0,
    revokeRequests: 0,
    retryRequests: [],
    savedAutoSend: null
  };

  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();

    if (path === '/api/auth/status' && method === 'GET') {
      return route.fulfill({ json: {
        authenticated: state.authenticated,
        gmail: state.gmailConnected ? { email: 'nousduta-test@example.test', last_synced_at: null, initial_sync_complete: true } : null,
        aiProcessingConsent: state.aiConsent
      } });
    }
    if (path === '/api/auth/login' && method === 'POST') {
      state.loginAttempts += 1;
      const payload = request.postDataJSON();
      if (payload?.password !== 'correct-test-password') {
        return route.fulfill({ status: 401, json: { error: 'Incorrect password.' } });
      }
      state.authenticated = true;
      return route.fulfill({ json: { authenticated: true } });
    }
    if (path === '/api/dashboard' && method === 'GET') {
      return route.fulfill({ json: dashboardPayload(state) });
    }
    if (path === '/api/emails' && method === 'GET') {
      const limit = Number(url.searchParams.get('limit') || 50);
      const offset = Number(url.searchParams.get('offset') || 0);
      return route.fulfill({ json: state.emails.slice(offset, offset + limit) });
    }
    const emailDetail = path.match(/^\/api\/emails\/([^/]+)$/);
    if (emailDetail && method === 'GET') {
      state.detailRequests += 1;
      if (state.failFirstEmailDetail && !state.detailFailureConsumed) {
        state.detailFailureConsumed = true;
        return route.fulfill({ status: 503, json: { error: 'Synthetic detail service interruption.' } });
      }
      const email = state.emails.find((row) => row.gmail_message_id === decodeURIComponent(emailDetail[1]));
      if (!email) return route.fulfill({ status: 404, json: { error: 'Email not found.' } });
      return route.fulfill({ json: { ...email, body: 'Synthetic message body available after retry.' } });
    }
    const retryAnalysis = path.match(/^\/api\/emails\/([^/]+)\/retry-analysis$/);
    if (retryAnalysis && method === 'POST') {
      const id = decodeURIComponent(retryAnalysis[1]);
      state.retryRequests.push(id);
      state.emails = state.emails.map((email) => email.gmail_message_id === id
        ? { ...email, analysis_state: 'pending', analysis_attempts: 0, last_analysis_error: null }
        : email);
      return route.fulfill({ status: 202, json: { accepted: true, message: 'The message has been returned to the analysis queue.' } });
    }
    if (path === '/api/drafts' && method === 'GET') {
      const rows = state.draftStatus === 'pending'
        ? [pendingDraft]
        : [{ ...pendingDraft, status: state.draftStatus }];
      return route.fulfill({ json: rows });
    }
    if (path === '/api/runs' && method === 'GET') {
      return route.fulfill({ json: state.runs });
    }
    if (path === '/api/activity' && method === 'GET') {
      return route.fulfill({ json: state.activity });
    }
    if (path === '/api/settings' && method === 'GET') {
      return route.fulfill({ json: settingsPayload(state) });
    }
    if (path === '/api/settings/auto-send' && method === 'POST') {
      const payload = request.postDataJSON();
      if (payload?.enabled && payload?.confirmation !== 'ENABLE_AUTO_SEND') {
        return route.fulfill({ status: 400, json: { error: 'Exact automatic-send confirmation is required.' } });
      }
      state.autoSend = {
        ...state.autoSend,
        ...payload,
        sentLast24Hours: 0,
        minConfidence: 0.95,
        maxSourceAgeHours: 24
      };
      state.savedAutoSend = payload;
      return route.fulfill({ json: { message: 'Automatic reply settings saved.' } });
    }
    if (path === '/api/auth/ai-consent/revoke' && method === 'POST') {
      state.revokeRequests += 1;
      state.aiConsent = false;
      state.autoSend.enabled = false;
      return route.fulfill({ json: { ok: true, accepted: false, message: 'Future AI processing is disabled.' } });
    }
    if (path === '/api/drafts/draft-1/send' && method === 'POST') {
      state.sendRequests += 1;
      return route.fulfill({ status: 409, json: { error: 'Direct sending is not available in this smoke-test contract.' } });
    }
    if (path === '/api/drafts/draft-1/approve' && method === 'POST') {
      state.approvalRequests += 1;
      state.draftStatus = 'created_in_gmail';
      return route.fulfill({ json: { message: 'The approved reply was saved as a Gmail Draft.' } });
    }
    if (path === '/api/drafts/draft-1' && method === 'PUT') {
      return route.fulfill({ json: { ok: true } });
    }
    if (path === '/api/auth/ai-consent' && method === 'POST') {
      state.consentRequests += 1;
      const payload = request.postDataJSON();
      if (payload?.accepted !== true) {
        return route.fulfill({ status: 400, json: { error: 'Explicit acceptance is required.' } });
      }
      state.aiConsent = true;
      return route.fulfill({ json: { ok: true, accepted: true } });
    }
    if (path === '/api/privacy/export' && method === 'GET') {
      state.exportRequests += 1;
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: {
          'content-disposition': 'attachment; filename="nousduta-data-export-2026-12-24.json"'
        },
        body: JSON.stringify({ product: 'NousDūta', formatVersion: 1, emails: [], drafts: [] })
      });
    }
    if (path === '/api/auth/logout' && method === 'POST') {
      state.authenticated = false;
      return route.fulfill({ json: { ok: true } });
    }
    return route.fulfill({ status: 404, json: { error: `Unmocked API request: ${method} ${path}` } });
  });

  await page.route('**/auth/google', (route) => route.fulfill({
    status: 200,
    contentType: 'text/plain',
    body: 'Mock Google OAuth hand-off. No external account was contacted.'
  }));

  return state;
}

async function signIn(page) {
  await page.goto('/');
  await expect(page.getByLabel('Workspace password')).toBeVisible();
  await page.getByLabel('Workspace password').fill('correct-test-password');
  await page.getByRole('button', { name: 'Open workspace' }).click();
  await expect(page.getByRole('heading', { name: /Your daily briefing/ })).toBeVisible();
}

test('shows the single-user login form and reports an invalid password', async ({ page }) => {
  const state = await installMockApi(page);
  await page.goto('/');

  await expect(page.getByRole('heading', { name: /Inbox clarity/ })).toBeVisible();
  await page.getByLabel('Workspace password').fill('incorrect-password');
  await page.getByRole('button', { name: 'Open workspace' }).click();

  await expect(page.getByRole('alert')).toContainText('Incorrect password.');
  expect(state.loginAttempts).toBe(1);
});

test('navigates to draft approvals and approves a reply without sending it', async ({ page }) => {
  const state = await installMockApi(page);
  await signIn(page);

  await page.getByRole('button', { name: 'Draft approvals' }).click();
  await expect(page.getByRole('heading', { name: /Draft approvals/ })).toBeVisible();
  await expect(page.getByText('Automatic sending is off', { exact: true })).toBeVisible();
  await expect(page.getByText('Reply to Alex Example')).toBeVisible();

  await page.getByRole('button', { name: 'Approve to Gmail Drafts' }).click();
  await expect(page.getByText('Saved to Gmail Drafts')).toBeVisible();
  expect(state.approvalRequests).toBe(1);
  expect(state.draftStatus).toBe('created_in_gmail');
  expect(state.sendRequests).toBe(0);
});

test('requires explicit AI-processing acknowledgement before starting Gmail OAuth', async ({ page }) => {
  const state = await installMockApi(page);
  await signIn(page);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();

  const gmailCard = page.locator('.settings-grid .setting-card').filter({ has: page.getByRole('heading', { name: 'Gmail connection' }) });
  await gmailCard.getByRole('button', { name: 'Connect Gmail' }).click();
  const dialog = page.getByRole('dialog', { name: /Your email stays yours/ });
  await expect(dialog).toBeVisible();

  const accept = dialog.getByRole('button', { name: 'Accept and continue' });
  await expect(accept).toBeDisabled();
  await dialog.getByRole('checkbox').check();
  await expect(accept).toBeEnabled();
  await accept.click();

  await expect(page.getByText(/Mock Google OAuth hand-off/)).toBeVisible();
  expect(state.consentRequests).toBe(1);
  expect(state.aiConsent).toBe(true);
});

test('exports data and requires both the exact phrase and password before deletion', async ({ page }) => {
  const state = await installMockApi(page);
  await signIn(page);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();

  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export my data' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^nousduta-data-export-\d{4}-\d{2}-\d{2}\.json$/);
  expect(state.exportRequests).toBe(1);

  await page.getByRole('button', { name: 'Delete all NousDūta data' }).click();
  const dialog = page.getByRole('dialog', { name: /Delete the data NousDūta stores/ });
  await expect(dialog).toBeVisible();
  const confirm = dialog.getByRole('button', { name: 'Permanently delete data' });
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel(/Type DELETE_MY_DATA to confirm/).fill('DELETE_MY_DATA');
  await dialog.getByLabel('Workspace password').fill('correct-test-password');
  await expect(confirm).toBeEnabled();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
});

test('mobile navigation traps keyboard focus and restores the menu button after Escape', async ({ page }) => {
  await installMockApi(page);
  await signIn(page);
  await page.setViewportSize({ width: 390, height: 844 });

  const menu = page.getByRole('button', { name: 'Open navigation menu' });
  const close = page.getByRole('button', { name: 'Close navigation', exact: true });
  const signOut = page.getByRole('button', { name: 'Sign out' });
  await menu.click();
  await expect(menu).toHaveAttribute('aria-expanded', 'true');
  await expect(close).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(signOut).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(close).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveAttribute('aria-expanded', 'false');
  await expect(menu).toBeFocused();
});


test('searches, filters and paginates the email workspace', async ({ page }) => {
  const rows = Array.from({ length: 101 }, (_, index) => syntheticEmail(`fixture-${index + 1}`, {
    subject: index === 100 ? 'Message 101 page marker' : `Message ${index + 1}`,
    category: index === 100 ? 'academic' : 'work',
    priority: index === 100 ? 'urgent' : 'low'
  }));
  await installMockApi(page, { emails: rows });
  await signIn(page);
  await page.getByRole('button', { name: 'Email intelligence' }).click();

  await expect(page.getByText('100 loaded', { exact: false }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: /Message 101 page marker/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Load older messages' }).click();
  await expect(page.getByRole('button', { name: /Message 101 page marker/ })).toBeVisible();

  await page.getByLabel('Search indexed emails').fill('page marker');
  await page.getByLabel('Filter emails by category').selectOption('academic');
  await page.getByLabel('Filter emails by priority').selectOption('urgent');
  await expect(page.getByRole('button', { name: /Message 101 page marker/ })).toBeVisible();
  await expect(page.getByText('1 matching', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(page.getByText('Message 1', { exact: true })).toBeVisible();
});

test('recovers from a transient message-detail error and retries failed analysis', async ({ page }) => {
  const row = syntheticEmail('retry-detail-1', {
    subject: 'Transient detail failure',
    analysis_state: 'failed',
    analysis_attempts: 3,
    last_analysis_error: 'Provider rate limit exceeded'
  });
  const state = await installMockApi(page, { emails: [row], failFirstEmailDetail: true });
  await signIn(page);
  await page.getByRole('button', { name: 'Email intelligence' }).click();
  await page.getByRole('button', { name: /Transient detail failure/ }).click();
  await expect(page.getByText('Synthetic detail service interruption.')).toBeVisible();
  await page.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(page.getByText('Synthetic message body available after retry.')).toBeVisible();
  await page.getByRole('button', { name: 'Retry analysis' }).click();
  await expect.poll(() => state.retryRequests).toEqual(['retry-detail-1']);
});

test('shows and clears the agent analysis retry queue', async ({ page }) => {
  const row = syntheticEmail('activity-failed-1', {
    subject: 'Analysis waiting for operator',
    analysis_state: 'failed',
    analysis_attempts: 5,
    last_analysis_error: 'OpenAI request timed out'
  });
  const state = await installMockApi(page, {
    emails: [row],
    runs: [{
      id: 'run-1', trigger_type: 'manual', status: 'partial', started_at: '2026-12-20T09:00:00.000Z',
      synced_count: 4, analyzed_count: 3, drafts_created: 1, error_message: null
    }],
    activity: [{
      id: 1, action: 'email.analysis.retry_requested', entity_type: 'email',
      entity_id: 'activity-failed-1', details: {}, created_at: '2026-12-20T09:01:00.000Z'
    }]
  });
  await signIn(page);
  await page.getByRole('button', { name: 'Agent activity' }).click();
  await expect(page.getByRole('region', { name: 'Failed email analysis retries' })).toContainText('Analysis waiting for operator');
  await expect(page.getByText('OpenAI request timed out')).toBeVisible();
  await page.getByRole('button', { name: 'Retry analysis for Analysis waiting for operator' }).click();
  await expect(page.getByText('No failed analyses require a retry.')).toBeVisible();
  expect(state.retryRequests).toEqual(['activity-failed-1']);
  await expect(page.getByText('partial', { exact: true })).toBeVisible();
});

test('validates automatic reply recipients, category selection, daily cap and explicit opt-in', async ({ page }) => {
  const state = await installMockApi(page, { gmailConnected: true, aiConsent: true });
  await signIn(page);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();

  await page.getByRole('checkbox', { name: /Allow automatic sending/ }).check();
  const recipients = page.getByLabel('Allowed automatic-reply email addresses');
  await recipients.fill('not-an-email');
  const save = page.getByRole('button', { name: 'Save automatic reply settings' });
  await expect(save).toBeDisabled();

  await recipients.fill('controlled-test-recipient@example.test');
  const categoryOptions = page.locator('.automation-category-list');
  await categoryOptions.getByRole('checkbox', { name: 'Personal' }).uncheck();
  await categoryOptions.getByRole('checkbox', { name: 'Work' }).uncheck();
  await categoryOptions.getByRole('checkbox', { name: 'Academic' }).uncheck();
  await expect(save).toBeDisabled();

  await categoryOptions.getByRole('checkbox', { name: 'Work' }).check();
  await page.getByRole('spinbutton', { name: 'Maximum automatic sends per rolling 24 hours' }).fill('3');
  await page.getByRole('textbox', { name: 'Type ENABLE_AUTO_SEND to confirm' }).fill('ENABLE_AUTO_SEND');
  await expect(save).toBeEnabled();
  await save.click();

  expect(state.savedAutoSend).toMatchObject({
    enabled: true,
    allowedRecipients: ['controlled-test-recipient@example.test'],
    allowedCategories: ['work'],
    dailyLimit: 3,
    confirmation: 'ENABLE_AUTO_SEND'
  });
  await expect(page.getByText('Automatic reply settings saved.')).toBeVisible();
});

test('requires a deliberate confirmation to revoke AI processing consent', async ({ page }) => {
  const state = await installMockApi(page, {
    gmailConnected: true,
    aiConsent: true,
    autoSend: {
      enabled: true, allowedRecipients: ['controlled-test-recipient@example.test'],
      allowedCategories: ['work'], dailyLimit: 2, sentLast24Hours: 0,
      minConfidence: 0.95, maxSourceAgeHours: 24
    }
  });
  await signIn(page);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const revoke = page.getByRole('button', { name: 'Revoke AI consent' });

  page.once('dialog', (dialog) => dialog.dismiss());
  await revoke.click();
  expect(state.revokeRequests).toBe(0);
  expect(state.aiConsent).toBe(true);

  page.once('dialog', (dialog) => dialog.accept());
  await revoke.click();
  await expect(page.getByText('Future AI processing is disabled.')).toBeVisible();
  expect(state.revokeRequests).toBe(1);
  expect(state.aiConsent).toBe(false);
  expect(state.autoSend.enabled).toBe(false);
});

test('exposes workspace landmarks, a skip link, dialog focus containment and reduced motion', async ({ page }) => {
  await installMockApi(page);
  await signIn(page);
  await expect(page.getByRole('navigation', { name: 'Workspace navigation' })).toBeVisible();
  await expect(page.getByRole('main')).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(page.locator('.skip-link')).toBeFocused();

  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const connect = page.locator('.settings-grid .setting-card').filter({ has: page.getByRole('heading', { name: 'Gmail connection' }) })
    .getByRole('button', { name: 'Connect Gmail' });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await connect.click();

  const dialog = page.getByRole('dialog', { name: /Your email stays yours/ });
  await expect(dialog).toBeVisible();
  const firstLink = dialog.getByRole('link', { name: 'Read the NousDūta privacy notice' });
  const accept = dialog.getByRole('button', { name: 'Accept and continue' });
  const cancel = dialog.getByRole('button', { name: 'Cancel' });
  await expect(firstLink).toBeFocused();
  await expect(accept).toBeDisabled();
  await page.keyboard.press('Shift+Tab');
  await expect(cancel).toBeFocused();

  const animationDuration = await dialog.evaluate((element) => getComputedStyle(element).animationDuration);
  expect(Number.parseFloat(animationDuration)).toBeLessThan(0.001);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(connect).toBeFocused();
});
