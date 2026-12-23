import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { app, safeStorage } from 'electron';

const file = () => join(app.getPath('userData'), 'settings.bin');
const DEFAULTS = {
  CHECK_MODELS: 'claude-sonnet-5-6,claude-opus-5-6', MONTHLY_LIMIT_USD: '25', FILE_DAYS: '30', STORAGE_LIMIT_MB: '400',
};

// The settings hold secret keys, so Windows encrypts them for this Windows user only.
export function readSettings() {
  if (!existsSync(file())) return null;
  try {
    return { ...DEFAULTS, ...JSON.parse(safeStorage.decryptString(readFileSync(file()))) };
  } catch {
    return null; // copied from another computer: it must be set up again
  }
}
export function saveSettings(values) {
  writeFileSync(`${file()}.new`, safeStorage.encryptString(JSON.stringify(values)));
  renameSync(`${file()}.new`, file()); // never leaves a half-written file
}

// Turns the form into settings. Secret boxes left empty keep what was saved before.
export function fromForm(form, old) {
  const text = (name) => (typeof form[name] === 'string' ? form[name].trim() : '');
  const values = {
    ...DEFAULTS,
    ...old,
    MONGODB_URI: text('MONGODB_URI') || old?.MONGODB_URI || '',
    ADMIN_EMAIL: text('ADMIN_EMAIL'),
    SIGNUP_SECRET: text('SIGNUP_SECRET') || old?.SIGNUP_SECRET || randomBytes(9).toString('base64url'),
    ANTHROPIC_API_KEY: text('ANTHROPIC_API_KEY') || old?.ANTHROPIC_API_KEY || '',
    MONTHLY_LIMIT_USD: text('MONTHLY_LIMIT_USD') || DEFAULTS.MONTHLY_LIMIT_USD,
  };
  const link = text('SHEET_LINK');
  if (link) {
    const id = /\/spreadsheets\/d\/([\w-]{20,})/.exec(link)?.[1];
    if (!id) return { field: 'GOOGLE_SHEET', message: 'That is not the link of a Google Sheet.' };
    values.GOOGLE_SHEET_ID = id;
  }
  if (form.KEY_FILE) {
    let key;
    try {
      key = JSON.parse(form.KEY_FILE);
    } catch { /* handled below */ }
    if (key?.type !== 'service_account' || !/^[\w.@-]+$/.test(key.client_email) || !/^-----BEGIN PRIVATE KEY-----/.test(key.private_key)) {
      return { field: 'GOOGLE_SHEET', message: 'This is not a Google key file. Choose the .json file downloaded from Google Cloud.' };
    }
    values.GOOGLE_SERVICE_ACCOUNT_EMAIL = key.client_email;
    values.GOOGLE_PRIVATE_KEY = key.private_key.trim();
  }
  if (Boolean(values.GOOGLE_SHEET_ID) !== Boolean(values.GOOGLE_PRIVATE_KEY)) {
    return { field: 'GOOGLE_SHEET', message: 'For the Google Sheet, give both the link and the key file, or leave both empty.' };
  }
  return { values };
}

// What the form may show. Secrets are never sent back to a screen.
export const forForm = (s) => ({
  isNew: !s,
  ADMIN_EMAIL: s?.ADMIN_EMAIL ?? '',
  MONTHLY_LIMIT_USD: s?.MONTHLY_LIMIT_USD ?? DEFAULTS.MONTHLY_LIMIT_USD,
  saved: { MONGODB_URI: Boolean(s?.MONGODB_URI), ANTHROPIC_API_KEY: Boolean(s?.ANTHROPIC_API_KEY), SIGNUP_SECRET: Boolean(s?.SIGNUP_SECRET), GOOGLE_SHEET: Boolean(s?.GOOGLE_SHEET_ID) },
  sheetEmail: s?.GOOGLE_SERVICE_ACCOUNT_EMAIL ?? '',
});
