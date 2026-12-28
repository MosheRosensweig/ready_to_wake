/**
 * Ready to Wake — Future-Proof (Schema-Agnostic) Google Apps Script Backend
 * Backend version: generic-v2
 *
 * Enables anonymous, zero-credential client-side reads (doGet) and concurrency-safe
 * writes (doPost) from a GitHub Pages static web app — WITHOUT needing to redeploy
 * this script whenever new settings, phases, ranges, or features are added to the app.
 *
 * How it works:
 *   - Flattens any JSON config object into clean dotted-key rows in the Config tab:
 *       key | value | type | description | updated_at
 *   - Unflattens all rows back into JSON on read, preserving types (boolean, number,
 *     string, null, json arrays).
 *   - Maps schedule.phases.<id>.* <-> phase.<id>.* for clean, spreadsheet-friendly keys.
 *   - Keeps server-side guardrails: payload size cap, key/depth limits, key sanitization,
 *     prototype-pollution blocking, formula-injection escaping, LockService locking,
 *     revision conflict detection, and 20s CacheService caching.
 *   - Field-level validation and defaults live in the web app (js/schema.js), so new
 *     frontend features and widened ranges work immediately without touching Code.gs.
 *
 * Setup / Upgrade:
 *   1. Open your Google Sheet -> Extensions -> Apps Script.
 *   2. Replace everything in Code.gs with this file -> Save.
 *   3. Deploy -> Manage deployments -> Edit (pencil) -> Version: New version -> Deploy
 *      (for a brand-new sheet: Deploy -> New deployment -> Web app -> Execute as: Me,
 *      Who has access: Anyone).
 *
 * Note on CORS:
 *   The frontend sends POST bodies with Content-Type: text/plain;charset=utf-8
 *   so browsers skip CORS OPTIONS preflight (which Apps Script does not handle).
 */

var BACKEND_VERSION = 'generic-v2';
var SHEET_NAME = 'Config';
var CACHE_KEY = 'rtw_config_state_v2';
var CACHE_TTL_SECONDS = 20;
var MAX_PAYLOAD_BYTES = 32768;
var MAX_KEYS = 400;
var MAX_DEPTH = 8;
var KEY_SEGMENT_RE = /^[a-zA-Z0-9_-]{1,64}$/;
var FORBIDDEN_KEYS = { __proto__: true, constructor: true, prototype: true };

var PREFERRED_KEY_ORDER = [
  'version',
  'revision',
  'updatedAt',
  'timezone',
  'schedule.id',
  'schedule.startTime',
  'schedule.transition.enabled',
  'schedule.transition.mode',
  'schedule.transition.durationMinutes',
  'schedule.standby.mode',
  'schedule.standby.backgroundColor',
  'schedule.standby.backgroundBrightness',
  'schedule.standby.clock.enabled',
  'schedule.standby.clock.color',
  'schedule.standby.clock.opacity',
  'schedule.standby.clock.showSeconds',
  'schedule.standby.clock.font',
  'schedule.standby.clock.scale',
  'schedule.standby.clock.style',
  'schedule.standby.clock.glow'
];

var KNOWN_DESCRIPTIONS = {
  'version': 'Schema version',
  'revision': 'Monotonic save counter for conflict protection',
  'updatedAt': 'Last configuration update (ISO 8601 UTC)',
  'timezone': 'IANA timezone for schedule evaluation',
  'schedule.id': 'Active schedule identifier',
  'schedule.startTime': 'Daily cycle start time (24h HH:MM)',
  'schedule.transition.enabled': 'Smoothly blend Red -> Yellow -> Green colors (Green -> Black flips instantly)',
  'schedule.transition.mode': 'Color blend mode (continuous or minutes)',
  'schedule.transition.durationMinutes': 'Blend duration at end of Red and Yellow when mode=minutes',
  'schedule.standby.mode': 'Outside-cycle mode (last-phase or color)',
  'schedule.standby.backgroundColor': 'Outside-cycle solid HEX color (when mode=color)',
  'schedule.standby.backgroundBrightness': 'Outside-cycle background brightness (0 to 1.0)',
  'schedule.standby.clock.enabled': 'Show clock outside wake cycle',
  'schedule.standby.clock.color': 'Outside-cycle clock HEX color',
  'schedule.standby.clock.opacity': 'Outside-cycle clock opacity (0.1 to 1.0)',
  'schedule.standby.clock.showSeconds': 'Show seconds outside wake cycle',
  'schedule.standby.clock.font': 'Outside-cycle clock font',
  'schedule.standby.clock.scale': 'Outside-cycle clock size multiplier',
  'schedule.standby.clock.style': 'Outside-cycle clock style',
  'schedule.standby.clock.glow': 'Outside-cycle clock glow'
};

