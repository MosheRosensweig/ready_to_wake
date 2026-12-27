/*
 * Lightweight reusable digital clock DOM renderer shared across Display Mode,
 * Admin live phase previews, and the Transition Demo overlay.
 */
(function (root) {
  'use strict';

  const Schedule = root.RTW.Schedule;

  function createClockElements() {
    const wrapper = document.createElement('div');
    wrapper.className = 'rtw-clock';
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

    return { wrapper, main, seconds, period };
  }

  function applyClockState(elements, clockCfg, epochMs, timeZone) {
    const { wrapper, main, seconds, period } = elements;
    if (!clockCfg || !clockCfg.enabled) {
      wrapper.classList.add('is-hidden');
      wrapper.setAttribute('aria-hidden', 'true');
      return false;
    }

    wrapper.classList.remove('is-hidden');
    wrapper.setAttribute('aria-hidden', 'false');
    wrapper.style.color = clockCfg.color;
    wrapper.style.opacity = String(clockCfg.opacity);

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

    return true;
  }

  root.RTW = root.RTW || {};
  root.RTW.ClockView = {
    createClockElements,
    applyClockState
  };
})(window);
