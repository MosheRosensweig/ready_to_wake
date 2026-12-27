/*
 * Display Mode controller for the bedroom smartphone.
 * Designed for low CPU usage, zero visible chrome, offline resilience,
 * smooth non-restarting phase transitions, and automatic Screen Wake Lock.
 */
(function () {
  'use strict';

  const { Schema, Schedule, Sync, ClockView } = window.RTW;

  const stage = document.getElementById('display-stage');
  const metaThemeColor = document.getElementById('meta-theme-color');
  const clockEls = ClockView.createClockElements();
  stage.appendChild(clockEls.wrapper);

  let activeConfig = Sync.loadCachedDisplayConfig() || Schema.createDefaultConfig();
  let syncTarget = Sync.getSyncTarget();

  // Track rendered visual signature so unchanged polls never restart CSS transitions.
  let hasRenderedOnce = false;
  let lastBgColor = null;
  let lastClockKey = null;
  let lastPhaseId = null;

  let renderTimerId = null;
  let lastRenderWallMs = Date.now();
  let pollTimerId = null;
  let pollInFlight = false;
  let consecutiveFailures = 0;

  let wakeLockSentinel = null;
  let wakeLockRequesting = false;

  function clearRenderTimer() {
    if (renderTimerId !== null) {
      clearTimeout(renderTimerId);
      renderTimerId = null;
    }
  }

  function clearPollTimer() {
    if (pollTimerId !== null) {
      clearTimeout(pollTimerId);
      pollTimerId = null;
    }
  }

  function renderAndSchedule() {
    clearRenderTimer();

    const nowMs = Date.now();
    lastRenderWallMs = nowMs;
    const state = Schedule.resolveScheduleState(activeConfig, nowMs);
    const phase = state.phase;
    const clockCfg = phase.clock;

    // 1. Update background color only when it actually changes.
    if (phase.backgroundColor !== lastBgColor) {
      stage.style.backgroundColor = phase.backgroundColor;
      document.body.style.backgroundColor = phase.backgroundColor;
      if (metaThemeColor) {
        metaThemeColor.setAttribute('content', phase.backgroundColor);
      }
      lastBgColor = phase.backgroundColor;
    }

    // 2. Update accessible label only when phase changes.
    if (phase.id !== lastPhaseId) {
      const meaning = (Schema.PHASE_META[phase.id] && Schema.PHASE_META[phase.id].meaning) || phase.label;
      stage.setAttribute('aria-label', `${phase.label}: ${meaning}`);
      lastPhaseId = phase.id;
    }

    // 3. Update clock display only as needed.
    const clockKey = `${clockCfg.enabled}|${clockCfg.color}|${clockCfg.opacity}|${clockCfg.showSeconds}|${clockCfg.font}|${clockCfg.scale}|${clockCfg.style}|${clockCfg.glow}`;
    if (clockKey !== lastClockKey) {
      clockEls.wrapper.classList.toggle('has-seconds', Boolean(clockCfg.enabled && clockCfg.showSeconds));
      lastClockKey = clockKey;
    }

    ClockView.applyClockState(clockEls, clockCfg, nowMs, state.timezone);

    // On first frame, suppress transitions so cold boot never flashes from dark slate.
    if (!hasRenderedOnce) {
      hasRenderedOnce = true;
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          stage.classList.remove('no-transition');
        });
      });
    }

    // 4. Schedule next tick aligned to exact second/minute or phase transition boundary.
    const msUntilTransition = Math.max(250, state.nextTransitionMs - nowMs);
    let msUntilClockTick;
    if (clockCfg.enabled && clockCfg.showSeconds) {
      msUntilClockTick = 1000 - (nowMs % 1000) + 15;
    } else {
      msUntilClockTick = 60000 - (nowMs % 60000) + 50;
    }

    // Cap wakeup interval at 60s so browser sleep/wake clock jumps are caught rapidly.
    const delay = Math.min(msUntilTransition, msUntilClockTick, 60000);
    renderTimerId = setTimeout(renderAndSchedule, delay);
  }

  function applyIncomingConfig(remoteConfig, forceOverwrite) {
    if (!forceOverwrite && !Schema.isRemoteNewer(activeConfig, remoteConfig)) {
      return false;
    }
    const prevSig = Schema.computeSignature(activeConfig);
    const nextSig = Schema.computeSignature(remoteConfig);

    activeConfig = remoteConfig;
    Sync.saveCachedDisplayConfig(activeConfig);

    if (prevSig !== nextSig) {
      renderAndSchedule();
    }
    return true;
  }

  function scheduleNextPoll() {
    clearPollTimer();
    const baseMs = syncTarget.pollIntervalMs || 30000;
    // Mild backoff when offline, capped at 60s so recovery stays quick.
    const delay = consecutiveFailures === 0
      ? baseMs
      : Math.min(60000, baseMs + consecutiveFailures * 10000);

    pollTimerId = setTimeout(() => {
      syncNow();
    }, delay);
  }

  async function syncNow() {
    if (pollInFlight) return;
    pollInFlight = true;
    clearPollTimer();

    try {
      const result = await Sync.fetchRemoteConfig(syncTarget);
      if (result.ok && result.config) {
        consecutiveFailures = 0;
        applyIncomingConfig(result.config, false);
      } else {
        consecutiveFailures = Math.min(consecutiveFailures + 1, 6);
      }
    } catch (_) {
      consecutiveFailures = Math.min(consecutiveFailures + 1, 6);
    } finally {
      pollInFlight = false;
      scheduleNextPoll();
    }
  }

  async function requestWakeLock() {
    if (
      !('wakeLock' in navigator) ||
      typeof navigator.wakeLock.request !== 'function' ||
      document.visibilityState !== 'visible' ||
      wakeLockSentinel ||
      wakeLockRequesting
    ) {
      return;
    }

    wakeLockRequesting = true;
    try {
      const sentinel = await navigator.wakeLock.request('screen');
      wakeLockSentinel = sentinel;
      sentinel.addEventListener('release', () => {
        if (wakeLockSentinel === sentinel) {
          wakeLockSentinel = null;
        }
      });
    } catch (_) {
      // Gracefully ignored if unsupported, denied, or battery-saver restricted.
    } finally {
      wakeLockRequesting = false;
    }
  }

  function handleResume() {
    const gap = Math.abs(Date.now() - lastRenderWallMs);
    renderAndSchedule();
    requestWakeLock();
    // Refresh config immediately on foreground/wake/online or if clock jumped > 10s.
    if (gap > 10000 || !pollInFlight) {
      consecutiveFailures = 0;
      syncNow();
    }
  }

  function handleStorageEvent(event) {
    if (syncTarget.mode !== 'local') return;
    if (event.key === Sync.STORAGE_KEYS.localSheet && event.newValue) {
      try {
        const parsed = JSON.parse(event.newValue);
        const res = Schema.validateConfig(parsed);
        if (res.valid) {
          applyIncomingConfig(res.config, false);
        }
      } catch (_) {
        // Ignore malformed local storage update.
      }
    }
  }

  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    // Skip SW registration on file:// URLs.
    if (window.location.protocol !== 'https:' && window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1') {
      return;
    }
    navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {
      // Non-fatal; app runs normally without SW.
    });
  }

  // Event wiring for reliability on older Android browsers.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      handleResume();
    }
  });
  window.addEventListener('pageshow', handleResume);
  window.addEventListener('focus', handleResume);
  window.addEventListener('online', () => {
    consecutiveFailures = 0;
    syncNow();
    renderAndSchedule();
  });
  window.addEventListener('storage', handleStorageEvent);

  // Some mobile browsers require a user gesture before allowing Wake Lock.
  const silentGestureRetry = () => {
    requestWakeLock();
  };
  document.addEventListener('pointerdown', silentGestureRetry, { passive: true });
  document.addEventListener('touchstart', silentGestureRetry, { passive: true });

  // Bootstrap immediately with cached/default config, then fetch latest remotely.
  if (syncTarget.mode === 'local') {
    activeConfig = Sync.loadLocalSheetConfig();
  }
  renderAndSchedule();
  requestWakeLock();
  syncNow();
  registerServiceWorker();
})();
