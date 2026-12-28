/*
 * Configuration schema, validation, serialization, and spreadsheet/CSV helpers.
 * Designed to stay extensible for future phases, schedules, backgrounds, and devices.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.RTW = root.RTW || {};
    root.RTW.Schema = api;
  }
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  const SCHEMA_VERSION = 1;
  const MAX_CYCLE_MINUTES = 1440;
  const MIN_PHASE_MINUTES = 1;
  const MAX_PHASE_MINUTES = 1440;
  const MIN_CLOCK_OPACITY = 0.1;
  const MAX_CLOCK_OPACITY = 1;
  const MIN_CLOCK_SCALE = 0.5;
  const MAX_CLOCK_SCALE = 3;
  const MIN_BG_BRIGHTNESS = 0;
  const MAX_BG_BRIGHTNESS = 1;
  const DEFAULT_BG_BRIGHTNESS = 0.68;
  const MIN_ICON_SCALE = 0.5;
  const MAX_ICON_SCALE = 3;
  const MIN_ICON_OPACITY = 0.1;
  const MAX_ICON_OPACITY = 1;

  const CLOCK_FONTS = [
    { id: 'rounded', label: 'Rounded' },
    { id: 'clean', label: 'Clean Sans' },
    { id: 'mono', label: 'Digital Mono' },
    { id: 'serif', label: 'Classic Serif' },
    { id: 'condensed', label: 'Bold Display' }
  ];
  const CLOCK_FONT_IDS = CLOCK_FONTS.map((f) => f.id);

  const CLOCK_STYLES = [
    { id: 'solid', label: 'Solid' },
    { id: 'light', label: 'Thin' },
    { id: 'bold', label: 'Heavy' },
    { id: 'outline', label: 'Outline' },
    { id: 'pill', label: 'Soft Pill' }
  ];
  const CLOCK_STYLE_IDS = CLOCK_STYLES.map((s) => s.id);

  const CLOCK_GLOWS = [
    { id: 'none', label: 'Off' },
    { id: 'soft', label: 'Soft' },
    { id: 'medium', label: 'Medium' },
    { id: 'strong', label: 'Bright' }
  ];
  const CLOCK_GLOW_IDS = CLOCK_GLOWS.map((g) => g.id);

  const DEFAULT_CLOCK_APPEARANCE = {
    font: 'rounded',
    scale: 1,
    style: 'solid',
    glow: 'none'
  };

  const ICON_TYPES = [
    { id: 'none', label: 'None' },
    { id: 'hand', label: 'Hand' },
    { id: 'walk', label: 'Walk' }
  ];
  const ICON_TYPE_IDS = ICON_TYPES.map((i) => i.id);
  const ICON_STYLES = [
    { id: 'solid', label: 'Solid' },
    { id: 'outline', label: 'Outline' }
  ];
  const ICON_STYLE_IDS = ICON_STYLES.map((s) => s.id);
  const DEFAULT_ICON_PRESETS = ['#FFFFFF', '#D93636', '#F4D34F', '#38A852', '#FF6B00', '#0F172A'];
  const DEFAULT_ICON = {
    type: 'none',
    color: '#FFFFFF',
    glow: 'none',
    scale: 1,
    opacity: 1,
    style: 'solid'
  };

  const TRANSITION_MODES = ['continuous', 'minutes'];
  const DEFAULT_TRANSITION = {
    enabled: true,
    mode: 'continuous',
    durationMinutes: 10
  };
  const TRANSITION_EASE_POWER = 2.5;

  const STANDBY_MODES = ['last-phase', 'color'];
  const DEFAULT_STANDBY = {
    mode: 'color',
    backgroundColor: '#000000',
    backgroundBrightness: DEFAULT_BG_BRIGHTNESS,
    presets: ['#000000', '#0A0E17', '#0F172A', '#1E1B4B', '#1C1917'],
    defaultIconColor: '#FFFFFF',
    icon: {
      type: 'none',
      color: '#FFFFFF',
      glow: 'none',
      scale: 1,
      opacity: 1,
      style: 'solid'
    },
    clock: {
      enabled: true,
      color: '#FFFFFF',
      opacity: 0.75,
      showSeconds: false,
      font: 'rounded',
      scale: 1,
      style: 'solid',
      glow: 'medium'
    }
  };

  // Ordered registry of phases supported by the current 3-phase UI.
  // Adding phases later only requires registering metadata here (or reading dynamic phase.* keys).
  const PHASE_IDS = ['red', 'yellow', 'green'];

  const PHASE_META = {
    red: {
      id: 'red',
      order: 1,
      label: 'Red',
      meaning: 'Still bedtime — stay in bed',
      defaultDuration: 30,
      defaultBackground: '#D93636',
      defaultIconColor: '#FFFFFF',
      presets: ['#D93636', '#B91C1C', '#991B1B', '#C2410C', '#881337'],
      defaultClock: {
        enabled: false,
        color: '#FFFFFF',
        opacity: 0.8,
        showSeconds: false
      }
    },
    yellow: {
      id: 'yellow',
      order: 2,
      label: 'Yellow',
      meaning: 'Almost time to wake up',
      defaultDuration: 30,
      defaultBackground: '#F4D34F',
      defaultIconColor: '#D93636',
      presets: ['#F4D34F', '#EAB308', '#F59E0B', '#D97706', '#FDE047'],
      defaultClock: {
        enabled: true,
        color: '#FFFFFF',
        opacity: 0.8,
        showSeconds: false
      }
    },
    green: {
      id: 'green',
      order: 3,
      label: 'Green',
      meaning: 'It is okay to wake up',
      defaultDuration: 120,
      defaultBackground: '#38A852',
      defaultIconColor: '#FFFFFF',
      presets: ['#38A852', '#16A34A', '#15803D', '#0D9488', '#22C55E'],
      defaultClock: {
        enabled: true,
        color: '#FFFFFF',
        opacity: 1,
        showSeconds: false
      }
    }
  };

  const COMMON_TIMEZONES = [
    'America/New_York',
    'America/Chicago',
    'America/Denver',
    'America/Phoenix',
    'America/Los_Angeles',
    'America/Anchorage',
    'Pacific/Honolulu',
    'America/Toronto',
    'America/Vancouver',
    'America/Mexico_City',
    'America/Sao_Paulo',
    'Europe/London',
    'Europe/Dublin',
    'Europe/Paris',
    'Europe/Berlin',
    'Europe/Madrid',
    'Europe/Rome',
    'Europe/Amsterdam',
    'Europe/Zurich',
    'Europe/Stockholm',
    'Europe/Athens',
    'Asia/Jerusalem',
    'Asia/Dubai',
    'Asia/Kolkata',
    'Asia/Bangkok',
    'Asia/Singapore',
    'Asia/Shanghai',
    'Asia/Tokyo',
    'Asia/Seoul',
    'Australia/Sydney',
    'Australia/Melbourne',
    'Pacific/Auckland',
    'UTC'
  ];

  function detectTimeZone() {
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (tz && isValidTimeZone(tz)) return tz;
    } catch (_) {
      // Ignore environments without Intl timezone lookup.
    }
    return 'America/New_York';
  }

  function isValidTimeZone(tz) {
    if (typeof tz !== 'string' || !tz.trim()) return false;
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: tz.trim() }).format(new Date(0));
      return true;
    } catch (_) {
      return false;
    }
  }

  function clone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function createDefaultConfig(timezoneOverride) {
    const tz = timezoneOverride && isValidTimeZone(timezoneOverride)
      ? timezoneOverride.trim()
      : detectTimeZone();

    const phases = {};
    for (const id of PHASE_IDS) {
      const meta = PHASE_META[id];
      phases[id] = {
        id: meta.id,
        label: meta.label,
        order: meta.order,
        durationMinutes: meta.defaultDuration,
        backgroundColor: meta.defaultBackground,
        backgroundBrightness: DEFAULT_BG_BRIGHTNESS,
        icon: {
          type: 'none',
          color: meta.defaultIconColor || '#FFFFFF',
          glow: 'none',
          scale: 1,
          opacity: 1,
          style: 'solid'
        },
        clock: {
          enabled: meta.defaultClock.enabled,
          color: meta.defaultClock.color,
          opacity: meta.defaultClock.opacity,
          showSeconds: meta.defaultClock.showSeconds,
          font: DEFAULT_CLOCK_APPEARANCE.font,
          scale: DEFAULT_CLOCK_APPEARANCE.scale,
          style: DEFAULT_CLOCK_APPEARANCE.style,
          glow: DEFAULT_CLOCK_APPEARANCE.glow
        }
      };
    }

    return {
      version: SCHEMA_VERSION,
      revision: 0,
      updatedAt: null,
      timezone: tz,
      schedule: {
        id: 'default',
        startTime: '06:00',
        transition: clone(DEFAULT_TRANSITION),
        standby: {
          mode: DEFAULT_STANDBY.mode,
          backgroundColor: DEFAULT_STANDBY.backgroundColor,
          backgroundBrightness: DEFAULT_STANDBY.backgroundBrightness,
          icon: clone(DEFAULT_STANDBY.icon),
          clock: clone(DEFAULT_STANDBY.clock)
        },
        phases
      }
    };
  }

  function normalizeHex(value) {
    if (typeof value !== 'string') return null;
    let clean = value.trim();
    if (!clean) return null;
    if (!clean.startsWith('#')) clean = '#' + clean;
    if (/^#[0-9a-fA-F]{3}$/.test(clean)) {
      clean = '#' + clean[1] + clean[1] + clean[2] + clean[2] + clean[3] + clean[3];
    }
    if (/^#[0-9a-fA-F]{6}$/.test(clean)) {
      return clean.toUpperCase();
    }
    return null;
  }

  function normalizeTimeHHMM(value) {
    if (value instanceof Date && !Number.isNaN(value.getTime())) {
      const hh = String(value.getHours()).padStart(2, '0');
      const mm = String(value.getMinutes()).padStart(2, '0');
      return `${hh}:${mm}`;
    }
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    if (!trimmed) return null;

    // Plain 24-hour HH:MM or HH:MM:SS
    let match = trimmed.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
    if (match) {
      const h = Number(match[1]);
      const m = Number(match[2]);
      if (h >= 0 && h <= 23 && m >= 0 && m <= 59) {
        return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
      }
      return null;
    }

    // 12-hour format exported by spreadsheets (e.g. "6:00:00 AM" or "6:30 PM")
    match = trimmed.match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)$/i);
    if (match) {
      let h = Number(match[1]);
      const m = Number(match[2]);
      const period = match[3].toUpperCase();
      if (h < 1 || h > 12 || m < 0 || m > 59) return null;
      if (period === 'AM' && h === 12) h = 0;
      if (period === 'PM' && h !== 12) h += 12;
      return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    }

    // Google Sheets serialized time-only ISO string (e.g. 1899-12-30T06:00:00.000Z)
    match = trimmed.match(/^1899-12-3[01]T(\d{2}):(\d{2})/);
    if (match) {
      const h = Number(match[1]);
      const m = Number(match[2]);
      if (h >= 0 && h <= 23 && m >= 0 && m <= 59) {
        return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
      }
    }

    return null;
  }

  function parseBoolean(value) {
    if (typeof value === 'boolean') return value;
    if (typeof value === 'number') {
      if (value === 1) return true;
      if (value === 0) return false;
      return null;
    }
    if (typeof value === 'string') {
      const norm = value.trim().toLowerCase();
      if (['true', '1', 'yes', 'on'].includes(norm)) return true;
      if (['false', '0', 'no', 'off'].includes(norm)) return false;
    }
    return null;
  }

  function parseStrictNumber(value) {
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (!trimmed) return null;
      const num = Number(trimmed);
      return Number.isFinite(num) ? num : null;
    }
    return null;
  }

  function sanitizeLabel(value, fallback) {
    if (typeof value !== 'string') return fallback;
    const cleaned = value.trim().replace(/[\r\n\t]+/g, ' ').slice(0, 32);
    return cleaned || fallback;
  }

  function validateIconSettings(iconRaw, defaultColor, label, errors) {
    const fallback = {
      type: 'none',
      color: defaultColor || DEFAULT_ICON.color,
      glow: 'none',
      scale: DEFAULT_ICON.scale,
      opacity: DEFAULT_ICON.opacity,
      style: DEFAULT_ICON.style
    };
    if (!iconRaw || typeof iconRaw !== 'object') {
      return fallback;
    }

    const typeRaw = iconRaw.type !== undefined && iconRaw.type !== null && String(iconRaw.type).trim() !== ''
      ? String(iconRaw.type).trim().toLowerCase()
      : 'none';
    if (!ICON_TYPE_IDS.includes(typeRaw)) {
      errors.push(`${label} icon type must be one of: ${ICON_TYPE_IDS.join(', ')}.`);
    }

    const colorInput = iconRaw.color !== undefined && iconRaw.color !== null && String(iconRaw.color).trim() !== ''
      ? iconRaw.color
      : fallback.color;
    const iconColor = normalizeHex(colorInput);
    if (!iconColor) {
      errors.push(`${label} icon color must be a valid HEX color.`);
    }

    const glowRaw = iconRaw.glow !== undefined && iconRaw.glow !== null && String(iconRaw.glow).trim() !== ''
      ? String(iconRaw.glow).trim().toLowerCase()
      : 'none';
    if (!CLOCK_GLOW_IDS.includes(glowRaw)) {
      errors.push(`${label} icon glow must be one of: ${CLOCK_GLOW_IDS.join(', ')}.`);
    }

    const scaleRaw = iconRaw.scale !== undefined && iconRaw.scale !== null && String(iconRaw.scale).trim() !== ''
      ? parseStrictNumber(iconRaw.scale)
      : DEFAULT_ICON.scale;
    if (scaleRaw === null || scaleRaw < MIN_ICON_SCALE || scaleRaw > MAX_ICON_SCALE) {
      errors.push(`${label} icon size must be between ${Math.round(MIN_ICON_SCALE * 100)}% and ${Math.round(MAX_ICON_SCALE * 100)}%.`);
    }

    const opacityRaw = iconRaw.opacity !== undefined && iconRaw.opacity !== null && String(iconRaw.opacity).trim() !== ''
      ? parseStrictNumber(iconRaw.opacity)
      : DEFAULT_ICON.opacity;
    if (opacityRaw === null || opacityRaw < MIN_ICON_OPACITY || opacityRaw > MAX_ICON_OPACITY) {
      errors.push(`${label} icon opacity must be between ${Math.round(MIN_ICON_OPACITY * 100)}% and 100%.`);
    }

    const styleRaw = iconRaw.style !== undefined && iconRaw.style !== null && String(iconRaw.style).trim() !== ''
      ? String(iconRaw.style).trim().toLowerCase()
      : DEFAULT_ICON.style;
    if (!ICON_STYLE_IDS.includes(styleRaw)) {
      errors.push(`${label} icon style must be one of: ${ICON_STYLE_IDS.join(', ')}.`);
    }

    return {
      type: ICON_TYPE_IDS.includes(typeRaw) ? typeRaw : 'none',
      color: iconColor || fallback.color,
      glow: CLOCK_GLOW_IDS.includes(glowRaw) ? glowRaw : 'none',
      scale: scaleRaw !== null ? Math.round(scaleRaw * 100) / 100 : DEFAULT_ICON.scale,
      opacity: opacityRaw !== null ? Math.round(opacityRaw * 100) / 100 : DEFAULT_ICON.opacity,
      style: ICON_STYLE_IDS.includes(styleRaw) ? styleRaw : DEFAULT_ICON.style
    };
  }

  function validateClockSettings(clockRaw, defaults, label, errors, requireObject) {
    if (!clockRaw || typeof clockRaw !== 'object') {
      if (requireObject) {
        errors.push(`Missing ${label} clock settings.`);
        return null;
      }
      return clone(defaults);
    }

    const enabledRaw = clockRaw.enabled !== undefined ? parseBoolean(clockRaw.enabled) : defaults.enabled;
    if (enabledRaw === null) {
      errors.push(`${label} clock enabled flag must be true or false.`);
    }

    const colorInput = clockRaw.color !== undefined && clockRaw.color !== null && String(clockRaw.color).trim() !== ''
      ? clockRaw.color
      : defaults.color;
    const clockColor = normalizeHex(colorInput);
    if (!clockColor) {
      errors.push(`${label} clock text color must be a valid HEX color.`);
    }

    const opacityRaw = clockRaw.opacity !== undefined && clockRaw.opacity !== null && String(clockRaw.opacity).trim() !== ''
      ? parseStrictNumber(clockRaw.opacity)
      : defaults.opacity;
    if (opacityRaw === null || opacityRaw < MIN_CLOCK_OPACITY || opacityRaw > MAX_CLOCK_OPACITY) {
      errors.push(`${label} clock brightness must be between ${Math.round(MIN_CLOCK_OPACITY * 100)}% and 100%.`);
    }

    const showSecondsRaw = clockRaw.showSeconds !== undefined ? parseBoolean(clockRaw.showSeconds) : defaults.showSeconds;
    if (showSecondsRaw === null) {
      errors.push(`${label} show seconds flag must be true or false.`);
    }

    const fontRaw = clockRaw.font !== undefined && clockRaw.font !== null && String(clockRaw.font).trim() !== ''
      ? String(clockRaw.font).trim().toLowerCase()
      : (defaults.font || DEFAULT_CLOCK_APPEARANCE.font);
    if (!CLOCK_FONT_IDS.includes(fontRaw)) {
      errors.push(`${label} clock font must be one of: ${CLOCK_FONT_IDS.join(', ')}.`);
    }

    const scaleRaw = clockRaw.scale !== undefined && clockRaw.scale !== null && String(clockRaw.scale).trim() !== ''
      ? parseStrictNumber(clockRaw.scale)
      : (defaults.scale || DEFAULT_CLOCK_APPEARANCE.scale);
    if (scaleRaw === null || scaleRaw < MIN_CLOCK_SCALE || scaleRaw > MAX_CLOCK_SCALE) {
      errors.push(`${label} clock size must be between ${Math.round(MIN_CLOCK_SCALE * 100)}% and ${Math.round(MAX_CLOCK_SCALE * 100)}%.`);
    }

    const styleRaw = clockRaw.style !== undefined && clockRaw.style !== null && String(clockRaw.style).trim() !== ''
      ? String(clockRaw.style).trim().toLowerCase()
      : (defaults.style || DEFAULT_CLOCK_APPEARANCE.style);
    if (!CLOCK_STYLE_IDS.includes(styleRaw)) {
      errors.push(`${label} clock style must be one of: ${CLOCK_STYLE_IDS.join(', ')}.`);
    }

    const glowRaw = clockRaw.glow !== undefined && clockRaw.glow !== null && String(clockRaw.glow).trim() !== ''
      ? String(clockRaw.glow).trim().toLowerCase()
      : (defaults.glow || DEFAULT_CLOCK_APPEARANCE.glow);
    if (!CLOCK_GLOW_IDS.includes(glowRaw)) {
      errors.push(`${label} clock glow must be one of: ${CLOCK_GLOW_IDS.join(', ')}.`);
    }

    return {
      enabled: enabledRaw !== null ? enabledRaw : defaults.enabled,
      color: clockColor || defaults.color,
      opacity: opacityRaw !== null ? Math.round(opacityRaw * 100) / 100 : defaults.opacity,
      showSeconds: showSecondsRaw !== null ? showSecondsRaw : defaults.showSeconds,
      font: CLOCK_FONT_IDS.includes(fontRaw) ? fontRaw : (defaults.font || DEFAULT_CLOCK_APPEARANCE.font),
      scale: scaleRaw !== null ? Math.round(scaleRaw * 100) / 100 : (defaults.scale || DEFAULT_CLOCK_APPEARANCE.scale),
      style: CLOCK_STYLE_IDS.includes(styleRaw) ? styleRaw : (defaults.style || DEFAULT_CLOCK_APPEARANCE.style),
      glow: CLOCK_GLOW_IDS.includes(glowRaw) ? glowRaw : (defaults.glow || DEFAULT_CLOCK_APPEARANCE.glow)
    };
  }

  function validateConfig(raw) {
    const errors = [];
    if (!raw || typeof raw !== 'object') {
      return { valid: false, errors: ['Configuration must be an object.'], config: null };
    }

    const versionRaw = raw.version !== undefined ? parseStrictNumber(raw.version) : SCHEMA_VERSION;
    if (versionRaw === null || !Number.isInteger(versionRaw) || versionRaw < 1) {
      errors.push('Configuration version must be a positive integer.');
    }

    const revisionRaw = raw.revision !== undefined ? parseStrictNumber(raw.revision) : 0;
    const revision = revisionRaw !== null && Number.isInteger(revisionRaw) && revisionRaw >= 0
      ? revisionRaw
      : 0;
    if (raw.revision !== undefined && (revisionRaw === null || !Number.isInteger(revisionRaw) || revisionRaw < 0)) {
      errors.push('Configuration revision must be a non-negative integer.');
    }

    let updatedAt = null;
    if (raw.updatedAt !== undefined && raw.updatedAt !== null && String(raw.updatedAt).trim() !== '') {
      const d = new Date(raw.updatedAt);
      if (Number.isNaN(d.getTime())) {
        errors.push('updatedAt must be a valid ISO timestamp.');
      } else {
        updatedAt = d.toISOString();
      }
    }

    const timezone = typeof raw.timezone === 'string' && raw.timezone.trim()
      ? raw.timezone.trim()
      : detectTimeZone();
    if (!isValidTimeZone(timezone)) {
      errors.push(`Invalid timezone: "${raw.timezone}".`);
    }

    const scheduleRaw = raw.schedule;
    if (!scheduleRaw || typeof scheduleRaw !== 'object') {
      return { valid: false, errors: ['Missing schedule configuration.'], config: null };
    }

    const startTime = normalizeTimeHHMM(scheduleRaw.startTime);
    if (!startTime) {
      errors.push('Start time must be a valid time in HH:MM format.');
    }

    const scheduleId = typeof scheduleRaw.id === 'string' && /^[a-zA-Z0-9_-]{1,32}$/.test(scheduleRaw.id.trim())
      ? scheduleRaw.id.trim()
      : 'default';

    // Optional standby/outside-cycle background settings (backward compatible).
    const standbyRaw = scheduleRaw.standby && typeof scheduleRaw.standby === 'object' ? scheduleRaw.standby : {};
    const standbyMode = standbyRaw.mode !== undefined && standbyRaw.mode !== null && String(standbyRaw.mode).trim() !== ''
      ? String(standbyRaw.mode).trim().toLowerCase()
      : DEFAULT_STANDBY.mode;
    if (!STANDBY_MODES.includes(standbyMode)) {
      errors.push('Outside-cycle mode must be "last-phase" or "color".');
    }
    const standbyBgInput = standbyRaw.backgroundColor !== undefined && standbyRaw.backgroundColor !== null && String(standbyRaw.backgroundColor).trim() !== ''
      ? standbyRaw.backgroundColor
      : DEFAULT_STANDBY.backgroundColor;
    const standbyBg = normalizeHex(standbyBgInput);
    if (!standbyBg) {
      errors.push('Outside-cycle background color must be a valid 6-digit HEX color.');
    }
    const standbyBrightnessRaw = standbyRaw.backgroundBrightness !== undefined && standbyRaw.backgroundBrightness !== null && String(standbyRaw.backgroundBrightness).trim() !== ''
      ? parseStrictNumber(standbyRaw.backgroundBrightness)
      : DEFAULT_STANDBY.backgroundBrightness;
    if (standbyBrightnessRaw === null || standbyBrightnessRaw < MIN_BG_BRIGHTNESS || standbyBrightnessRaw > MAX_BG_BRIGHTNESS) {
      errors.push('Outside-cycle background brightness must be between 0% and 100%.');
    }
    const standbyIcon = validateIconSettings(
      standbyRaw.icon,
      DEFAULT_STANDBY.defaultIconColor,
      'Outside-cycle',
      errors
    );
    const standbyClock = validateClockSettings(
      standbyRaw.clock,
      DEFAULT_STANDBY.clock,
      'Outside-cycle',
      errors,
      false
    );

    // Optional color transition settings (backward compatible; enabled & continuous by default).
    const transRaw = scheduleRaw.transition && typeof scheduleRaw.transition === 'object' ? scheduleRaw.transition : {};
    const transEnabledRaw = transRaw.enabled !== undefined && transRaw.enabled !== null && String(transRaw.enabled).trim() !== ''
      ? parseBoolean(transRaw.enabled)
      : DEFAULT_TRANSITION.enabled;
    if (transEnabledRaw === null) {
      errors.push('Transition enabled flag must be true or false.');
    }
    const transMode = transRaw.mode !== undefined && transRaw.mode !== null && String(transRaw.mode).trim() !== ''
      ? String(transRaw.mode).trim().toLowerCase()
      : DEFAULT_TRANSITION.mode;
    if (!TRANSITION_MODES.includes(transMode)) {
      errors.push('Transition mode must be "continuous" or "minutes".');
    }
    const transDurRaw = transRaw.durationMinutes !== undefined && transRaw.durationMinutes !== null && String(transRaw.durationMinutes).trim() !== ''
      ? parseStrictNumber(transRaw.durationMinutes)
      : DEFAULT_TRANSITION.durationMinutes;
    if (
      transDurRaw === null ||
      !Number.isInteger(transDurRaw) ||
      transDurRaw < MIN_PHASE_MINUTES ||
      transDurRaw > MAX_PHASE_MINUTES
    ) {
      errors.push(`Transition duration must be a whole number between ${MIN_PHASE_MINUTES} and ${MAX_PHASE_MINUTES} minutes.`);
    }

    const phasesRaw = scheduleRaw.phases;
    if (!phasesRaw || typeof phasesRaw !== 'object') {
      return { valid: false, errors: ['Missing phase definitions.'], config: null };
    }

    const phases = {};
    let totalMinutes = 0;

    for (const id of PHASE_IDS) {
      const meta = PHASE_META[id];
      const pRaw = phasesRaw[id];
      if (!pRaw || typeof pRaw !== 'object') {
        errors.push(`Missing "${meta.label}" phase settings.`);
        continue;
      }

      const durRaw = parseStrictNumber(pRaw.durationMinutes);
      if (
        durRaw === null ||
        !Number.isInteger(durRaw) ||
        durRaw < MIN_PHASE_MINUTES ||
        durRaw > MAX_PHASE_MINUTES
      ) {
        errors.push(`${meta.label} duration must be a whole number between ${MIN_PHASE_MINUTES} and ${MAX_PHASE_MINUTES} minutes.`);
      } else {
        totalMinutes += durRaw;
      }

      const bgColor = normalizeHex(pRaw.backgroundColor);
      if (!bgColor) {
        errors.push(`${meta.label} background color must be a valid 6-digit HEX color (e.g. ${meta.defaultBackground}).`);
      }

      const bgBrightnessRaw = pRaw.backgroundBrightness !== undefined && pRaw.backgroundBrightness !== null && String(pRaw.backgroundBrightness).trim() !== ''
        ? parseStrictNumber(pRaw.backgroundBrightness)
        : DEFAULT_BG_BRIGHTNESS;
      if (bgBrightnessRaw === null || bgBrightnessRaw < MIN_BG_BRIGHTNESS || bgBrightnessRaw > MAX_BG_BRIGHTNESS) {
        errors.push(`${meta.label} background brightness must be between 0% and 100%.`);
      }

      const clockNormalized = validateClockSettings(
        pRaw.clock,
        Object.assign({}, meta.defaultClock, DEFAULT_CLOCK_APPEARANCE),
        meta.label,
        errors,
        true
      );
      if (!clockNormalized) {
        continue;
      }

      const orderRaw = pRaw.order !== undefined ? parseStrictNumber(pRaw.order) : meta.order;
      const order = orderRaw !== null && Number.isInteger(orderRaw) && orderRaw >= 1
        ? orderRaw
        : meta.order;

      const iconNormalized = validateIconSettings(
        pRaw.icon,
        meta.defaultIconColor || '#FFFFFF',
        meta.label,
        errors
      );

      phases[id] = {
        id,
        label: sanitizeLabel(pRaw.label, meta.label),
        order,
        durationMinutes: durRaw !== null ? Math.round(durRaw) : meta.defaultDuration,
        backgroundColor: bgColor || meta.defaultBackground,
        backgroundBrightness: bgBrightnessRaw !== null ? Math.round(bgBrightnessRaw * 100) / 100 : DEFAULT_BG_BRIGHTNESS,
        icon: iconNormalized,
        clock: clockNormalized
      };
    }

    if (totalMinutes > MAX_CYCLE_MINUTES) {
      errors.push(`Total cycle duration (${totalMinutes} min) cannot exceed 24 hours (${MAX_CYCLE_MINUTES} min).`);
    }

    if (errors.length > 0) {
      return { valid: false, errors, config: null };
    }

    return {
      valid: true,
      errors: [],
      config: {
        version: versionRaw,
        revision,
        updatedAt,
        timezone,
        schedule: {
          id: scheduleId,
          startTime,
          standby: {
            mode: STANDBY_MODES.includes(standbyMode) ? standbyMode : DEFAULT_STANDBY.mode,
            backgroundColor: standbyBg || DEFAULT_STANDBY.backgroundColor,
            backgroundBrightness: standbyBrightnessRaw !== null ? Math.round(standbyBrightnessRaw * 100) / 100 : DEFAULT_STANDBY.backgroundBrightness,
            icon: standbyIcon,
            clock: standbyClock
          },
          transition: {
            enabled: transEnabledRaw !== null ? transEnabledRaw : DEFAULT_TRANSITION.enabled,
            mode: TRANSITION_MODES.includes(transMode) ? transMode : DEFAULT_TRANSITION.mode,
            durationMinutes: transDurRaw !== null ? Math.round(transDurRaw) : DEFAULT_TRANSITION.durationMinutes
          },
          phases
        }
      }
    };
  }

  function getOrderedPhases(config) {
    const phasesObj = (config && config.schedule && config.schedule.phases) || {};
    return Object.keys(phasesObj)
      .map((key) => phasesObj[key])
      .filter((p) => p && typeof p === 'object')
      .sort((a, b) => (a.order || 999) - (b.order || 999));
  }

  // Canonical signature of visual/behavioral settings (ignores revision/updatedAt)
  // so polls do not trigger unnecessary transitions or DOM churn.
  function computeSignature(config) {
    const ordered = getOrderedPhases(config).map((p) => {
      const bgB = Number(p.backgroundBrightness);
      const pMeta = PHASE_META[p.id];
      const pIcon = p.icon || { type: 'none', color: (pMeta && pMeta.defaultIconColor) || '#FFFFFF', glow: 'none' };
      return {
        id: p.id,
        order: p.order,
        durationMinutes: p.durationMinutes,
        backgroundColor: p.backgroundColor,
        backgroundBrightness: Math.round((Number.isFinite(bgB) ? bgB : DEFAULT_BG_BRIGHTNESS) * 100) / 100,
        icon: {
          type: ICON_TYPE_IDS.includes(pIcon.type) ? pIcon.type : 'none',
          color: normalizeHex(pIcon.color) || (pMeta && pMeta.defaultIconColor) || '#FFFFFF',
          glow: CLOCK_GLOW_IDS.includes(pIcon.glow) ? pIcon.glow : 'none',
          scale: Math.round((Number.isFinite(Number(pIcon.scale)) ? Number(pIcon.scale) : DEFAULT_ICON.scale) * 100) / 100,
          opacity: Math.round((Number.isFinite(Number(pIcon.opacity)) ? Number(pIcon.opacity) : DEFAULT_ICON.opacity) * 100) / 100,
          style: ICON_STYLE_IDS.includes(pIcon.style) ? pIcon.style : DEFAULT_ICON.style
        },
        clock: {
          enabled: Boolean(p.clock.enabled),
          color: p.clock.color,
          opacity: Math.round(Number(p.clock.opacity) * 100) / 100,
          showSeconds: Boolean(p.clock.showSeconds),
          font: p.clock.font || DEFAULT_CLOCK_APPEARANCE.font,
          scale: Math.round((Number(p.clock.scale) || DEFAULT_CLOCK_APPEARANCE.scale) * 100) / 100,
          style: p.clock.style || DEFAULT_CLOCK_APPEARANCE.style,
          glow: p.clock.glow || DEFAULT_CLOCK_APPEARANCE.glow
        }
      };
    });
    const standby = (config.schedule && config.schedule.standby) || DEFAULT_STANDBY;
    const sbIcon = standby.icon || DEFAULT_STANDBY.icon;
    const sbClock = standby.clock || DEFAULT_STANDBY.clock;
    const sbOpacity = Number(sbClock.opacity);
    const sbScale = Number(sbClock.scale);
    const sbBgB = Number(standby.backgroundBrightness);
    const trans = (config.schedule && config.schedule.transition) || DEFAULT_TRANSITION;
    const transDur = Number(trans.durationMinutes);
    return JSON.stringify({
      version: config.version,
      timezone: config.timezone,
      scheduleId: config.schedule.id,
      startTime: config.schedule.startTime,
      transition: {
        enabled: trans.enabled !== undefined ? Boolean(trans.enabled) : DEFAULT_TRANSITION.enabled,
        mode: TRANSITION_MODES.includes(trans.mode) ? trans.mode : DEFAULT_TRANSITION.mode,
        durationMinutes: Number.isFinite(transDur) ? Math.round(transDur) : DEFAULT_TRANSITION.durationMinutes
      },
      standby: {
        mode: standby.mode || DEFAULT_STANDBY.mode,
        backgroundColor: standby.backgroundColor || DEFAULT_STANDBY.backgroundColor,
        backgroundBrightness: Math.round((Number.isFinite(sbBgB) ? sbBgB : DEFAULT_STANDBY.backgroundBrightness) * 100) / 100,
        icon: {
          type: ICON_TYPE_IDS.includes(sbIcon.type) ? sbIcon.type : 'none',
          color: normalizeHex(sbIcon.color) || DEFAULT_STANDBY.defaultIconColor,
          glow: CLOCK_GLOW_IDS.includes(sbIcon.glow) ? sbIcon.glow : 'none',
          scale: Math.round((Number.isFinite(Number(sbIcon.scale)) ? Number(sbIcon.scale) : DEFAULT_ICON.scale) * 100) / 100,
          opacity: Math.round((Number.isFinite(Number(sbIcon.opacity)) ? Number(sbIcon.opacity) : DEFAULT_ICON.opacity) * 100) / 100,
          style: ICON_STYLE_IDS.includes(sbIcon.style) ? sbIcon.style : DEFAULT_ICON.style
        },
        clock: {
          enabled: Boolean(sbClock.enabled),
          color: sbClock.color || DEFAULT_STANDBY.clock.color,
          opacity: Math.round((Number.isFinite(sbOpacity) ? sbOpacity : DEFAULT_STANDBY.clock.opacity) * 100) / 100,
          showSeconds: Boolean(sbClock.showSeconds),
          font: sbClock.font || DEFAULT_STANDBY.clock.font,
          scale: Math.round((Number.isFinite(sbScale) ? sbScale : DEFAULT_STANDBY.clock.scale) * 100) / 100,
          style: sbClock.style || DEFAULT_STANDBY.clock.style,
          glow: sbClock.glow || DEFAULT_STANDBY.clock.glow
        }
      },
      phases: ordered
    });
  }

  function isRemoteNewer(currentConfig, remoteConfig) {
    if (!currentConfig) return true;
    const curRev = Number(currentConfig.revision) || 0;
    const remRev = Number(remoteConfig.revision) || 0;

    if (remRev < curRev) return false;
    if (remRev > curRev) return true;

    // Equal revision: accept if content changed and timestamp is not strictly older.
    // This supports manual spreadsheet edits even when revision is left unchanged.
    const curSig = computeSignature(currentConfig);
    const remSig = computeSignature(remoteConfig);
    if (curSig === remSig) return false;

    const curMs = currentConfig.updatedAt ? Date.parse(currentConfig.updatedAt) : 0;
    const remMs = remoteConfig.updatedAt ? Date.parse(remoteConfig.updatedAt) : 0;
    return remMs >= curMs;
  }

  function configToRows(config) {
    const ts = config.updatedAt || new Date().toISOString();
    const standby = (config.schedule && config.schedule.standby) || DEFAULT_STANDBY;
    const sbIcon = standby.icon || DEFAULT_STANDBY.icon;
    const sbClock = standby.clock || DEFAULT_STANDBY.clock;
    const trans = (config.schedule && config.schedule.transition) || DEFAULT_TRANSITION;
    const rows = [
      ['key', 'value', 'type', 'description', 'updated_at'],
      ['version', String(config.version), 'number', 'Schema version', ts],
      ['revision', String(config.revision || 0), 'number', 'Monotonic save counter for conflict protection', ts],
      ['updatedAt', ts, 'string', 'Last configuration update (ISO 8601 UTC)', ts],
      ['timezone', config.timezone, 'string', 'IANA timezone for schedule evaluation', ts],
      ['schedule.id', config.schedule.id || 'default', 'string', 'Active schedule identifier', ts],
      ['schedule.startTime', config.schedule.startTime, 'string', 'Daily cycle start time (24h HH:MM)', ts],
      ['schedule.transition.enabled', String(Boolean(trans.enabled !== undefined ? trans.enabled : DEFAULT_TRANSITION.enabled)), 'boolean', 'Smoothly blend Red -> Yellow -> Green colors (Green -> Black flips instantly)', ts],
      ['schedule.transition.mode', TRANSITION_MODES.includes(trans.mode) ? trans.mode : DEFAULT_TRANSITION.mode, 'string', 'Color blend mode (continuous or minutes)', ts],
      ['schedule.transition.durationMinutes', String(Number.isFinite(Number(trans.durationMinutes)) ? Math.round(Number(trans.durationMinutes)) : DEFAULT_TRANSITION.durationMinutes), 'number', 'Blend duration at end of Red and Yellow when mode=minutes', ts],
      ['schedule.standby.mode', standby.mode || DEFAULT_STANDBY.mode, 'string', 'Outside-cycle mode (last-phase or color)', ts],
      ['schedule.standby.backgroundColor', standby.backgroundColor || DEFAULT_STANDBY.backgroundColor, 'string', 'Outside-cycle solid HEX color (when mode=color)', ts],
      ['schedule.standby.backgroundBrightness', String(Math.round((Number.isFinite(Number(standby.backgroundBrightness)) ? Number(standby.backgroundBrightness) : DEFAULT_BG_BRIGHTNESS) * 100) / 100), 'number', 'Outside-cycle background brightness (0 to 1.0)', ts],
      ['schedule.standby.icon.type', ICON_TYPE_IDS.includes(sbIcon.type) ? sbIcon.type : 'none', 'string', 'Outside-cycle signal icon (none, hand, or walk)', ts],
      ['schedule.standby.icon.color', normalizeHex(sbIcon.color) || DEFAULT_STANDBY.defaultIconColor, 'string', 'Outside-cycle signal icon HEX color', ts],
      ['schedule.standby.icon.glow', CLOCK_GLOW_IDS.includes(sbIcon.glow) ? sbIcon.glow : 'none', 'string', 'Outside-cycle signal icon glow', ts],
      ['schedule.standby.icon.scale', String(Math.round((Number.isFinite(Number(sbIcon.scale)) ? Number(sbIcon.scale) : DEFAULT_ICON.scale) * 100) / 100), 'number', 'Outside-cycle signal icon size multiplier (0.5 to 3.0)', ts],
      ['schedule.standby.icon.opacity', String(Math.round((Number.isFinite(Number(sbIcon.opacity)) ? Number(sbIcon.opacity) : DEFAULT_ICON.opacity) * 100) / 100), 'number', 'Outside-cycle signal icon opacity (0.1 to 1.0)', ts],
      ['schedule.standby.icon.style', ICON_STYLE_IDS.includes(sbIcon.style) ? sbIcon.style : DEFAULT_ICON.style, 'string', 'Outside-cycle signal icon style (solid or outline)', ts],
      ['schedule.standby.clock.enabled', String(Boolean(sbClock.enabled)), 'boolean', 'Show clock outside wake cycle', ts],
      ['schedule.standby.clock.color', sbClock.color || DEFAULT_STANDBY.clock.color, 'string', 'Outside-cycle clock HEX color', ts],
      ['schedule.standby.clock.opacity', String(Math.round((Number(sbClock.opacity) || DEFAULT_STANDBY.clock.opacity) * 100) / 100), 'number', 'Outside-cycle clock opacity (0.1 to 1.0)', ts],
      ['schedule.standby.clock.showSeconds', String(Boolean(sbClock.showSeconds)), 'boolean', 'Show seconds outside wake cycle', ts],
      ['schedule.standby.clock.font', sbClock.font || DEFAULT_STANDBY.clock.font, 'string', 'Outside-cycle clock font', ts],
      ['schedule.standby.clock.scale', String(Math.round((Number(sbClock.scale) || DEFAULT_STANDBY.clock.scale) * 100) / 100), 'number', 'Outside-cycle clock size multiplier', ts],
      ['schedule.standby.clock.style', sbClock.style || DEFAULT_STANDBY.clock.style, 'string', 'Outside-cycle clock style', ts],
      ['schedule.standby.clock.glow', sbClock.glow || DEFAULT_STANDBY.clock.glow, 'string', 'Outside-cycle clock glow', ts]
    ];

    for (const phase of getOrderedPhases(config)) {
      const prefix = `phase.${phase.id}`;
      const meta = PHASE_META[phase.id];
      const label = phase.label || (meta && meta.label) || phase.id;
      const pIcon = phase.icon || { type: 'none', color: (meta && meta.defaultIconColor) || '#FFFFFF', glow: 'none' };
      rows.push(
        [`${prefix}.label`, label, 'string', `Display name for ${label} phase`, ts],
        [`${prefix}.order`, String(phase.order), 'number', `Sequence order for ${label} phase`, ts],
        [`${prefix}.durationMinutes`, String(phase.durationMinutes), 'number', `Duration of ${label} phase in minutes`, ts],
        [`${prefix}.backgroundColor`, phase.backgroundColor, 'string', `Background HEX color for ${label} phase`, ts],
        [`${prefix}.backgroundBrightness`, String(Math.round((Number.isFinite(Number(phase.backgroundBrightness)) ? Number(phase.backgroundBrightness) : DEFAULT_BG_BRIGHTNESS) * 100) / 100), 'number', `Background brightness (0 to 1.0) for ${label} phase`, ts],
        [`${prefix}.icon.type`, ICON_TYPE_IDS.includes(pIcon.type) ? pIcon.type : 'none', 'string', `Signal icon (none, hand, or walk) for ${label} phase`, ts],
        [`${prefix}.icon.color`, normalizeHex(pIcon.color) || (meta && meta.defaultIconColor) || '#FFFFFF', 'string', `Signal icon HEX color for ${label} phase`, ts],
        [`${prefix}.icon.glow`, CLOCK_GLOW_IDS.includes(pIcon.glow) ? pIcon.glow : 'none', 'string', `Signal icon glow for ${label} phase`, ts],
        [`${prefix}.icon.scale`, String(Math.round((Number.isFinite(Number(pIcon.scale)) ? Number(pIcon.scale) : DEFAULT_ICON.scale) * 100) / 100), 'number', `Signal icon size multiplier (0.5 to 3.0) for ${label} phase`, ts],
        [`${prefix}.icon.opacity`, String(Math.round((Number.isFinite(Number(pIcon.opacity)) ? Number(pIcon.opacity) : DEFAULT_ICON.opacity) * 100) / 100), 'number', `Signal icon opacity (0.1 to 1.0) for ${label} phase`, ts],
        [`${prefix}.icon.style`, ICON_STYLE_IDS.includes(pIcon.style) ? pIcon.style : DEFAULT_ICON.style, 'string', `Signal icon style (solid or outline) for ${label} phase`, ts],
        [`${prefix}.clock.enabled`, String(Boolean(phase.clock.enabled)), 'boolean', `Show clock during ${label} phase`, ts],
        [`${prefix}.clock.color`, phase.clock.color, 'string', `Clock text HEX color during ${label} phase`, ts],
        [`${prefix}.clock.opacity`, String(Math.round(phase.clock.opacity * 100) / 100), 'number', `Clock opacity (0.1 to 1.0) during ${label} phase`, ts],
        [`${prefix}.clock.showSeconds`, String(Boolean(phase.clock.showSeconds)), 'boolean', `Show seconds during ${label} phase`, ts],
        [`${prefix}.clock.font`, phase.clock.font || DEFAULT_CLOCK_APPEARANCE.font, 'string', `Clock font (${CLOCK_FONT_IDS.join(', ')}) during ${label} phase`, ts],
        [`${prefix}.clock.scale`, String(Math.round((Number(phase.clock.scale) || DEFAULT_CLOCK_APPEARANCE.scale) * 100) / 100), 'number', `Clock size multiplier (0.5 to 3.0) during ${label} phase`, ts],
        [`${prefix}.clock.style`, phase.clock.style || DEFAULT_CLOCK_APPEARANCE.style, 'string', `Clock style (${CLOCK_STYLE_IDS.join(', ')}) during ${label} phase`, ts],
        [`${prefix}.clock.glow`, phase.clock.glow || DEFAULT_CLOCK_APPEARANCE.glow, 'string', `Clock glow (${CLOCK_GLOW_IDS.join(', ')}) during ${label} phase`, ts]
      );
    }

    return rows;
  }

  function rowsToConfig(rows) {
    if (!Array.isArray(rows) || rows.length === 0) {
      return { valid: false, errors: ['Spreadsheet contains no configuration rows.'], config: null };
    }

    const map = {};
    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i];
      let key;
      let val;
      if (Array.isArray(row)) {
        key = row[0] !== undefined && row[0] !== null ? String(row[0]).trim() : '';
        val = row[1];
      } else if (row && typeof row === 'object') {
        key = row.key !== undefined && row.key !== null ? String(row.key).trim() : '';
        val = row.value;
      }
      if (!key || key.toLowerCase() === 'key') continue;
      map[key] = val;
    }

    if (Object.keys(map).length === 0) {
      return { valid: false, errors: ['Spreadsheet has no valid key/value rows.'], config: null };
    }

    const phases = {};
    for (const id of PHASE_IDS) {
      const p = `phase.${id}`;
      // Only assemble phase if at least one key exists for it.
      if (
        map[`${p}.durationMinutes`] !== undefined ||
        map[`${p}.backgroundColor`] !== undefined ||
        map[`${p}.clock.enabled`] !== undefined
      ) {
        phases[id] = {
          id,
          label: map[`${p}.label`],
          order: map[`${p}.order`],
          durationMinutes: map[`${p}.durationMinutes`],
          backgroundColor: map[`${p}.backgroundColor`],
          backgroundBrightness: map[`${p}.backgroundBrightness`],
          icon: ['type', 'color', 'glow', 'scale', 'opacity', 'style'].some((k) => map[`${p}.icon.${k}`] !== undefined)
            ? {
                type: map[`${p}.icon.type`],
                color: map[`${p}.icon.color`],
                glow: map[`${p}.icon.glow`],
                scale: map[`${p}.icon.scale`],
                opacity: map[`${p}.icon.opacity`],
                style: map[`${p}.icon.style`]
              }
            : undefined,
          clock: {
            enabled: map[`${p}.clock.enabled`],
            color: map[`${p}.clock.color`],
            opacity: map[`${p}.clock.opacity`],
            showSeconds: map[`${p}.clock.showSeconds`],
            font: map[`${p}.clock.font`],
            scale: map[`${p}.clock.scale`],
            style: map[`${p}.clock.style`],
            glow: map[`${p}.clock.glow`]
          }
        };
      }
    }

    return validateConfig({
      version: map.version,
      revision: map.revision,
      updatedAt: map.updatedAt,
      timezone: map.timezone,
      schedule: {
        id: map['schedule.id'] || 'default',
        startTime: map['schedule.startTime'],
        transition: [
          'enabled',
          'mode',
          'durationMinutes'
        ].some((k) => map[`schedule.transition.${k}`] !== undefined)
          ? {
              enabled: map['schedule.transition.enabled'],
              mode: map['schedule.transition.mode'],
              durationMinutes: map['schedule.transition.durationMinutes']
            }
          : undefined,
        standby: {
          mode: map['schedule.standby.mode'],
          backgroundColor: map['schedule.standby.backgroundColor'],
          backgroundBrightness: map['schedule.standby.backgroundBrightness'],
          icon: ['type', 'color', 'glow', 'scale', 'opacity', 'style'].some((k) => map[`schedule.standby.icon.${k}`] !== undefined)
            ? {
                type: map['schedule.standby.icon.type'],
                color: map['schedule.standby.icon.color'],
                glow: map['schedule.standby.icon.glow'],
                scale: map['schedule.standby.icon.scale'],
                opacity: map['schedule.standby.icon.opacity'],
                style: map['schedule.standby.icon.style']
              }
            : undefined,
          clock: [
            'enabled',
            'color',
            'opacity',
            'showSeconds',
            'font',
            'scale',
            'style',
            'glow'
          ].some((k) => map[`schedule.standby.clock.${k}`] !== undefined)
            ? {
                enabled: map['schedule.standby.clock.enabled'],
                color: map['schedule.standby.clock.color'],
                opacity: map['schedule.standby.clock.opacity'],
                showSeconds: map['schedule.standby.clock.showSeconds'],
                font: map['schedule.standby.clock.font'],
                scale: map['schedule.standby.clock.scale'],
                style: map['schedule.standby.clock.style'],
                glow: map['schedule.standby.clock.glow']
              }
            : undefined
        },
        phases
      }
    });
  }

  function escapeCsvCell(value) {
    const str = String(value === null || value === undefined ? '' : value);
    // Neutralize potential spreadsheet formula characters when exporting CSV.
    const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
    if (/[",\n\r]/.test(safe)) {
      return `"${safe.replace(/"/g, '""')}"`;
    }
    return safe;
  }

  function configToCsv(config) {
    return configToRows(config)
      .map((row) => row.map(escapeCsvCell).join(','))
      .join('\r\n');
  }

  function parseCsv(text) {
    if (typeof text !== 'string') return [];
    const rows = [];
    let row = [];
    let cell = '';
    let inQuotes = false;

    for (let i = 0; i < text.length; i += 1) {
      const ch = text[i];
      const next = text[i + 1];

      if (inQuotes) {
        if (ch === '"' && next === '"') {
          cell += '"';
          i += 1;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          cell += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(cell);
        cell = '';
      } else if (ch === '\r' && next === '\n') {
        row.push(cell);
        rows.push(row);
        row = [];
        cell = '';
        i += 1;
      } else if (ch === '\n' || ch === '\r') {
        row.push(cell);
        rows.push(row);
        row = [];
        cell = '';
      } else {
        cell += ch;
      }
    }

    if (cell.length > 0 || row.length > 0) {
      row.push(cell);
      rows.push(row);
    }

    return rows.filter((r) => r.some((c) => String(c).trim() !== ''));
  }

  function hexToRgb(hex) {
    const norm = normalizeHex(hex);
    if (!norm) return null;
    return {
      r: parseInt(norm.slice(1, 3), 16),
      g: parseInt(norm.slice(3, 5), 16),
      b: parseInt(norm.slice(5, 7), 16)
    };
  }

  function blendOverHex(fgHex, alpha, bgHex) {
    const fg = hexToRgb(fgHex);
    const bg = hexToRgb(bgHex);
    if (!fg || !bg) return normalizeHex(fgHex) || '#FFFFFF';
    const a = Math.max(0, Math.min(1, Number(alpha)));
    const r = Math.round(fg.r * a + bg.r * (1 - a));
    const g = Math.round(fg.g * a + bg.g * (1 - a));
    const b = Math.round(fg.b * a + bg.b * (1 - a));
    return '#' + [r, g, b].map((c) => c.toString(16).padStart(2, '0')).join('').toUpperCase();
  }

  function relativeLuminance(hex) {
    const rgb = hexToRgb(hex);
    if (!rgb) return 0;
    const convert = (c) => {
      const s = c / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * convert(rgb.r) + 0.7152 * convert(rgb.g) + 0.0722 * convert(rgb.b);
  }

  function contrastRatio(hexA, hexB) {
    const l1 = relativeLuminance(hexA);
    const l2 = relativeLuminance(hexB);
    const lighter = Math.max(l1, l2);
    const darker = Math.min(l1, l2);
    return (lighter + 0.05) / (darker + 0.05);
  }

  function applyBrightness(hex, brightness) {
    const norm = normalizeHex(hex) || '#000000';
    const bRaw = Number(brightness);
    const b = Number.isFinite(bRaw) ? Math.max(MIN_BG_BRIGHTNESS, Math.min(MAX_BG_BRIGHTNESS, bRaw)) : 1;
    if (b >= 0.999) return norm;
    const rgb = hexToRgb(norm);
    if (!rgb) return norm;
    const r = Math.round(rgb.r * b);
    const g = Math.round(rgb.g * b);
    const bl = Math.round(rgb.b * b);
    return '#' + [r, g, bl].map((c) => c.toString(16).padStart(2, '0')).join('').toUpperCase();
  }

  function transitionEase(t) {
    const clamped = Math.max(0, Math.min(1, Number(t) || 0));
    return Math.pow(clamped, TRANSITION_EASE_POWER);
  }

  function mixHex(hexA, hexB, t) {
    const aHex = normalizeHex(hexA) || '#000000';
    const bHex = normalizeHex(hexB) || '#000000';
    const clamped = Math.max(0, Math.min(1, Number(t) || 0));
    if (clamped <= 0) return aHex;
    if (clamped >= 1) return bHex;
    const rgbA = hexToRgb(aHex);
    const rgbB = hexToRgb(bHex);
    if (!rgbA || !rgbB) return aHex;
    const r = Math.round(rgbA.r + (rgbB.r - rgbA.r) * clamped);
    const g = Math.round(rgbA.g + (rgbB.g - rgbA.g) * clamped);
    const b = Math.round(rgbA.b + (rgbB.b - rgbA.b) * clamped);
    return '#' + [r, g, b].map((c) => c.toString(16).padStart(2, '0')).join('').toUpperCase();
  }

  // Checks whether an enabled signal icon + enabled digital clock fit together without
  // overlapping or clipping off typical portrait (390x844) and landscape (844x390) phones.
  function measureIconClockOnViewport(iconScale, clockScale, clockCfg, width, height) {
    const isLandscape = width > height;
    const iconBase = Math.max(68, Math.min(240, Math.min(width * 0.28, height * 0.24)));
    const iconH = Math.min(iconBase * iconScale, height * 0.58, width * 0.80);
    const iconW = iconH * (100 / 118);

    const hasSeconds = Boolean(clockCfg && clockCfg.showSeconds);
    const isPill = Boolean(clockCfg && clockCfg.style === 'pill');
    const clockBase = hasSeconds
      ? Math.max(36.8, Math.min(isLandscape ? 416 : 352, Math.min(width * (isLandscape ? 0.16 : 0.15), height * (isLandscape ? 0.37 : 0.27))))
      : Math.max(44.8, Math.min(isLandscape ? 544 : 448, Math.min(width * (isLandscape ? 0.21 : 0.19), height * (isLandscape ? 0.42 : 0.31))));
    const clockWidthEm = (hasSeconds ? 4.55 : 3.25) + (isPill ? 0.56 : 0);
    const rawClockW = clockBase * clockScale * clockWidthEm;
    const widthFitRatio = Math.min(1, (width * 0.94) / Math.max(1, rawClockW));
    const clockH = clockBase * clockScale * widthFitRatio;

    const gap = Math.max(12, Math.min(32, Math.min(width, height) * 0.03));
    const totalH = iconH + gap + clockH;
    const maxH = height * 0.88;
    const maxW = width * 0.92;
    return {
      fits: iconW <= maxW && totalH <= maxH,
      iconH,
      clockH,
      totalH,
      maxH
    };
  }

  function checkIconClockFit(iconCfg, clockCfg) {
    const iconType = iconCfg && ICON_TYPE_IDS.includes(iconCfg.type) ? iconCfg.type : 'none';
    const clockEnabled = Boolean(clockCfg && clockCfg.enabled);
    if (iconType === 'none' || !clockEnabled) {
      return {
        fits: true,
        reason: null,
        recommendedIconScale: Number(iconCfg && iconCfg.scale) || 1,
        recommendedClockScale: Number(clockCfg && clockCfg.scale) || 1
      };
    }

    const iconScaleRaw = Number(iconCfg && iconCfg.scale);
    const clockScaleRaw = Number(clockCfg && clockCfg.scale);
    const iconScale = Number.isFinite(iconScaleRaw) ? Math.max(MIN_ICON_SCALE, Math.min(MAX_ICON_SCALE, iconScaleRaw)) : 1;
    const clockScale = Number.isFinite(clockScaleRaw) ? Math.max(MIN_CLOCK_SCALE, Math.min(MAX_CLOCK_SCALE, clockScaleRaw)) : 1;

    const portrait = measureIconClockOnViewport(iconScale, clockScale, clockCfg, 390, 844);
    const landscape = measureIconClockOnViewport(iconScale, clockScale, clockCfg, 844, 390);
    if (portrait.fits && landscape.fits) {
      return {
        fits: true,
        reason: null,
        recommendedIconScale: iconScale,
        recommendedClockScale: clockScale
      };
    }

    let recIcon = MIN_ICON_SCALE;
    let recClock = MIN_CLOCK_SCALE;
    for (let pct = 99; pct >= 10; pct -= 1) {
      const k = pct / 100;
      const candI = Math.max(MIN_ICON_SCALE, Math.min(MAX_ICON_SCALE, Math.floor(iconScale * k * 100) / 100));
      const candC = Math.max(MIN_CLOCK_SCALE, Math.min(MAX_CLOCK_SCALE, Math.floor(clockScale * k * 100) / 100));
      const pOk = measureIconClockOnViewport(candI, candC, clockCfg, 390, 844).fits;
      const lOk = measureIconClockOnViewport(candI, candC, clockCfg, 844, 390).fits;
      if (pOk && lOk) {
        recIcon = candI;
        recClock = candC;
        break;
      }
    }

    const reason = !portrait.fits && !landscape.fits
      ? 'both'
      : (!portrait.fits ? 'portrait' : 'landscape');

    return {
      fits: false,
      reason,
      recommendedIconScale: recIcon,
      recommendedClockScale: recClock
    };
  }

  return {
    SCHEMA_VERSION,
    MAX_CYCLE_MINUTES,
    MIN_PHASE_MINUTES,
    MAX_PHASE_MINUTES,
    MIN_CLOCK_OPACITY,
    MAX_CLOCK_OPACITY,
    MIN_CLOCK_SCALE,
    MAX_CLOCK_SCALE,
    MIN_BG_BRIGHTNESS,
    MAX_BG_BRIGHTNESS,
    DEFAULT_BG_BRIGHTNESS,
    MIN_ICON_SCALE,
    MAX_ICON_SCALE,
    MIN_ICON_OPACITY,
    MAX_ICON_OPACITY,
    CLOCK_FONTS,
    CLOCK_FONT_IDS,
    CLOCK_STYLES,
    CLOCK_STYLE_IDS,
    CLOCK_GLOWS,
    CLOCK_GLOW_IDS,
    DEFAULT_CLOCK_APPEARANCE,
    ICON_TYPES,
    ICON_TYPE_IDS,
    ICON_STYLES,
    ICON_STYLE_IDS,
    DEFAULT_ICON_PRESETS,
    DEFAULT_ICON,
    TRANSITION_MODES,
    DEFAULT_TRANSITION,
    TRANSITION_EASE_POWER,
    STANDBY_MODES,
    DEFAULT_STANDBY,
    PHASE_IDS,
    PHASE_META,
    COMMON_TIMEZONES,
    detectTimeZone,
    isValidTimeZone,
    clone,
    createDefaultConfig,
    normalizeHex,
    normalizeTimeHHMM,
    parseBoolean,
    validateConfig,
    getOrderedPhases,
    computeSignature,
    isRemoteNewer,
    configToRows,
    rowsToConfig,
    configToCsv,
    parseCsv,
    applyBrightness,
    transitionEase,
    mixHex,
    checkIconClockFit,
    blendOverHex,
    contrastRatio
  };
});
