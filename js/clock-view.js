/*
 * Lightweight reusable digital clock DOM renderer shared across Display Mode,
 * Admin live phase previews, and the Transition Demo overlay.
 */
(function (root) {
  'use strict';

  const Schema = root.RTW.Schema;
  const Schedule = root.RTW.Schedule;

  const FONT_CLASSES = Schema.CLOCK_FONT_IDS.map((id) => `font-${id}`);
  const STYLE_CLASSES = Schema.CLOCK_STYLE_IDS.map((id) => `style-${id}`);
  const GLOW_CLASSES = Schema.CLOCK_GLOW_IDS.map((id) => `glow-${id}`);

  // Authentic NYC DOT pedestrian crosswalk silhouettes (solid fill="currentColor" so
  // color + drop-shadow glow follow the exact hand fingers / walking figure contours).
  // Outline variants use a single continuous contour path (hand) and a hollow outer-edge
  // mask (walk) so there are zero messy internal overlap seams.
  let iconMaskSeq = 0;

  const ICON_SVGS = {
    hand: `<svg viewBox="0 0 100 118" fill="currentColor" aria-hidden="true">
      <rect x="23" y="21" width="11" height="42" rx="5.5"/>
      <rect x="37" y="9" width="11" height="52" rx="5.5"/>
      <rect x="51" y="13" width="11" height="48" rx="5.5"/>
      <rect x="65" y="26" width="10.5" height="38" rx="5.25"/>
      <path d="M23 55 C23 48 30 46 37 46 L64 46 C71 46 75.5 50 75.5 57 L75.5 68 L83.5 54 C86 49.5 91.5 48.5 95 51.5 C98 54 98.5 59.5 95.5 64 L78 90 C72.5 99 64.5 107 52.5 107 L44 107 C31.5 107 23 97.5 23 84 Z"/>
      <rect x="32" y="100" width="34" height="10" rx="5"/>
    </svg>`,
    walk: `<svg viewBox="0 0 100 118" fill="currentColor" aria-hidden="true">
      <circle cx="57" cy="14" r="10.5"/>
      <path d="M47 28 C53 26 60 28 63 34 L69 52 C70.5 56.5 68.5 61.5 64 63.5 L51 67 L43 60 Z"/>
      <path d="M51 31 L31 44 L24 61" stroke="currentColor" stroke-width="10" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
      <path d="M60 35 L77 49 L85 56" stroke="currentColor" stroke-width="9.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
      <path d="M50 61 L39 87 L24 108" stroke="currentColor" stroke-width="12.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
      <path d="M58 59 L74 79 L79 108" stroke="currentColor" stroke-width="12.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
    </svg>`,
    hand_outline: `<svg viewBox="0 0 100 118" fill="none" stroke="currentColor" stroke-width="4.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M31 108 C24 102 19 93 19 82 L19 26 A5 5 0 0 1 29 26 L29 49 L35.5 49 L35.5 14 A5 5 0 0 1 45.5 14 L45.5 47 L52 47 L52 18 A5 5 0 0 1 62 18 L62 50 L68.5 50 L68.5 30 A4.8 4.8 0 0 1 78 30 L78 68 L85.5 56 A5.5 5.5 0 0 1 94.5 62 L79 88 C74 96 68 103 61 108 Z"/>
    </svg>`
  };

  function getWalkOutlineSvg() {
    iconMaskSeq += 1;
    const maskId = `rtw-walk-outline-${iconMaskSeq}`;
    return `<svg viewBox="0 0 100 118" aria-hidden="true">
      <defs>
        <mask id="${maskId}" maskUnits="userSpaceOnUse" x="0" y="0" width="100" height="118">
          <g fill="white" stroke="white" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="57" cy="14" r="10.5" stroke-width="8"/>
            <path d="M47 28 C53 26 60 28 63 34 L69 52 C70.5 56.5 68.5 61.5 64 63.5 L51 67 L43 60 Z" stroke-width="8"/>
            <path d="M51 31 L31 44 L24 61" fill="none" stroke-width="18"/>
            <path d="M60 35 L77 49 L85 56" fill="none" stroke-width="17.5"/>
            <path d="M50 61 L39 87 L24 108" fill="none" stroke-width="20.5"/>
            <path d="M58 59 L74 79 L79 108" fill="none" stroke-width="20.5"/>
          </g>
          <g fill="black" stroke="black" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="57" cy="14" r="10.5" stroke="none"/>
            <path d="M47 28 C53 26 60 28 63 34 L69 52 C70.5 56.5 68.5 61.5 64 63.5 L51 67 L43 60 Z" stroke="none"/>
            <path d="M51 31 L31 44 L24 61" fill="none" stroke-width="10"/>
            <path d="M60 35 L77 49 L85 56" fill="none" stroke-width="9.5"/>
            <path d="M50 61 L39 87 L24 108" fill="none" stroke-width="12.5"/>
            <path d="M58 59 L74 79 L79 108" fill="none" stroke-width="12.5"/>
          </g>
        </mask>
      </defs>
      <rect x="0" y="0" width="100" height="118" fill="currentColor" mask="url(#${maskId})"/>
    </svg>`;
  }

  function getIconSvg(type, style) {
    if (style === 'outline') {
      if (type === 'hand') return ICON_SVGS.hand_outline;
      if (type === 'walk') return getWalkOutlineSvg();
    }
    return ICON_SVGS[type] || '';
  }

  function createClockElements() {
    const stack = document.createElement('div');
    stack.className = 'rtw-stage-stack';

    const icon = document.createElement('div');
    icon.className = 'rtw-signal-icon is-hidden glow-none';
    icon.setAttribute('aria-hidden', 'true');

    const wrapper = document.createElement('div');
    wrapper.className = 'rtw-clock font-rounded style-solid glow-none';
    wrapper.setAttribute('aria-live', 'off');

    const time = document.createElement('span');
    time.className = 'rtw-clock-time';

    const main = document.createElement('span');
    main.className = 'rtw-clock-main';

    const seconds = document.createElement('span');
    seconds.className = 'rtw-clock-seconds';

    const period = document.createElement('span');
    period.className = 'rtw-clock-period';

    time.appendChild(main);
    time.appendChild(seconds);
    wrapper.appendChild(time);
    wrapper.appendChild(period);

    stack.appendChild(icon);
    stack.appendChild(wrapper);

    return { stack, icon, wrapper, main, seconds, period, lastAppearanceKey: '', lastIconKey: '', lastFitKey: '' };
  }

  function applyIconState(elements, iconCfg, clockEnabled) {
    if (!elements || !elements.icon) return false;
    const el = elements.icon;
    const type = iconCfg && Schema.ICON_TYPE_IDS.includes(iconCfg.type) ? iconCfg.type : 'none';
    if (type === 'none') {
      el.classList.add('is-hidden');
      el.classList.remove('is-solo');
      if (elements.lastIconKey !== 'none') {
        el.innerHTML = '';
        el.dataset.iconShape = '';
        elements.lastIconKey = 'none';
        elements.lastFitKey = '';
      }
      return false;
    }

    const color = Schema.normalizeHex(iconCfg.color) || '#FFFFFF';
    const glow = Schema.CLOCK_GLOW_IDS.includes(iconCfg.glow) ? iconCfg.glow : 'none';
    const style = Schema.ICON_STYLE_IDS.includes(iconCfg.style) ? iconCfg.style : 'solid';
    const scaleRaw = Number(iconCfg.scale);
    const scale = Number.isFinite(scaleRaw)
      ? Math.max(Schema.MIN_ICON_SCALE, Math.min(Schema.MAX_ICON_SCALE, scaleRaw))
      : 1;
    const opacityRaw = Number(iconCfg.opacity);
    const opacity = Number.isFinite(opacityRaw)
      ? Math.max(Schema.MIN_ICON_OPACITY, Math.min(Schema.MAX_ICON_OPACITY, opacityRaw))
      : 1;
    const solo = !clockEnabled;
    const shapeKey = `${type}|${style}`;
    const key = `${shapeKey}|${color}|${glow}|${scale}|${opacity}|${solo}`;
    el.classList.remove('is-hidden');
    el.classList.toggle('is-solo', solo);

    if (elements.lastIconKey !== key) {
      if (el.dataset.iconShape !== shapeKey) {
        el.innerHTML = getIconSvg(type, style);
        el.dataset.iconShape = shapeKey;
      }
      el.style.setProperty('--icon-color', color);
      el.style.setProperty('--icon-scale', String(scale));
      el.style.color = color;
      el.style.opacity = String(opacity);
      el.classList.remove(...GLOW_CLASSES);
      el.classList.add(`glow-${glow}`);
      elements.lastIconKey = key;
      // Re-fit clock beneath the icon whenever icon visibility/size/mode changes.
      elements.lastFitKey = '';
    }
    return true;
  }

  function fitClockToContainer(elements) {
    if (!elements || !elements.wrapper) return;
    const { wrapper, icon } = elements;
    if (wrapper.classList.contains('is-hidden')) return;
    const container = wrapper.closest('.display-stage, .demo-overlay, .preview-screen, .standby-preview-screen, .phase-inline-preview') || wrapper.parentElement;
    if (!container) return;
    const cw = container.clientWidth;
    const ch = container.clientHeight;
    const ww = wrapper.offsetWidth;
    const wh = wrapper.offsetHeight;
    if (!cw || !ch || !ww || !wh) return;

    const isDemo = container.classList.contains('demo-overlay');
    const isDisplay = container.classList.contains('display-stage');
    const iconVisible = icon && !icon.classList.contains('is-hidden');
    const iconReservedH = iconVisible ? (icon.offsetHeight + (isDisplay || isDemo ? 24 : 8)) : 0;
    const maxW = cw * (isDisplay || isDemo ? 0.94 : 0.90);
    const maxH = Math.max(24, ch * (isDemo ? 0.72 : (isDisplay ? 0.90 : 0.86)) - iconReservedH);
    const ratio = Math.min(1, maxW / ww, maxH / wh);
    wrapper.style.transform = ratio < 0.995 ? `scale(${ratio.toFixed(4)})` : '';
  }

  function isLightColor(hex) {
    const norm = Schema.normalizeHex(hex) || '#FFFFFF';
    const r = parseInt(norm.slice(1, 3), 16);
    const g = parseInt(norm.slice(3, 5), 16);
    const b = parseInt(norm.slice(5, 7), 16);
    return (0.299 * r + 0.587 * g + 0.114 * b) > 150;
  }

  function applyClockState(elements, clockCfg, epochMs, timeZone) {
    const { wrapper, main, seconds, period } = elements;
    if (!clockCfg || !clockCfg.enabled) {
      wrapper.classList.add('is-hidden');
      wrapper.setAttribute('aria-hidden', 'true');
      return false;
    }

    const font = Schema.CLOCK_FONT_IDS.includes(clockCfg.font) ? clockCfg.font : 'rounded';
    const style = Schema.CLOCK_STYLE_IDS.includes(clockCfg.style) ? clockCfg.style : 'solid';
    const glow = Schema.CLOCK_GLOW_IDS.includes(clockCfg.glow) ? clockCfg.glow : 'none';
    const scaleNum = Number(clockCfg.scale);
    const scale = Number.isFinite(scaleNum)
      ? Math.max(Schema.MIN_CLOCK_SCALE, Math.min(Schema.MAX_CLOCK_SCALE, scaleNum))
      : 1;
    const color = Schema.normalizeHex(clockCfg.color) || '#FFFFFF';

    wrapper.classList.remove('is-hidden');
    wrapper.setAttribute('aria-hidden', 'false');

    const appearanceKey = `${color}|${clockCfg.opacity}|${font}|${scale}|${style}|${glow}`;
    if (elements.lastAppearanceKey !== appearanceKey) {
      wrapper.style.setProperty('--clock-color', color);
      wrapper.style.setProperty('--clock-scale', String(scale));
      wrapper.style.setProperty(
        '--clock-pill-bg',
        isLightColor(color) ? 'rgba(15, 23, 42, 0.26)' : 'rgba(255, 255, 255, 0.34)'
      );
      wrapper.style.color = color;
      wrapper.style.opacity = String(clockCfg.opacity);

      wrapper.classList.remove(...FONT_CLASSES, ...STYLE_CLASSES, ...GLOW_CLASSES);
      wrapper.classList.add(`font-${font}`, `style-${style}`, `glow-${glow}`);
      elements.lastAppearanceKey = appearanceKey;
    }

    const parts = Schedule.formatClockParts(epochMs, timeZone, Boolean(clockCfg.showSeconds));
    const mainText = `${parts.hour}:${parts.minute}`;
    if (main.textContent !== mainText) {
      main.textContent = mainText;
    }

    if (clockCfg.showSeconds) {
      const secText = `:${parts.second}`;
      if (seconds.textContent !== secText) {
        seconds.textContent = secText;
      }
      seconds.classList.remove('is-off');
    } else {
      if (seconds.textContent !== '') {
        seconds.textContent = '';
      }
      seconds.classList.add('is-off');
    }

    if (period.textContent !== parts.dayPeriod) {
      period.textContent = parts.dayPeriod;
    }

    const fitKey = `${appearanceKey}|${mainText.length}|${Boolean(clockCfg.showSeconds)}`;
    if (elements.lastFitKey !== fitKey) {
      elements.lastFitKey = fitKey;
      fitClockToContainer(elements);
    }

    return true;
  }

  root.RTW = root.RTW || {};
  root.RTW.ClockView = {
    createClockElements,
    applyClockState,
    applyIconState,
    getIconSvg,
    fitClockToContainer
  };
})(window);
