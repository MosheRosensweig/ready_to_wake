/*
 * Configuration synchronization layer.
 *
 * Supports three storage modes without exposing any private credentials:
 *   1. apps-script : Bound Google Apps Script Web App (/exec) — anonymous read & write.
 *   2. sheet-csv   : Published Google Sheet CSV / GVIZ URL — anonymous read-only.
 *   3. local       : Browser localStorage fallback — instant testing & cross-tab sync.
 */
(function (root, factory) {
  const Schema = (typeof module !== 'undefined' && module.exports)
    ? require('./schema.js')
    : root.RTW.Schema;
  const api = factory(Schema, root);
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.RTW = root.RTW || {};
    root.RTW.Sync = api;
  }
})(typeof window !== 'undefined' ? window : globalThis, function (Schema, root) {
  'use strict';

  const STORAGE_KEYS = {
    displayCache: 'rtw.display.cache.v1',
    localSheet: 'rtw.local.sheet.v1',
    syncOverride: 'rtw.sync.override.v1'
  };

  const REQUEST_TIMEOUT_MS = 10000;

  function safeStorageGet(key) {
    try {
      return root && root.localStorage ? root.localStorage.getItem(key) : null;
    } catch (_) {
      return null;
    }
  }

  function safeStorageSet(key, value) {
    try {
      if (root && root.localStorage) {
        root.localStorage.setItem(key, value);
      }
      return true;
    } catch (_) {
      return false;
    }
  }

  function safeStorageRemove(key) {
    try {
      if (root && root.localStorage) {
        root.localStorage.removeItem(key);
      }
    } catch (_) {
      // Ignore storage errors.
    }
  }

  function sanitizeEndpointUrl(rawUrl) {
    if (typeof rawUrl !== 'string') return '';
    const trimmed = rawUrl.trim();
    if (!trimmed) return '';
    let parsed;
    try {
      parsed = new URL(trimmed);
    } catch (_) {
      return '';
    }
    const isHttps = parsed.protocol === 'https:';
    const isLocalHttp = parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
    if (!isHttps && !isLocalHttp) return '';
    return parsed.toString();
  }

  // Convert standard Google Sheet edit/view links into an unauthenticated CSV endpoint
  // if the user pastes a Sheet URL directly (read-only mode).
  function normalizeGoogleSheetUrl(url) {
    const clean = sanitizeEndpointUrl(url);
    if (!clean) return '';

    const parsed = new URL(clean);
    if (
      parsed.hostname === 'docs.google.com' &&
      parsed.pathname.includes('/spreadsheets/d/') &&
      !parsed.pathname.includes('/spreadsheets/d/e/') &&
      !parsed.pathname.includes('/gviz/') &&
      !parsed.searchParams.has('output')
    ) {
      const match = parsed.pathname.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
      if (match) {
        const sheetId = match[1];
        return `https://docs.google.com/spreadsheets/d/${sheetId}/gviz/tq?tqx=out:csv&sheet=Config`;
      }
    }
    return clean;
  }

  function classifyEndpoint(endpointUrl, readOnlyUrl) {
    const writeCandidate = sanitizeEndpointUrl(endpointUrl);
    const readCandidate = readOnlyUrl ? normalizeGoogleSheetUrl(readOnlyUrl) : '';

    if (writeCandidate) {
      const parsed = new URL(writeCandidate);
      const isAppsScript =
        (parsed.hostname === 'script.google.com' && parsed.pathname.includes('/macros/')) ||
        (parsed.hostname === 'script.googleusercontent.com') ||
        /\/(exec|dev)$/.test(parsed.pathname);

      if (isAppsScript) {
        return {
          mode: 'apps-script',
          writable: true,
          endpointUrl: writeCandidate,
          readUrl: readCandidate || writeCandidate,
          label: 'Google Sheet (Read & Write)'
        };
      }

      const normalizedRead = normalizeGoogleSheetUrl(writeCandidate);
      return {
        mode: 'sheet-csv',
        writable: false,
        endpointUrl: normalizedRead,
        readUrl: readCandidate || normalizedRead,
        label: 'Google Sheet (Read-only)'
      };
    }

    if (readCandidate) {
      return {
        mode: 'sheet-csv',
        writable: false,
        endpointUrl: '',
        readUrl: readCandidate,
        label: 'Google Sheet (Read-only)'
      };
    }

    return {
      mode: 'local',
      writable: true,
      endpointUrl: '',
      readUrl: '',
      label: 'Local Mode (This Browser)'
    };
  }

  function readQueryOverrides() {
    if (!root || !root.location || !root.location.search) return null;
    try {
      const params = new URLSearchParams(root.location.search);
      const endpoint = params.get('endpoint');
      const readUrl = params.get('readUrl');
      if (endpoint !== null || readUrl !== null) {
        return {
          endpointUrl: endpoint ? sanitizeEndpointUrl(endpoint) : '',
          readOnlyUrl: readUrl ? sanitizeEndpointUrl(readUrl) : ''
        };
      }
    } catch (_) {
      // Ignore URL parse errors.
    }
    return null;
  }

  function getSavedOverride() {
    const raw = safeStorageGet(STORAGE_KEYS.syncOverride);
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        return {
          endpointUrl: typeof parsed.endpointUrl === 'string' ? parsed.endpointUrl : '',
          readOnlyUrl: typeof parsed.readOnlyUrl === 'string' ? parsed.readOnlyUrl : ''
        };
      }
    } catch (_) {
      // Ignore malformed local override.
    }
    return null;
  }

  function saveOverride(endpointUrl, readOnlyUrl) {
    const cleanEndpoint = endpointUrl ? sanitizeEndpointUrl(endpointUrl) : '';
    const cleanRead = readOnlyUrl ? sanitizeEndpointUrl(readOnlyUrl) : '';
    if (endpointUrl && !cleanEndpoint) {
      throw new Error('Endpoint URL must be a valid https:// URL.');
    }
    if (readOnlyUrl && !cleanRead) {
      throw new Error('Read-only URL must be a valid https:// URL.');
    }
    safeStorageSet(STORAGE_KEYS.syncOverride, JSON.stringify({
      endpointUrl: cleanEndpoint,
      readOnlyUrl: cleanRead
    }));
    return getSyncTarget();
  }

  function clearOverride() {
    safeStorageRemove(STORAGE_KEYS.syncOverride);
    return getSyncTarget();
  }

  function getDefaultSource() {
    const src = (root && root.RTW_CONFIG_SOURCE) || {};
    return {
      endpointUrl: typeof src.endpointUrl === 'string' ? src.endpointUrl : '',
      readOnlyUrl: typeof src.readOnlyUrl === 'string' ? src.readOnlyUrl : '',
      pollIntervalMs: Number(src.pollIntervalMs) >= 5000 ? Number(src.pollIntervalMs) : 30000
    };
  }

  function getSyncTarget() {
    const defaults = getDefaultSource();
    const query = readQueryOverrides();
    if (query) {
      const target = classifyEndpoint(query.endpointUrl, query.readOnlyUrl);
      return Object.assign(target, { source: 'url-param', pollIntervalMs: defaults.pollIntervalMs });
    }
    const override = getSavedOverride();
    if (override && (override.endpointUrl || override.readOnlyUrl)) {
      const target = classifyEndpoint(override.endpointUrl, override.readOnlyUrl);
      return Object.assign(target, { source: 'local-override', pollIntervalMs: defaults.pollIntervalMs });
    }
    const target = classifyEndpoint(defaults.endpointUrl, defaults.readOnlyUrl);
    return Object.assign(target, { source: 'config-source', pollIntervalMs: defaults.pollIntervalMs });
  }

  function appendCacheBuster(url) {
    const sep = url.includes('?') ? '&' : '?';
    const token = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    return `${url}${sep}_rtw=${encodeURIComponent(token)}`;
  }

  async function fetchWithTimeout(url, options, timeoutMs = REQUEST_TIMEOUT_MS) {
    const hasAbort = typeof AbortController !== 'undefined';
    const controller = hasAbort ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
      const opts = controller ? Object.assign({}, options, { signal: controller.signal }) : options;
      return await fetch(url, opts);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function parsePayloadText(text) {
    const trimmed = String(text || '').trim();
    if (!trimmed) {
      return { valid: false, errors: ['Empty response from configuration endpoint.'], config: null };
    }

    // 1. JSON payload (Apps Script Web App)
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      let json;
      try {
        json = JSON.parse(trimmed);
      } catch (_) {
        return { valid: false, errors: ['Invalid JSON received from endpoint.'], config: null };
      }

      if (json && json.ok === false) {
        return {
          valid: false,
          errors: [json.message || 'Endpoint reported an error.'],
          config: null
        };
      }

      const candidate = (json && json.state) || (json && json.config) || json;
      if (Array.isArray(candidate)) {
        return Schema.rowsToConfig(candidate);
      }
      if (candidate && Array.isArray(candidate.rows)) {
        return Schema.rowsToConfig(candidate.rows);
      }
      return Schema.validateConfig(candidate);
    }

    // 2. Google Visualization JSONP payload
    if (trimmed.includes('google.visualization.Query.setResponse(')) {
      const match = trimmed.match(/google\.visualization\.Query\.setResponse\(([\s\S]+)\);?\s*$/);
      if (match) {
        try {
          const gviz = JSON.parse(match[1]);
          const rows = (gviz.table && Array.isArray(gviz.table.rows))
            ? gviz.table.rows.map((r) => (r.c || []).map((cell) => (cell ? cell.v : '')))
            : [];
          return Schema.rowsToConfig(rows);
        } catch (_) {
          return { valid: false, errors: ['Could not parse Google Visualization response.'], config: null };
        }
      }
    }

    // 3. Reject obvious HTML error / sign-in pages clearly
    if (/^<!doctype\s+html/i.test(trimmed) || /^<html/i.test(trimmed)) {
      return {
        valid: false,
        errors: ['Received an HTML page instead of configuration data. Ensure the Google Sheet or Apps Script Web App is publicly accessible ("Anyone").'],
        config: null
      };
    }

    // 4. CSV payload (Published Google Sheet CSV or gviz CSV)
    const rows = Schema.parseCsv(trimmed);
    return Schema.rowsToConfig(rows);
  }

  function loadLocalSheetConfig() {
    const raw = safeStorageGet(STORAGE_KEYS.localSheet);
    if (!raw) {
      return Schema.createDefaultConfig();
    }
    try {
      const parsed = JSON.parse(raw);
      const res = Schema.validateConfig(parsed);
      if (res.valid) return res.config;
    } catch (_) {
      // Fall back to defaults.
    }
    return Schema.createDefaultConfig();
  }

  function saveLocalSheetConfig(config) {
    safeStorageSet(STORAGE_KEYS.localSheet, JSON.stringify(config));
  }

  function getEndpointCacheKey(targetOverride) {
    const t = targetOverride || getSyncTarget();
    if (t.mode === 'local') return 'local';
    return `${t.mode}|${t.endpointUrl || ''}|${t.readUrl || ''}`;
  }

  function loadCachedDisplayConfig(targetOverride) {
    const raw = safeStorageGet(STORAGE_KEYS.displayCache);
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw);
      const expectedKey = getEndpointCacheKey(targetOverride);
      // Ignore cached config belonging to a different endpoint (e.g. Local Mode vs live Sheet)
      // so a higher revision from one source cannot block a lower revision from another.
      if (parsed && parsed.endpointKey && parsed.endpointKey !== expectedKey) {
        return null;
      }
      const candidate = parsed && parsed.config ? parsed.config : parsed;
      const res = Schema.validateConfig(candidate);
      if (res.valid) return res.config;
    } catch (_) {
      // Ignore corrupt cache.
    }
    return null;
  }

  function saveCachedDisplayConfig(config, targetOverride) {
    safeStorageSet(STORAGE_KEYS.displayCache, JSON.stringify({
      savedAt: new Date().toISOString(),
      endpointKey: getEndpointCacheKey(targetOverride),
      config
    }));
  }

  async function fetchRemoteConfig(targetOverride) {
    const target = targetOverride || getSyncTarget();

    if (target.mode === 'local') {
      return {
        ok: true,
        mode: 'local',
        writable: true,
        config: loadLocalSheetConfig()
      };
    }

    const url = appendCacheBuster(target.readUrl);
    let response;
    try {
      response = await fetchWithTimeout(url, {
        method: 'GET',
        cache: 'no-store',
        redirect: 'follow',
        credentials: 'omit'
      });
    } catch (err) {
      return {
        ok: false,
        mode: target.mode,
        error: 'network',
        message: err && err.name === 'AbortError'
          ? 'Connection timed out while checking the spreadsheet.'
          : 'Could not reach the configuration spreadsheet. Check internet connectivity.'
      };
    }

    if (!response.ok) {
      return {
        ok: false,
        mode: target.mode,
        error: 'http',
        message: `Spreadsheet endpoint returned HTTP ${response.status}.`
      };
    }

    const text = await response.text();
    const parsed = parsePayloadText(text);
    if (!parsed.valid) {
      return {
        ok: false,
        mode: target.mode,
        error: 'invalid',
        message: parsed.errors[0] || 'Invalid configuration data received.',
        errors: parsed.errors
      };
    }

    return {
      ok: true,
      mode: target.mode,
      writable: target.writable,
      config: parsed.config
    };
  }

  async function saveRemoteConfig(config, options = {}) {
    const target = options.target || getSyncTarget();
    const validation = Schema.validateConfig(config);
    if (!validation.valid) {
      return {
        ok: false,
        error: 'validation',
        message: validation.errors[0],
        errors: validation.errors
      };
    }

    const expectedRevision = options.force
      ? null
      : (options.expectedRevision !== undefined ? Number(options.expectedRevision) : null);

    if (target.mode === 'local') {
      const current = loadLocalSheetConfig();
      const currentRev = Number(current.revision) || 0;
      if (expectedRevision !== null && expectedRevision !== currentRev) {
        return {
          ok: false,
          error: 'conflict',
          message: 'Another browser tab updated the configuration while you were editing.',
          latest: current
        };
      }
      const next = Schema.clone(validation.config);
      next.revision = currentRev + 1;
      next.updatedAt = new Date().toISOString();
      saveLocalSheetConfig(next);
      saveCachedDisplayConfig(next, target);
      return {
        ok: true,
        mode: 'local',
        config: next
      };
    }

    if (!target.writable || target.mode !== 'apps-script') {
      return {
        ok: false,
        error: 'readonly',
        message: 'This connection is read-only. To save changes remotely, deploy google-apps-script/Code.gs and paste its Web App URL in Connection Settings.'
      };
    }

    // Use text/plain to keep the request CORS-simple (no OPTIONS preflight),
    // which Google Apps Script Web Apps do not support.
    const payload = JSON.stringify({
      action: 'update',
      expectedRevision,
      config: validation.config
    });

    let response;
    try {
      response = await fetchWithTimeout(target.endpointUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'text/plain;charset=utf-8'
        },
        body: payload,
        cache: 'no-store',
        redirect: 'follow',
        credentials: 'omit'
      }, 15000);
    } catch (err) {
      return {
        ok: false,
        error: 'network',
        message: err && err.name === 'AbortError'
          ? 'Saving timed out. Please check your connection and try again.'
          : 'Could not reach the Google Sheet endpoint. Your changes have not been lost.'
      };
    }

    if (!response.ok) {
      return {
        ok: false,
        error: 'http',
        message: `Save failed with HTTP ${response.status}. Ensure the Apps Script Web App is deployed with access set to "Anyone".`
      };
    }

    const text = await response.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch (_) {
      return {
        ok: false,
        error: 'invalid',
        message: 'Unexpected response from Apps Script. Check that the Web App URL ends with /exec and allows "Anyone" access.'
      };
    }

    if (!json || json.ok === false) {
      if (json && json.error === 'conflict') {
        const latestRes = Schema.validateConfig(json.latest);
        return {
          ok: false,
          error: 'conflict',
          message: json.message || 'A newer configuration exists on the spreadsheet.',
          latest: latestRes.valid ? latestRes.config : null
        };
      }
      return {
        ok: false,
        error: (json && json.error) || 'server',
        message: (json && json.message) || 'Saving failed on the spreadsheet endpoint.'
      };
    }

    const savedRes = Schema.validateConfig(json.state || json.config);
    if (!savedRes.valid) {
      return {
        ok: false,
        error: 'invalid',
        message: 'Changes may have saved, but the returned configuration could not be validated.'
      };
    }

    // Detect an older deployed Code.gs that silently dropped newly added fields.
    if (Schema.computeSignature(savedRes.config) !== Schema.computeSignature(validation.config)) {
      return {
        ok: false,
        error: 'outdated-backend',
        latestRevision: savedRes.config.revision,
        message: 'Your Google Apps Script (Code.gs) is an older version and did not save all changes (such as Color Transition settings). Open your Sheet → Extensions → Apps Script, paste the latest Code.gs, Save, then Deploy → Manage deployments → Edit → New version → Deploy.'
      };
    }

    saveCachedDisplayConfig(savedRes.config, target);
    return {
      ok: true,
      mode: 'apps-script',
      config: savedRes.config
    };
  }

  async function testConnection(endpointUrl, readOnlyUrl) {
    const target = classifyEndpoint(endpointUrl, readOnlyUrl);
    if (target.mode === 'local') {
      return {
        ok: true,
        mode: 'local',
        writable: true,
        message: 'No endpoint URL entered — Local Mode active (syncs between tabs in this browser).',
        config: loadLocalSheetConfig()
      };
    }
    const result = await fetchRemoteConfig(target);
    if (!result.ok) {
      return Object.assign({}, result, { target });
    }
    return {
      ok: true,
      mode: target.mode,
      writable: target.writable,
      config: result.config,
      target,
      message: target.writable
        ? `Connected (Read & Write) — revision ${result.config.revision}.`
        : `Connected (Read-only) — revision ${result.config.revision}. Add an Apps Script Web App URL to enable saving from Admin Mode.`
    };
  }

  function buildDisplayUrl(currentHref, targetOverride) {
    const target = targetOverride || getSyncTarget();
    const url = new URL('./index.html', currentHref);
    if (target.source === 'local-override' || target.source === 'url-param') {
      if (target.endpointUrl) {
        url.searchParams.set('endpoint', target.endpointUrl);
      } else if (target.source === 'url-param' && target.mode === 'local') {
        // Preserve explicit ?endpoint= (Local Mode override) when opening Display Mode.
        url.searchParams.set('endpoint', '');
      }
      if (target.readUrl && target.readUrl !== target.endpointUrl) {
        url.searchParams.set('readUrl', target.readUrl);
      }
    }
    return url.toString();
  }

  return {
    STORAGE_KEYS,
    sanitizeEndpointUrl,
    normalizeGoogleSheetUrl,
    classifyEndpoint,
    getEndpointCacheKey,
    getSyncTarget,
    saveOverride,
    clearOverride,
    loadLocalSheetConfig,
    loadCachedDisplayConfig,
    saveCachedDisplayConfig,
    parsePayloadText,
    fetchRemoteConfig,
    saveRemoteConfig,
    testConnection,
    buildDisplayUrl
  };
});
