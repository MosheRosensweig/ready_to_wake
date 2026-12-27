/**
 * Ready to Wake — Google Apps Script Web App Backend (Bound to Google Sheet)
 *
 * Enables anonymous, zero-credential client-side reads (doGet) and validated,
 * concurrency-safe writes (doPost) from a GitHub Pages static web app.
 *
 * Setup:
 *   1. Open your Google Sheet (recommended tab name: Config; auto-created if missing).
 *   2. Extensions -> Apps Script -> replace Code.gs with this file -> Save.
 *   3. Deploy -> New deployment -> Select type: Web app
 *      - Execute as: Me
 *      - Who has access: Anyone
 *   4. Authorize the script once (it only accesses this spreadsheet).
 *   5. Copy the resulting Web App URL (ending in /exec) into js/config-source.js
 *      or into Admin Mode -> Connection & Sync.
 *
 * Note on CORS:
 *   The frontend sends POST bodies with Content-Type: text/plain;charset=utf-8
 *   so browsers do not send a CORS OPTIONS preflight (which Apps Script does not handle).
 *
 * Limitations:
 *   Because Admin Mode requires anonymous writes without user login, anyone who
 *   obtains this Web App URL can update this wake-up clock configuration. No API
 *   keys, OAuth tokens, or access to any other Google Drive files are exposed.
 */

var SHEET_NAME = 'Config';
var CACHE_KEY = 'rtw_config_state_v1';
var CACHE_TTL_SECONDS = 20; // Short TTL picks up manual Sheet edits quickly while cushioning bursts
var MAX_PAYLOAD_BYTES = 16384;
var PHASE_IDS = ['red', 'yellow', 'green'];
var CLOCK_FONTS = ['rounded', 'clean', 'mono', 'serif', 'condensed'];
var CLOCK_STYLES = ['solid', 'light', 'bold', 'outline', 'pill'];
var CLOCK_GLOWS = ['none', 'soft', 'medium', 'strong'];
var STANDBY_MODES = ['last-phase', 'color'];
var DEFAULT_STANDBY_MODE = 'color';
var DEFAULT_STANDBY_BG = '#000000';
var PHASE_META = {
  red: { label: 'Red', order: 1, durationMinutes: 30, backgroundColor: '#D93636', clockEnabled: false, clockColor: '#FFFFFF', clockOpacity: 0.8, showSeconds: false },
  yellow: { label: 'Yellow', order: 2, durationMinutes: 30, backgroundColor: '#F4D34F', clockEnabled: true, clockColor: '#FFFFFF', clockOpacity: 0.8, showSeconds: false },
  green: { label: 'Green', order: 3, durationMinutes: 120, backgroundColor: '#38A852', clockEnabled: true, clockColor: '#FFFFFF', clockOpacity: 1, showSeconds: false }
};