function doGet(e) {
  try {
    var bypassCache = e && e.parameter && e.parameter.fresh === '1';
    var cache = CacheService.getScriptCache();
    if (!bypassCache) {
      var cached = cache.get(CACHE_KEY);
      if (cached) {
        return jsonResponse({ ok: true, backend: BACKEND_VERSION, state: JSON.parse(cached), cached: true });
      }
    }

    var state = readStateFromSheet_().state;
    try {
      cache.put(CACHE_KEY, JSON.stringify(state), CACHE_TTL_SECONDS);
    } catch (_) {
      // Cache failure is non-fatal.
    }
    return jsonResponse({ ok: true, backend: BACKEND_VERSION, state: state, cached: false });
  } catch (err) {
    return jsonResponse({ ok: false, backend: BACKEND_VERSION, error: 'server', message: String(err && err.message || err) });
  }
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  var lockAcquired = false;

  try {
    if (!e || !e.postData || typeof e.postData.contents !== 'string') {
      return jsonResponse({ ok: false, backend: BACKEND_VERSION, error: 'invalid', message: 'Missing request body.' });
    }
    if (e.postData.contents.length > MAX_PAYLOAD_BYTES) {
      return jsonResponse({ ok: false, backend: BACKEND_VERSION, error: 'invalid', message: 'Request payload is too large.' });
    }

    var body;
    try {
      body = JSON.parse(e.postData.contents);
    } catch (_) {
      return jsonResponse({ ok: false, backend: BACKEND_VERSION, error: 'invalid', message: 'Invalid JSON request body.' });
    }

    if (body && body.action === 'ping') {
      return jsonResponse({ ok: true, backend: BACKEND_VERSION, message: 'pong' });
    }

    if (!body || body.action !== 'update' || !isPlainObject_(body.config)) {
      return jsonResponse({ ok: false, backend: BACKEND_VERSION, error: 'invalid', message: 'Expected action="update" with a config object.' });
    }

    var check = validateEnvelope_(body.config);
    if (!check.valid) {
      return jsonResponse({
        ok: false,
        backend: BACKEND_VERSION,
        error: 'validation',
        message: check.errors[0],
        errors: check.errors
      });
    }

    lockAcquired = lock.tryLock(10000);
    if (!lockAcquired) {
      return jsonResponse({
        ok: false,
        backend: BACKEND_VERSION,
        error: 'busy',
        message: 'Another update is in progress. Please try again in a moment.'
      });
    }

    var existing = readStateFromSheet_();
    var current = existing.state;
    var currentRevision = Number(current.revision) || 0;
    var expectedRevision = body.expectedRevision;

    if (expectedRevision !== undefined && expectedRevision !== null && String(expectedRevision) !== '') {
      var expectedNum = Number(expectedRevision);
      if (!isNaN(expectedNum) && expectedNum !== currentRevision) {
        return jsonResponse({
          ok: false,
          backend: BACKEND_VERSION,
          error: 'conflict',
          message: 'A newer configuration exists on the spreadsheet (revision ' + currentRevision + ').',
          latest: current
        });
      }
    }

    var next = deepCloneJson_(check.config);
    next.revision = currentRevision + 1;
    next.updatedAt = new Date().toISOString();

    var writeResult = writeStateToSheet_(next, existing.descriptions);
    if (!writeResult.ok) {
      return jsonResponse({
        ok: false,
        backend: BACKEND_VERSION,
        error: 'validation',
        message: writeResult.message
      });
    }

    try {
      CacheService.getScriptCache().put(CACHE_KEY, JSON.stringify(next), CACHE_TTL_SECONDS);
    } catch (_) {
      // Cache update is non-fatal.
    }

    return jsonResponse({ ok: true, backend: BACKEND_VERSION, state: next });
  } catch (err) {
    return jsonResponse({ ok: false, backend: BACKEND_VERSION, error: 'server', message: String(err && err.message || err) });
  } finally {
    if (lockAcquired) {
      lock.releaseLock();
    }
  }
}

