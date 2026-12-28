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

  function createClockElements() {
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

    return { wrapper, main, seconds, period, lastAppearanceKey: '', lastFitKey: '' };
  }

  function fitClockToContainer(elements) {
    if (!elements || !elements.wrapper) return;
    const { wrapper } = elements;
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
    const maxW = cw * (isDisplay || isDemo ? 0.94 : 0.90);
    const maxH = ch * (isDemo ? 0.72 : (isDisplay ? 0.90 : 0.84));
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
    fitClockToContainer
  };
})(window);