function doGet(e) {
  try {
    var bypassCache = e && e.parameter && e.parameter.fresh === '1';
    var cache = CacheService.getScriptCache();
    if (!bypassCache) {
      var cached = cache.get(CACHE_KEY);
      if (cached) {
        return jsonResponse({ ok: true, state: JSON.parse(cached), cached: true });
      }
    }

    var state = readStateFromSheet_();
    try {
      cache.put(CACHE_KEY, JSON.stringify(state), CACHE_TTL_SECONDS);
    } catch (_) {
      // Cache failure is non-fatal.
    }
    return jsonResponse({ ok: true, state: state, cached: false });
  } catch (err) {
    return jsonResponse({ ok: false, error: 'server', message: String(err && err.message || err) });
  }
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  var lockAcquired = false;

  try {
    if (!e || !e.postData || typeof e.postData.contents !== 'string') {
      return jsonResponse({ ok: false, error: 'invalid', message: 'Missing request body.' });
    }
    if (e.postData.contents.length > MAX_PAYLOAD_BYTES) {
      return jsonResponse({ ok: false, error: 'invalid', message: 'Request payload is too large.' });
    }

    var body;
    try {
      body = JSON.parse(e.postData.contents);
    } catch (_) {
      return jsonResponse({ ok: false, error: 'invalid', message: 'Invalid JSON request body.' });
    }

    if (body && body.action === 'ping') {
      return jsonResponse({ ok: true, message: 'pong' });
    }

    if (!body || body.action !== 'update' || !body.config) {
      return jsonResponse({ ok: false, error: 'invalid', message: 'Expected action="update" with a config object.' });
    }

    var validation = validateConfig_(body.config);
    if (!validation.valid) {
      return jsonResponse({
        ok: false,
        error: 'validation',
        message: validation.errors[0],
        errors: validation.errors
      });
    }

    lockAcquired = lock.tryLock(10000);
    if (!lockAcquired) {
      return jsonResponse({
        ok: false,
        error: 'busy',
        message: 'Another update is in progress. Please try again in a moment.'
      });
    }

    var current = readStateFromSheet_();
    var currentRevision = Number(current.revision) || 0;
    var expectedRevision = body.expectedRevision;

    if (expectedRevision !== undefined && expectedRevision !== null && String(expectedRevision) !== '') {
      var expectedNum = Number(expectedRevision);
      if (!isNaN(expectedNum) && expectedNum !== currentRevision) {
        return jsonResponse({
          ok: false,
          error: 'conflict',
          message: 'A newer configuration exists on the spreadsheet (revision ' + currentRevision + ').',
          latest: current
        });
      }
    }

    var next = validation.config;
    next.revision = currentRevision + 1;
    next.updatedAt = new Date().toISOString();

    writeStateToSheet_(next);

    try {
      CacheService.getScriptCache().put(CACHE_KEY, JSON.stringify(next), CACHE_TTL_SECONDS);
    } catch (_) {
      // Cache update is non-fatal.
    }

    return jsonResponse({ ok: true, state: next });
  } catch (err) {
    return jsonResponse({ ok: false, error: 'server', message: String(err && err.message || err) });
  } finally {
    if (lockAcquired) {
      lock.releaseLock();
    }
  }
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
  var phases = {};
  for (var i = 0; i < PHASE_IDS.length; i++) {
    var id = PHASE_IDS[i];
    var m = PHASE_META[id];
    phases[id] = {
      id: id,
      label: m.label,
      order: m.order,
      durationMinutes: m.durationMinutes,
      backgroundColor: m.backgroundColor,
      clock: {
        enabled: m.clockEnabled,
        color: m.clockColor,
        opacity: m.clockOpacity,
        showSeconds: m.showSeconds,
        font: 'rounded',
        scale: 1,
        style: 'solid',
        glow: 'none'
      }
    };
  }
  return {
    version: 1,
    revision: 0,
    updatedAt: null,
    timezone: 'America/New_York',
    schedule: {
      id: 'default',
      startTime: '06:00',
      standby: {
        mode: DEFAULT_STANDBY_MODE,
        backgroundColor: DEFAULT_STANDBY_BG
      },
      phases: phases
    }
  };
}

function readStateFromSheet_() {
  var sheet = getOrCreateSheet_();
  var values = sheet.getDataRange().getValues();
  if (!values || values.length < 2) {
    var initial = createDefaultState_();
    initial.updatedAt = new Date().toISOString();
    writeStateToSheet_(initial);
    return initial;
  }

  var map = {};
  for (var r = 0; r < values.length; r++) {
    var key = String(values[r][0] === undefined || values[r][0] === null ? '' : values[r][0]).trim();
    if (!key || key.toLowerCase() === 'key') continue;
    map[key] = normalizeSheetCellValue_(values[r][1]);
  }

  var candidate = {
    version: map.version !== undefined ? map.version : 1,
    revision: map.revision !== undefined ? map.revision : 0,
    updatedAt: map.updatedAt || null,
    timezone: map.timezone || 'America/New_York',
    schedule: {
      id: map['schedule.id'] || 'default',
      startTime: map['schedule.startTime'] || '06:00',
      standby: {
        mode: map['schedule.standby.mode'] || DEFAULT_STANDBY_MODE,
        backgroundColor: map['schedule.standby.backgroundColor'] || DEFAULT_STANDBY_BG
      },
      phases: {}
    }
  };

  for (var i = 0; i < PHASE_IDS.length; i++) {
    var id = PHASE_IDS[i];
    var p = 'phase.' + id;
    var m = PHASE_META[id];
    candidate.schedule.phases[id] = {
      id: id,
      label: map[p + '.label'] || m.label,
      order: map[p + '.order'] !== undefined ? map[p + '.order'] : m.order,
      durationMinutes: map[p + '.durationMinutes'] !== undefined ? map[p + '.durationMinutes'] : m.durationMinutes,
      backgroundColor: map[p + '.backgroundColor'] || m.backgroundColor,
      clock: {
        enabled: map[p + '.clock.enabled'] !== undefined ? map[p + '.clock.enabled'] : m.clockEnabled,
        color: map[p + '.clock.color'] || m.clockColor,
        opacity: map[p + '.clock.opacity'] !== undefined ? map[p + '.clock.opacity'] : m.clockOpacity,
        showSeconds: map[p + '.clock.showSeconds'] !== undefined ? map[p + '.clock.showSeconds'] : m.showSeconds,
        font: map[p + '.clock.font'] || 'rounded',
        scale: map[p + '.clock.scale'] !== undefined ? map[p + '.clock.scale'] : 1,
        style: map[p + '.clock.style'] || 'solid',
        glow: map[p + '.clock.glow'] || 'none'
      }
    };
  }

  var validation = validateConfig_(candidate);
  return validation.valid ? validation.config : createDefaultState_();
}