function isPlainObject_(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function deepCloneJson_(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function isSafeKeySegment_(seg) {
  return typeof seg === 'string' && KEY_SEGMENT_RE.test(seg) && !FORBIDDEN_KEYS[seg];
}

function validateEnvelope_(raw) {
  var errors = [];
  if (!isPlainObject_(raw)) {
    return { valid: false, errors: ['Configuration must be an object.'], config: null };
  }
  if (!isPlainObject_(raw.schedule)) {
    errors.push('Missing schedule object.');
  } else if (!isPlainObject_(raw.schedule.phases)) {
    errors.push('Missing schedule.phases object.');
  }

  var testOut = [];
  var flattenErr = flattenInto_(raw, '', 0, testOut);
  if (flattenErr) {
    errors.push(flattenErr);
  }

  if (errors.length > 0) {
    return { valid: false, errors: errors, config: null };
  }

  return { valid: true, errors: [], config: raw };
}

function getOrCreateSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet) {
    var sheets = ss.getSheets();
    if (sheets.length === 1 && sheets[0].getLastRow() === 0) {
      sheet = sheets[0];
      sheet.setName(SHEET_NAME);
    } else {
      sheet = ss.insertSheet(SHEET_NAME);
    }
  }
  return sheet;
}

function createDefaultState_() {
  var makeClock = function (enabled, opacity, glow) {
    return {
      enabled: enabled,
      color: '#FFFFFF',
      opacity: opacity,
      showSeconds: false,
      font: 'rounded',
      scale: 1,
      style: 'solid',
      glow: glow
    };
  };
  return {
    version: 1,
    revision: 0,
    updatedAt: new Date().toISOString(),
    timezone: 'America/New_York',
    schedule: {
      id: 'default',
      startTime: '06:00',
      transition: {
        enabled: true,
        mode: 'continuous',
        durationMinutes: 10
      },
      standby: {
        mode: 'color',
        backgroundColor: '#000000',
        backgroundBrightness: 0.68,
        clock: makeClock(true, 0.75, 'medium')
      },
      phases: {
        red: { id: 'red', label: 'Red', order: 1, durationMinutes: 30, backgroundColor: '#D93636', backgroundBrightness: 0.68, clock: makeClock(false, 0.8, 'none') },
        yellow: { id: 'yellow', label: 'Yellow', order: 2, durationMinutes: 30, backgroundColor: '#F4D34F', backgroundBrightness: 0.68, clock: makeClock(true, 0.8, 'none') },
        green: { id: 'green', label: 'Green', order: 3, durationMinutes: 120, backgroundColor: '#38A852', backgroundBrightness: 0.68, clock: makeClock(true, 1, 'none') }
      }
    }
  };
}

function parseBool_(val) {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') {
    if (val === 1) return true;
    if (val === 0) return false;
    return null;
  }
  var norm = String(val).trim().toLowerCase();
  if (norm === 'true' || norm === '1' || norm === 'yes' || norm === 'on') return true;
  if (norm === 'false' || norm === '0' || norm === 'no' || norm === 'off') return false;
  return null;
}

function normalizeSheetCellValue_(raw) {
  if (Object.prototype.toString.call(raw) === '[object Date]' && !isNaN(raw.getTime())) {
    // Handle Google Sheets (1899-12-30) and Excel (1900-01-01) auto-converting "06:00" into Date objects.
    if (raw.getFullYear() <= 1900) {
      var hh = ('0' + raw.getHours()).slice(-2);
      var mm = ('0' + raw.getMinutes()).slice(-2);
      return hh + ':' + mm;
    }
    return raw.toISOString();
  }
  if (typeof raw === 'string' && /^'[=+\-@\t\r]/.test(raw)) {
    return raw.slice(1);
  }
  return raw;
}

