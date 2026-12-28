/*
 * Display Mode controller for the bedroom smartphone.
 * Designed for low CPU usage, zero visible chrome, offline resilience,
 * smooth non-restarting phase transitions, and automatic Screen Wake Lock.
 */
(function () {
  'use strict';

  const { Schema, Schedule, Sync, ClockView } = window.RTW;

  const stage = document.getElementById('display-stage');
  const syncGlowRing = document.getElementById('sync-glow-ring');
  const actionsBar = document.getElementById('display-actions');
  const installHint = document.getElementById('install-hint');
  const fullscreenBtn = document.getElementById('btn-fullscreen');
  const installBtn = document.getElementById('btn-install-app');
  const reloadBtn = document.getElementById('btn-reload-app');
  const fullscreenBtnLabel = document.getElementById('fullscreen-btn-label');
  const fullscreenIconEnter = document.getElementById('fullscreen-icon-enter');
  const fullscreenIconExit = document.getElementById('fullscreen-icon-exit');
  const metaThemeColor = document.getElementById('meta-theme-color');
  const clockEls = ClockView.createClockElements();
  stage.appendChild(clockEls.stack);
  let syncGlowTimerId = null;
  let actionsHideTimerId = null;
  let installHintTimerId = null;
  let deferredInstallPrompt = null;
  let isAppInstalled = isStandaloneMode();

  let syncTarget = Sync.getSyncTarget();
  let activeConfig = Sync.loadCachedDisplayConfig(syncTarget) || Schema.createDefaultConfig();

  // Track rendered visual signature so unchanged polls never restart CSS transitions.
  let hasRenderedOnce = false;
  let hasCompletedInitialSync = false;
  let lastBgColor = null;
  let lastClockKey = null;
  let lastPhaseId = null;

  let renderTimerId = null;
  let lastRenderWallMs = Date.now();
  let lastSyncStartedMs = 0;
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

    // 1. Update background color (with brightness dimming and smooth Red->Yellow->Green blending).
    // Green <-> Black flips instantaneously like a switch.
    const instantSwitch = hasRenderedOnce && lastPhaseId !== null && lastPhaseId !== phase.id &&
      (phase.id === 'standby' || lastPhaseId === 'standby');
    const effectiveBg = state.activeBgHex || Schema.applyBrightness(phase.backgroundColor, phase.backgroundBrightness);
    if (instantSwitch) {
      stage.classList.add('no-transition');
    }
    if (effectiveBg !== lastBgColor) {
      stage.style.backgroundColor = effectiveBg;
      document.body.style.backgroundColor = effectiveBg;
      if (metaThemeColor) {
        metaThemeColor.setAttribute('content', effectiveBg);
      }
      lastBgColor = effectiveBg;
    }

    // 2. Update accessible label only when phase changes.
    if (phase.id !== lastPhaseId) {
      const meaning = phase.id === 'standby'
        ? 'Between wake-up cycles'
        : ((Schema.PHASE_META[phase.id] && Schema.PHASE_META[phase.id].meaning) || phase.label);
      stage.setAttribute('aria-label', `${phase.label}: ${meaning}`);
      lastPhaseId = phase.id;
    }

    // 3. Update signal icon and clock display only as needed.
    const iconCfg = phase.icon || { type: 'none', color: '#FFFFFF', glow: 'none' };
    ClockView.applyIconState(clockEls, iconCfg, Boolean(clockCfg.enabled));

    const clockKey = `${clockCfg.enabled}|${clockCfg.color}|${clockCfg.opacity}|${clockCfg.showSeconds}|${clockCfg.font}|${clockCfg.scale}|${clockCfg.style}|${clockCfg.glow}`;
    if (clockKey !== lastClockKey) {
      clockEls.wrapper.classList.toggle('has-seconds', Boolean(clockCfg.enabled && clockCfg.showSeconds));
      lastClockKey = clockKey;
    }

    ClockView.applyClockState(clockEls, clockCfg, nowMs, state.timezone);

    // On first frame (or instant Green<->Black flip), suppress transitions for one paint frame.
    if (!hasRenderedOnce || instantSwitch) {
      hasRenderedOnce = true;
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          stage.classList.remove('no-transition');
        });
      });
    }

    // 4. Schedule next tick aligned to exact second/minute, blend step, or phase boundary.
    const msUntilTransition = Math.max(250, state.nextTransitionMs - nowMs);
    let msUntilClockTick;
    if (clockCfg.enabled && clockCfg.showSeconds) {
      msUntilClockTick = 1000 - (nowMs % 1000) + 15;
    } else {
      msUntilClockTick = 60000 - (nowMs % 60000) + 50;
    }

    let delay = Math.min(msUntilTransition, msUntilClockTick, 60000);
    if (state.isTransitioning) {
      const stepMs = state.transitionWindowMs <= 300000 ? 1000 : 2000;
      delay = Math.min(delay, stepMs);
    } else if (state.msUntilTransitionWindow > 0) {
      delay = Math.min(delay, Math.max(250, state.msUntilTransitionWindow));
    }
    renderTimerId = setTimeout(renderAndSchedule, delay);
  }

  function triggerSyncGlow(bgHex) {
    if (!syncGlowRing) return;
    if (syncGlowTimerId !== null) {
      clearTimeout(syncGlowTimerId);
      syncGlowTimerId = null;
    }
    const norm = Schema.normalizeHex(bgHex) || '#0F172A';
    const r = parseInt(norm.slice(1, 3), 16);
    const g = parseInt(norm.slice(3, 5), 16);
    const b = parseInt(norm.slice(5, 7), 16);
    const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;

    // Pick crisp high-contrast edge glow on both dark/colored and very bright backgrounds.
    if (lum > 0.72) {
      syncGlowRing.style.setProperty('--sync-glow-color', 'rgba(15, 23, 42, 0.85)');
      syncGlowRing.style.setProperty('--sync-glow-halo', 'rgba(15, 23, 42, 0.45)');
    } else {
      syncGlowRing.style.setProperty('--sync-glow-color', 'rgba(255, 255, 255, 0.95)');
      syncGlowRing.style.setProperty('--sync-glow-halo', 'rgba(255, 255, 255, 0.65)');
    }

    syncGlowRing.classList.remove('is-glowing');
    // Force reflow so consecutive updates cleanly replay the full 3s animation.
    void syncGlowRing.offsetWidth;
    syncGlowRing.classList.add('is-glowing');

    syncGlowTimerId = setTimeout(() => {
      syncGlowRing.classList.remove('is-glowing');
      syncGlowTimerId = null;
    }, 3150);
  }

  function applyIncomingConfig(remoteConfig, forceOverwrite) {
    if (!forceOverwrite && !Schema.isRemoteNewer(activeConfig, remoteConfig)) {
      return false;
    }
    const prevSig = Schema.computeSignature(activeConfig);
    const nextSig = Schema.computeSignature(remoteConfig);

    activeConfig = remoteConfig;
    Sync.saveCachedDisplayConfig(activeConfig, syncTarget);

    if (prevSig !== nextSig) {
      renderAndSchedule();
      // Glow border for 3s only when a live update arrives after the initial sync.
      if (hasCompletedInitialSync || syncTarget.mode === 'local') {
        if (hasRenderedOnce) {
          triggerSyncGlow(lastBgColor);
        }
      }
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
    lastSyncStartedMs = Date.now();
    clearPollTimer();

    try {
      const result = await Sync.fetchRemoteConfig(syncTarget);
      if (result.ok && result.config) {
        consecutiveFailures = 0;
        applyIncomingConfig(result.config, false);
        hasCompletedInitialSync = true;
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
    const now = Date.now();
    const gap = Math.abs(now - lastRenderWallMs);
    renderAndSchedule();
    requestWakeLock();
    // Avoid firing duplicate requests when visibilitychange, focus, and pageshow burst together.
    if ((gap > 10000 || now - lastSyncStartedMs > 5000) && !pollInFlight) {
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
    const hadController = Boolean(navigator.serviceWorker.controller);
    let reloadingForUpdate = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadController && !reloadingForUpdate) {
        reloadingForUpdate = true;
        window.location.reload();
      }
    });
    navigator.serviceWorker.register('./sw.js', { scope: './' }).then((reg) => {
      // Check for deployed app updates on startup and every 5 minutes.
      if (reg && typeof reg.update === 'function') {
        setInterval(() => {
          reg.update().catch(() => {});
        }, 5 * 60 * 1000);
      }
    }).catch(() => {
      // Non-fatal; app runs normally without SW.
    });
  }

  async function forceReloadPage() {
    hideDisplayActions();
    try {
      if ('serviceWorker' in navigator && navigator.serviceWorker.getRegistration) {
        const reg = await navigator.serviceWorker.getRegistration('./');
        if (reg && typeof reg.update === 'function') {
          await Promise.race([
            reg.update().catch(() => {}),
            new Promise((resolve) => setTimeout(resolve, 1200))
          ]);
        }
      }
    } catch (_) {
      // Fall through to reload.
    }
    window.location.reload();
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

  // Tap-to-reveal action buttons (Full Screen + Install App; auto-fade after 5 seconds)
  function isStandaloneMode() {
    return (
      (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
      window.navigator.standalone === true
    );
  }

  function isFullscreenSupported() {
    const docEl = document.documentElement;
    return Boolean(docEl.requestFullscreen || docEl.webkitRequestFullscreen);
  }

  function isFullscreenActive() {
    return Boolean(document.fullscreenElement || document.webkitFullscreenElement);
  }

  function shouldShowInstallButton() {
    return Boolean(installBtn) && !isAppInstalled && !isStandaloneMode();
  }

  function updateFullscreenButtonLabel() {
    if (!fullscreenBtn || !fullscreenBtnLabel) return;
    const active = isFullscreenActive();
    fullscreenBtnLabel.textContent = active ? 'Exit Full Screen' : 'Full Screen';
    fullscreenBtn.setAttribute('aria-label', active ? 'Exit full screen' : 'Enter full screen');
    if (fullscreenIconEnter) fullscreenIconEnter.style.display = active ? 'none' : 'block';
    if (fullscreenIconExit) fullscreenIconExit.style.display = active ? 'block' : 'none';
  }

  function syncActionButtonsVisibility() {
    const canFs = Boolean(fullscreenBtn) && isFullscreenSupported();
    const canInstall = shouldShowInstallButton();
    const canReload = Boolean(reloadBtn);
    if (fullscreenBtn) {
      fullscreenBtn.classList.toggle('is-hidden', !canFs);
    }
    if (installBtn) {
      installBtn.classList.toggle('is-hidden', !canInstall);
    }
    if (reloadBtn) {
      reloadBtn.classList.toggle('is-hidden', !canReload);
    }
    return canFs || canInstall || canReload;
  }

  function hideDisplayActions() {
    if (actionsHideTimerId !== null) {
      clearTimeout(actionsHideTimerId);
      actionsHideTimerId = null;
    }
    if (actionsBar) {
      actionsBar.classList.remove('is-visible');
      actionsBar.setAttribute('aria-hidden', 'true');
    }
  }

  function hideInstallHint() {
    if (installHintTimerId !== null) {
      clearTimeout(installHintTimerId);
      installHintTimerId = null;
    }
    if (installHint) {
      installHint.classList.remove('is-visible');
      installHint.setAttribute('aria-hidden', 'true');
    }
  }

  function showInstallHint() {
    if (!installHint) return;
    const ua = navigator.userAgent || '';
    const isIos = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    installHint.textContent = isIos
      ? 'To install Ready to Wake: tap Share (□↑) → Add to Home Screen.'
      : 'To install Ready to Wake: open your browser menu (⋮) → Install app / Add to Home screen.';
    installHint.classList.add('is-visible');
    installHint.setAttribute('aria-hidden', 'false');
    if (installHintTimerId !== null) {
      clearTimeout(installHintTimerId);
    }
    installHintTimerId = setTimeout(hideInstallHint, 8000);
  }

  function showDisplayActions() {
    if (!actionsBar || !syncActionButtonsVisibility()) {
      return;
    }
    updateFullscreenButtonLabel();
    actionsBar.classList.add('is-visible');
    actionsBar.setAttribute('aria-hidden', 'false');
    if (actionsHideTimerId !== null) {
      clearTimeout(actionsHideTimerId);
    }
    actionsHideTimerId = setTimeout(hideDisplayActions, 5000);
  }

  async function toggleFullscreen() {
    hideDisplayActions();
    try {
      if (isFullscreenActive()) {
        if (document.exitFullscreen) {
          await document.exitFullscreen();
        } else if (document.webkitExitFullscreen) {
          document.webkitExitFullscreen();
        }
      } else {
        const docEl = document.documentElement;
        if (docEl.requestFullscreen) {
          await docEl.requestFullscreen({ navigationUI: 'hide' });
        } else if (docEl.webkitRequestFullscreen) {
          docEl.webkitRequestFullscreen();
        }
      }
    } catch (_) {
      // Gracefully ignore if browser blocks fullscreen.
    } finally {
      updateFullscreenButtonLabel();
    }
  }

  async function handleInstallClick() {
    hideDisplayActions();
    if (deferredInstallPrompt) {
      const promptEvent = deferredInstallPrompt;
      deferredInstallPrompt = null;
      try {
        await promptEvent.prompt();
        const choice = await promptEvent.userChoice;
        if (choice && choice.outcome === 'accepted') {
          isAppInstalled = true;
          hideInstallHint();
        }
      } catch (_) {
        showInstallHint();
      }
      return;
    }
    showInstallHint();
  }

  if (!isAppInstalled) {
    window.addEventListener('beforeinstallprompt', (event) => {
      event.preventDefault();
      deferredInstallPrompt = event;
      syncActionButtonsVisibility();
    });
  }

  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    isAppInstalled = true;
    hideInstallHint();
    syncActionButtonsVisibility();
    if (!isFullscreenSupported()) {
      hideDisplayActions();
    }
  });

  if (window.matchMedia) {
    const standaloneQuery = window.matchMedia('(display-mode: standalone)');
    const onStandaloneChange = (event) => {
      if (event.matches) {
        isAppInstalled = true;
        deferredInstallPrompt = null;
        hideInstallHint();
        syncActionButtonsVisibility();
      }
    };
    if (standaloneQuery.addEventListener) {
      standaloneQuery.addEventListener('change', onStandaloneChange);
    }
  }

  if (fullscreenBtn) {
    fullscreenBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      toggleFullscreen();
    });
    fullscreenBtn.addEventListener('pointerdown', (event) => {
      event.stopPropagation();
      requestWakeLock();
    });
  }

  if (installBtn) {
    installBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      handleInstallClick();
    });
    installBtn.addEventListener('pointerdown', (event) => {
      event.stopPropagation();
      requestWakeLock();
    });
  }

  if (reloadBtn) {
    reloadBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      forceReloadPage();
    });
    reloadBtn.addEventListener('pointerdown', (event) => {
      event.stopPropagation();
      requestWakeLock();
    });
  }

  if (installHint) {
    installHint.addEventListener('click', (event) => {
      event.stopPropagation();
      hideInstallHint();
    });
  }

  document.addEventListener('fullscreenchange', () => {
    updateFullscreenButtonLabel();
    requestAnimationFrame(() => ClockView.fitClockToContainer(clockEls));
  });
  document.addEventListener('webkitfullscreenchange', () => {
    updateFullscreenButtonLabel();
    requestAnimationFrame(() => ClockView.fitClockToContainer(clockEls));
  });
  window.addEventListener('resize', () => {
    ClockView.fitClockToContainer(clockEls);
  });
  window.addEventListener('orientationchange', () => {
    setTimeout(() => ClockView.fitClockToContainer(clockEls), 80);
  });

  // Some mobile browsers require a user gesture before allowing Wake Lock.
  // Tapping the display stage also reveals Full Screen + Install App for 5 seconds.
  stage.addEventListener('click', () => {
    requestWakeLock();
    hideInstallHint();
    showDisplayActions();
  });
  document.addEventListener('touchstart', () => {
    requestWakeLock();
  }, { passive: true });
  syncActionButtonsVisibility();

  // Bootstrap immediately with cached/default config, then fetch latest remotely.
  if (syncTarget.mode === 'local') {
    activeConfig = Sync.loadLocalSheetConfig();
  }
  renderAndSchedule();
  requestWakeLock();
  syncNow();
  registerServiceWorker();
})();