function normalizeSheetCellValue_(raw) {
  if (raw instanceof Date && !isNaN(raw.getTime())) {
    // Handle Google Sheets auto-converting "06:00" into 1899-12-30 Date objects.
    if (raw.getFullYear() === 1899) {
      var hh = ('0' + raw.getHours()).slice(-2);
      var mm = ('0' + raw.getMinutes()).slice(-2);
      return hh + ':' + mm;
    }
    return raw.toISOString();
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

function writeStateToSheet_(state) {
  var sheet = getOrCreateSheet_();
  var ts = state.updatedAt || new Date().toISOString();

  var standby = state.schedule.standby || { mode: DEFAULT_STANDBY_MODE, backgroundColor: DEFAULT_STANDBY_BG };
  var rows = [
    ['key', 'value', 'type', 'description', 'updated_at'],
    ['version', String(state.version), 'number', 'Schema version', ts],
    ['revision', String(state.revision || 0), 'number', 'Monotonic save counter for conflict protection', ts],
    ['updatedAt', ts, 'string', 'Last configuration update (ISO 8601 UTC)', ts],
    ['timezone', sanitizeSheetText_(state.timezone), 'string', 'IANA timezone for schedule evaluation', ts],
    ['schedule.id', sanitizeSheetText_(state.schedule.id || 'default'), 'string', 'Active schedule identifier', ts],
    ['schedule.startTime', sanitizeSheetText_(state.schedule.startTime), 'string', 'Daily cycle start time (24h HH:MM)', ts],
    ['schedule.standby.mode', sanitizeSheetText_(standby.mode || DEFAULT_STANDBY_MODE), 'string', 'Outside-cycle mode (last-phase or color)', ts],
    ['schedule.standby.backgroundColor', standby.backgroundColor || DEFAULT_STANDBY_BG, 'string', 'Outside-cycle solid HEX color (when mode=color)', ts]
  ];

  for (var i = 0; i < PHASE_IDS.length; i++) {
    var id = PHASE_IDS[i];
    var p = state.schedule.phases[id];
    var prefix = 'phase.' + id;
    var label = sanitizeSheetText_(p.label || PHASE_META[id].label);
    rows.push(
      [prefix + '.label', label, 'string', 'Display name for ' + label + ' phase', ts],
      [prefix + '.order', String(p.order), 'number', 'Sequence order for ' + label + ' phase', ts],
      [prefix + '.durationMinutes', String(p.durationMinutes), 'number', 'Duration of ' + label + ' phase in minutes', ts],
      [prefix + '.backgroundColor', p.backgroundColor, 'string', 'Background HEX color for ' + label + ' phase', ts],
      [prefix + '.clock.enabled', String(Boolean(p.clock.enabled)), 'boolean', 'Show clock during ' + label + ' phase', ts],
      [prefix + '.clock.color', p.clock.color, 'string', 'Clock text HEX color during ' + label + ' phase', ts],
      [prefix + '.clock.opacity', String(Math.round(p.clock.opacity * 100) / 100), 'number', 'Clock opacity (0.1 to 1.0) during ' + label + ' phase', ts],
      [prefix + '.clock.showSeconds', String(Boolean(p.clock.showSeconds)), 'boolean', 'Show seconds during ' + label + ' phase', ts],
      [prefix + '.clock.font', sanitizeSheetText_(p.clock.font || 'rounded'), 'string', 'Clock font during ' + label + ' phase', ts],
      [prefix + '.clock.scale', String(Math.round((Number(p.clock.scale) || 1) * 100) / 100), 'number', 'Clock size multiplier (0.5 to 1.5) during ' + label + ' phase', ts],
      [prefix + '.clock.style', sanitizeSheetText_(p.clock.style || 'solid'), 'string', 'Clock style during ' + label + ' phase', ts],
      [prefix + '.clock.glow', sanitizeSheetText_(p.clock.glow || 'none'), 'string', 'Clock glow during ' + label + ' phase', ts]
    );
  }

  // Format value column as plain text ('@') so HH:MM and #HEX stay intact.
  var range = sheet.getRange(1, 1, rows.length, 5);
  sheet.getRange(1, 2, rows.length, 1).setNumberFormat('@');
  sheet.getRange(1, 5, rows.length, 1).setNumberFormat('@');
  range.setValues(rows);

  var maxRows = sheet.getMaxRows();
  if (maxRows > rows.length) {
    sheet.getRange(rows.length + 1, 1, maxRows - rows.length, 5).clearContent();
  }
}

function normalizeHex_(val) {
  if (typeof val !== 'string') return null;
  var s = val.trim();
  if (!s) return null;
  if (s.charAt(0) !== '#') s = '#' + s;
  if (/^#[0-9a-fA-F]{3}$/.test(s)) {
    s = '#' + s.charAt(1) + s.charAt(1) + s.charAt(2) + s.charAt(2) + s.charAt(3) + s.charAt(3);
  }
  return /^#[0-9a-fA-F]{6}$/.test(s) ? s.toUpperCase() : null;
}

function normalizeTime_(val) {
  if (typeof val === 'string') {
    var m = val.trim().match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
    if (m) {
      var h = Number(m[1]);
      var min = Number(m[2]);
      if (h >= 0 && h <= 23 && min >= 0 && min <= 59) {
        return ('0' + h).slice(-2) + ':' + ('0' + min).slice(-2);
      }
    }
    var m12 = val.trim().match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)$/i);
    if (m12) {
      var h12 = Number(m12[1]);
      var min12 = Number(m12[2]);
      var per = m12[3].toUpperCase();
      if (h12 >= 1 && h12 <= 12 && min12 >= 0 && min12 <= 59) {
        if (per === 'AM' && h12 === 12) h12 = 0;
        if (per === 'PM' && h12 !== 12) h12 += 12;
        return ('0' + h12).slice(-2) + ':' + ('0' + min12).slice(-2);
      }
    }
  }
  return null;
}