function sanitizeSheetText_(value) {
  var str = String(value === undefined || value === null ? '' : value);
  if (/^[=+\-@\t\r]/.test(str)) {
    return "'" + str;
  }
  return str;
}

function decodeTypedValue_(raw, typeHint) {
  var val = normalizeSheetCellValue_(raw);
  var t = String(typeHint === undefined || typeHint === null ? '' : typeHint).trim().toLowerCase();

  if (t === 'boolean') {
    var b = parseBool_(val);
    return b !== null ? b : val;
  }
  if (t === 'number') {
    if (val === '' || val === null || val === undefined) return null;
    var n = Number(val);
    return isFinite(n) ? n : val;
  }
  if (t === 'null') {
    return null;
  }
  if (t === 'json') {
    if (typeof val === 'string' && val.trim() !== '') {
      try {
        return JSON.parse(val);
      } catch (_) {
        return val;
      }
    }
    return val;
  }
  if (t === 'string') {
    return val === undefined || val === null ? '' : String(val);
  }
  return val;
}

function setNestedValue_(target, pathSegments, value) {
  var cursor = target;
  for (var i = 0; i < pathSegments.length; i++) {
    var seg = pathSegments[i];
    if (!isSafeKeySegment_(seg)) return;
    if (i === pathSegments.length - 1) {
      cursor[seg] = value;
    } else {
      if (!isPlainObject_(cursor[seg])) {
        cursor[seg] = {};
      }
      cursor = cursor[seg];
    }
  }
}

function sheetKeyToObjectPath_(sheetKey) {
  if (sheetKey.indexOf('phase.') === 0) {
    return 'schedule.phases.' + sheetKey.slice('phase.'.length);
  }
  return sheetKey;
}

function objectPathToSheetKey_(objPath) {
  if (objPath.indexOf('schedule.phases.') === 0) {
    return 'phase.' + objPath.slice('schedule.phases.'.length);
  }
  return objPath;
}

function readStateFromSheet_() {
  var sheet = getOrCreateSheet_();
  var values = sheet.getDataRange().getValues();
  if (!values || values.length < 2) {
    var initial = createDefaultState_();
    writeStateToSheet_(initial, {});
    return { state: initial, descriptions: {} };
  }

  var state = {};
  var descriptions = {};
  var count = 0;

  for (var r = 0; r < values.length; r++) {
    var row = values[r];
    var key = String(row[0] === undefined || row[0] === null ? '' : row[0]).trim();
    if (!key || key.toLowerCase() === 'key') continue;
    if (count >= MAX_KEYS) break;

    var objPath = sheetKeyToObjectPath_(key);
    var segments = objPath.split('.');
    if (segments.length > MAX_DEPTH) continue;
    var allSafe = true;
    for (var s = 0; s < segments.length; s++) {
      if (!isSafeKeySegment_(segments[s])) {
        allSafe = false;
        break;
      }
    }
    if (!allSafe) continue;

    var typedVal = decodeTypedValue_(row[1], row[2]);
    setNestedValue_(state, segments, typedVal);
    if (row[3] !== undefined && row[3] !== null && String(row[3]).trim() !== '') {
      descriptions[key] = String(row[3]);
    }
    count += 1;
  }

  if (!isPlainObject_(state.schedule) || !isPlainObject_(state.schedule.phases)) {
    var fallback = createDefaultState_();
    return { state: fallback, descriptions: descriptions };
  }

  if (state.version === undefined) state.version = 1;
  if (state.revision === undefined || !isFinite(Number(state.revision))) state.revision = 0;
  return { state: state, descriptions: descriptions };
}

