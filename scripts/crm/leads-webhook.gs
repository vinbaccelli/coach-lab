/**
 * Receives website sign-ups into the "Contacts" tab of the CRM sheet.
 * Paste into the sheet: Extensions → Apps Script. Then:
 *   Project Settings → Script Properties → add LEADS_SECRET (a long random text).
 *   Deploy → New deployment → Web app → Execute as: me, Who has access: Anyone.
 * The web app address and the same secret go into Vercel as LEADS_WEBHOOK_URL and LEADS_SECRET.
 * Columns are found by their header names, so their order can change.
 */
function doPost(e) {
  var reply = function (ok) {
    return ContentService.createTextOutput(JSON.stringify({ ok: ok })).setMimeType(ContentService.MimeType.JSON);
  };
  var data;
  try { data = JSON.parse(e.postData.contents); } catch (err) { return reply(false); }
  var secret = PropertiesService.getScriptProperties().getProperty('LEADS_SECRET');
  if (!secret || data.secret !== secret || !data.email) return reply(false);

  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    upsert_(data);
    return reply(true);
  } finally {
    lock.releaseLock();
  }
}

function upsert_(data) {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Contacts');
  var rows = sheet.getDataRange().getValues();
  var col = {};
  rows[0].forEach(function (h, i) { col[String(h).trim()] = i; });

  // Text typed by a visitor must never run as a formula.
  var safe = function (v) { v = String(v || ''); return /^[=+\-@]/.test(v) ? "'" + v : v; };
  var email = String(data.email).trim().toLowerCase();
  var today = Utilities.formatDate(new Date(), 'Europe/Rome', 'M/d/yyyy');
  var consent = 'Website form ' + today + ': agreed to email updates';
  var add = function (old, value, sep) {
    var parts = String(old || '').split(sep).map(function (s) { return s.trim(); }).filter(String);
    if (parts.indexOf(value) < 0) parts.push(value);
    return parts.join(sep + ' ');
  };

  var row = -1;
  var lastId = 0;
  for (var i = 1; i < rows.length; i++) {
    var id = String(rows[i][col['contact_id']] || '').match(/^AM-(\d+)$/);
    if (id) lastId = Math.max(lastId, Number(id[1]));
    if (String(rows[i][col['email']]).trim().toLowerCase() === email) row = i;
  }

  // One cell at a time, so formulas in other columns are left alone.
  var set = function (r, name, value) {
    if (col[name] === undefined) return;
    var cell = sheet.getRange(r + 1, col[name] + 1);
    if (!cell.getFormula()) cell.setValue(value);
  };

  if (row < 0) {
    row = sheet.getLastRow();
    set(row, 'contact_id', 'AM-' + ('000000' + (lastId + 1)).slice(-6));
    set(row, 'email', safe(email));
    set(row, 'name', safe(data.name));
    set(row, 'roles', 'subscriber');
    set(row, 'first_seen', today);
    set(row, 'last_seen', today);
    set(row, 'sources', 'website');
    set(row, 'marketing_status', 'OPT_IN');
    set(row, 'consent_basis', consent);
    set(row, 'notes', safe(data.article ? 'Signed up on article: ' + data.article : ''));
    return;
  }

  var old = rows[row];
  set(row, 'last_seen', today);
  set(row, 'sources', add(old[col['sources']], 'website', ','));
  set(row, 'consent_basis', add(old[col['consent_basis']], consent, ';'));
  // Someone who opted out stays out until the owner changes it by hand.
  if (!String(old[col['opted_out']] || '').trim()) set(row, 'marketing_status', 'OPT_IN');
}