function parseBool_(val) {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') return val === 1 ? true : (val === 0 ? false : null);
  if (typeof val === 'string') {
    var n = val.trim().toLowerCase();
    if (n === 'true' || n === '1' || n === 'yes' || n === 'on') return true;
    if (n === 'false' || n === '0' || n === 'no' || n === 'off') return false;
  }
  return null;
}

function isValidTz_(tz) {
  if (typeof tz !== 'string' || !/^[A-Za-z0-9_+\-/]{2,64}$/.test(tz.trim())) return false;
  try {
    Utilities.formatDate(new Date(0), tz.trim(), 'yyyy-MM-dd');
    return true;
  } catch (_) {
    return false;
  }
}

function validateConfig_(raw) {
  var errors = [];
  if (!raw || typeof raw !== 'object') {
    return { valid: false, errors: ['Config must be an object.'], config: null };
  }

  var tz = typeof raw.timezone === 'string' && raw.timezone.trim() ? raw.timezone.trim() : 'America/New_York';
  if (!isValidTz_(tz)) {
    errors.push('Invalid timezone: ' + tz);
  }

  var sched = raw.schedule;
  if (!sched || typeof sched !== 'object' || !sched.phases) {
    return { valid: false, errors: ['Missing schedule or phases.'], config: null };
  }

  var startTime = normalizeTime_(sched.startTime);
  if (!startTime) {
    errors.push('startTime must be a valid HH:MM time.');
  }

  var scheduleId = typeof sched.id === 'string' && /^[a-zA-Z0-9_-]{1,32}$/.test(sched.id.trim())
    ? sched.id.trim()
    : 'default';

  var standbyRaw = sched.standby && typeof sched.standby === 'object' ? sched.standby : {};
  var standbyMode = standbyRaw.mode !== undefined && standbyRaw.mode !== null && String(standbyRaw.mode).trim() !== ''
    ? String(standbyRaw.mode).trim().toLowerCase()
    : DEFAULT_STANDBY_MODE;
  if (STANDBY_MODES.indexOf(standbyMode) === -1) {
    errors.push('standby.mode must be last-phase or color.');
  }
  var standbyBg = normalizeHex_(
    standbyRaw.backgroundColor !== undefined && standbyRaw.backgroundColor !== null && String(standbyRaw.backgroundColor).trim() !== ''
      ? String(standbyRaw.backgroundColor)
      : DEFAULT_STANDBY_BG
  );
  if (!standbyBg) {
    errors.push('standby.backgroundColor must be a valid HEX color.');
  }

  var phases = {};
  var totalMinutes = 0;

  for (var i = 0; i < PHASE_IDS.length; i++) {
    var id = PHASE_IDS[i];
    var m = PHASE_META[id];
    var pRaw = sched.phases[id];
    if (!pRaw || typeof pRaw !== 'object' || !pRaw.clock) {
      errors.push('Missing settings for phase ' + id + '.');
      continue;
    }

    var dur = Number(pRaw.durationMinutes);
    if (!isFinite(dur) || Math.floor(dur) !== dur || dur < 1 || dur > 1440) {
      errors.push(m.label + ' durationMinutes must be an integer between 1 and 1440.');
    } else {
      totalMinutes += dur;
    }

    var bg = normalizeHex_(pRaw.backgroundColor);
    if (!bg) errors.push(m.label + ' backgroundColor must be a valid HEX color.');

    var clockEnabled = parseBool_(pRaw.clock.enabled);
    if (clockEnabled === null) errors.push(m.label + ' clock.enabled must be boolean.');

    var clockColor = normalizeHex_(pRaw.clock.color);
    if (!clockColor) errors.push(m.label + ' clock.color must be a valid HEX color.');

    var opacity = Number(pRaw.clock.opacity);
    if (!isFinite(opacity) || opacity < 0.1 || opacity > 1) {
      errors.push(m.label + ' clock.opacity must be between 0.1 and 1.0.');
    }

    var showSeconds = parseBool_(pRaw.clock.showSeconds);
    if (showSeconds === null) errors.push(m.label + ' clock.showSeconds must be boolean.');

    var font = pRaw.clock.font !== undefined && pRaw.clock.font !== null && String(pRaw.clock.font).trim() !== ''
      ? String(pRaw.clock.font).trim().toLowerCase()
      : 'rounded';
    if (CLOCK_FONTS.indexOf(font) === -1) errors.push(m.label + ' clock.font is invalid.');

    var scale = pRaw.clock.scale !== undefined && pRaw.clock.scale !== null && String(pRaw.clock.scale).trim() !== ''
      ? Number(pRaw.clock.scale)
      : 1;
    if (!isFinite(scale) || scale < 0.5 || scale > 1.5) {
      errors.push(m.label + ' clock.scale must be between 0.5 and 1.5.');
    }

    var style = pRaw.clock.style !== undefined && pRaw.clock.style !== null && String(pRaw.clock.style).trim() !== ''
      ? String(pRaw.clock.style).trim().toLowerCase()
      : 'solid';
    if (CLOCK_STYLES.indexOf(style) === -1) errors.push(m.label + ' clock.style is invalid.');

    var glow = pRaw.clock.glow !== undefined && pRaw.clock.glow !== null && String(pRaw.clock.glow).trim() !== ''
      ? String(pRaw.clock.glow).trim().toLowerCase()
      : 'none';
    if (CLOCK_GLOWS.indexOf(glow) === -1) errors.push(m.label + ' clock.glow is invalid.');

    var orderNum = pRaw.order !== undefined ? Number(pRaw.order) : m.order;
    var order = isFinite(orderNum) && Math.floor(orderNum) === orderNum && orderNum >= 1 ? orderNum : m.order;

    var label = typeof pRaw.label === 'string' && pRaw.label.trim()
      ? pRaw.label.trim().replace(/[\r\n\t]+/g, ' ').slice(0, 32)
      : m.label;

    phases[id] = {
      id: id,
      label: label,
      order: order,
      durationMinutes: dur,
      backgroundColor: bg,
      clock: {
        enabled: clockEnabled,
        color: clockColor,
        opacity: Math.round(opacity * 100) / 100,
        showSeconds: showSeconds,
        font: font,
        scale: Math.round(scale * 100) / 100,
        style: style,
        glow: glow
      }
    };
  }

  if (totalMinutes > 1440) {
    errors.push('Total cycle duration (' + totalMinutes + ' min) cannot exceed 1440 minutes.');
  }

  if (errors.length > 0) {
    return { valid: false, errors: errors, config: null };
  }

  var revNum = Number(raw.revision);
  var revision = isFinite(revNum) && Math.floor(revNum) === revNum && revNum >= 0 ? revNum : 0;

  return {
    valid: true,
    errors: [],
    config: {
      version: 1,
      revision: revision,
      updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : null,
      timezone: tz,
      schedule: {
        id: scheduleId,
        startTime: startTime,
        standby: {
          mode: standbyMode,
          backgroundColor: standbyBg
        },
        phases: phases
      }
    }
  };
}

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