function flattenInto_(obj, prefix, depth, out) {
  if (depth >= MAX_DEPTH) {
    return 'Configuration nesting exceeds maximum depth (' + MAX_DEPTH + ').';
  }
  var keys = Object.keys(obj);
  for (var i = 0; i < keys.length; i++) {
    var k = keys[i];
    if (!isSafeKeySegment_(k)) {
      return 'Invalid configuration key: ' + String(k).slice(0, 32);
    }
    var val = obj[k];
    if (val === undefined) continue;

    var objPath = prefix ? prefix + '.' + k : k;
    if (isPlainObject_(val)) {
      var err = flattenInto_(val, objPath, depth + 1, out);
      if (err) return err;
      continue;
    }

    if (out.length >= MAX_KEYS) {
      return 'Configuration exceeds maximum number of keys (' + MAX_KEYS + ').';
    }

    var sheetKey = objectPathToSheetKey_(objPath);
    var encodedVal = '';
    var typeStr = 'string';

    if (val === null) {
      encodedVal = '';
      typeStr = 'null';
    } else if (typeof val === 'boolean') {
      encodedVal = String(val);
      typeStr = 'boolean';
    } else if (typeof val === 'number') {
      if (!isFinite(val)) {
        return 'Non-finite number at ' + sheetKey;
      }
      encodedVal = String(Math.round(val * 10000) / 10000);
      typeStr = 'number';
    } else if (Array.isArray(val)) {
      encodedVal = sanitizeSheetText_(JSON.stringify(val));
      typeStr = 'json';
    } else if (typeof val === 'string') {
      encodedVal = sanitizeSheetText_(val);
      typeStr = 'string';
    } else {
      continue;
    }

    out.push({ key: sheetKey, value: encodedVal, type: typeStr });
  }
  return null;
}

function keySortRank_(key) {
  var idx = PREFERRED_KEY_ORDER.indexOf(key);
  if (idx !== -1) return '00_' + ('000' + idx).slice(-3);
  if (key.indexOf('phase.red.') === 0) return '10_' + key;
  if (key.indexOf('phase.yellow.') === 0) return '11_' + key;
  if (key.indexOf('phase.green.') === 0) return '12_' + key;
  if (key.indexOf('phase.') === 0) return '20_' + key;
  if (key.indexOf('schedule.') === 0) return '05_' + key;
  return '30_' + key;
}

function describeKey_(key, existingDescriptions) {
  if (KNOWN_DESCRIPTIONS[key]) return KNOWN_DESCRIPTIONS[key];
  if (existingDescriptions && existingDescriptions[key]) return existingDescriptions[key];
  return 'Setting for ' + key;
}

function writeStateToSheet_(state, existingDescriptions) {
  var entries = [];
  var flattenErr = flattenInto_(state, '', 0, entries);
  if (flattenErr) {
    return { ok: false, message: flattenErr };
  }

  entries.sort(function (a, b) {
    var ra = keySortRank_(a.key);
    var rb = keySortRank_(b.key);
    return ra < rb ? -1 : (ra > rb ? 1 : 0);
  });

  var ts = state.updatedAt || new Date().toISOString();
  var rows = [['key', 'value', 'type', 'description', 'updated_at']];
  for (var i = 0; i < entries.length; i++) {
    var e = entries[i];
    rows.push([
      e.key,
      e.value,
      e.type,
      sanitizeSheetText_(describeKey_(e.key, existingDescriptions)),
      ts
    ]);
  }

  var sheet = getOrCreateSheet_();
  var isFirstSeed = sheet.getLastRow() === 0;
  // Format value and timestamp columns as plain text ('@') so HH:MM and #HEX stay intact.
  sheet.getRange(1, 2, rows.length, 1).setNumberFormat('@');
  sheet.getRange(1, 5, rows.length, 1).setNumberFormat('@');
  sheet.getRange(1, 1, rows.length, 5).setValues(rows);

  var maxRows = sheet.getMaxRows();
  if (maxRows > rows.length) {
    sheet.getRange(rows.length + 1, 1, maxRows - rows.length, 5).clearContent();
  }
  if (isFirstSeed) {
    try {
      sheet.autoResizeColumns(1, 5);
    } catch (_) {
      // Non-fatal.
    }
  }
  return { ok: true };
}

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
