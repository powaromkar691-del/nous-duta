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

function dashboardPayload() {
  return {
    stats: { total: 1, urgent: 0, high: 0, awaiting: 1, bounces: 0, pendingDrafts: 1 },
    connection: null,
    runs: [],
    recentEmails: [],
    schedule: { time: '09:00', timezone: 'Asia/Kolkata', cronUtc: '30 3 * * *', enabled: false }
  };
}

function settingsPayload(state) {
  return {
    connection: null,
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
    autoSend: {
      enabled: false,
      allowedRecipients: [],
      allowedCategories: ['personal', 'work', 'academic'],
      dailyLimit: 5,
      sentLast24Hours: 0,
      minConfidence: 0.95,
      maxSourceAgeHours: 24
    }
  };
}

async function installMockApi(page, options = {}) {
  const state = {
    authenticated: options.authenticated ?? false,
    aiConsent: false,
    draftStatus: 'pending',
    loginAttempts: 0,
    exportRequests: 0,
    approvalRequests: 0,
    sendRequests: 0,
    consentRequests: 0
  };

  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();

    if (path === '/api/auth/status' && method === 'GET') {
      return route.fulfill({ json: { authenticated: state.authenticated, gmail: null, aiProcessingConsent: state.aiConsent } });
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
      return route.fulfill({ json: dashboardPayload() });
    }
    if (path === '/api/emails' && method === 'GET') {
      return route.fulfill({ json: [] });
    }
    if (path === '/api/drafts' && method === 'GET') {
      const rows = state.draftStatus === 'pending'
        ? [pendingDraft]
        : [{ ...pendingDraft, status: state.draftStatus }];
      return route.fulfill({ json: rows });
    }
    if (path === '/api/runs' && method === 'GET') {
      return route.fulfill({ json: [] });
    }
    if (path === '/api/activity' && method === 'GET') {
      return route.fulfill({ json: [] });
    }
    if (path === '/api/settings' && method === 'GET') {
      return route.fulfill({ json: settingsPayload(state) });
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

test('mobile navigation closes on Escape and restores the menu button state', async ({ page }) => {
  await installMockApi(page);
  await signIn(page);
  await page.setViewportSize({ width: 390, height: 844 });

  const menu = page.getByRole('button', { name: 'Open navigation menu' });
  await menu.click();
  await expect(menu).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Escape');
  await expect(menu).toHaveAttribute('aria-expanded', 'false');
});
