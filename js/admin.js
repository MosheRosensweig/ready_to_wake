/*
 * Admin Mode controller for parents.
 * Manages draft vs. saved configuration, live previews, timeline calculations,
 * conflict-safe saving, spreadsheet connection setup, and the transition demo.
 */
(function () {
  'use strict';

  const { Schema, Schedule, Sync, ClockView } = window.RTW;

  const CLOCK_PRESETS = ['#FFFFFF', '#FEF3C7', '#1E293B'];

  const dom = {
    headerModePill: document.getElementById('header-mode-pill'),
    headerStatePill: document.getElementById('header-state-pill'),
    btnThemeToggle: document.getElementById('btn-theme-toggle'),
    btnInstallApp: document.getElementById('btn-install-app'),
    openDisplayLink: document.getElementById('open-display-link'),
    previewDisplayLink: document.getElementById('preview-display-link'),
    syncDisplayUrlLink: document.getElementById('sync-display-url-link'),

    layoutOptBtns: Array.from(document.querySelectorAll('[data-layout-opt]')),
    modeOptBtns: Array.from(document.querySelectorAll('[data-mode-opt]')),
    syncSummaryLabel: document.getElementById('sync-summary-label'),
    tabBtnSync: document.getElementById('tab-btn-sync'),
    btnResetDefaultsSimple: document.getElementById('btn-reset-defaults-simple'),
    tabBtns: Array.from(document.querySelectorAll('.tab-btn')),
    tabDots: {
      red: document.getElementById('tab-dot-red'),
      yellow: document.getElementById('tab-dot-yellow'),
      green: document.getElementById('tab-dot-green'),
      black: document.getElementById('tab-dot-black')
    },
    phasesGridWrap: document.getElementById('phases-grid'),
    summaryPreview: document.getElementById('summary-preview'),

    errorBanner: document.getElementById('error-banner'),
    errorBannerTitle: document.getElementById('error-banner-title'),
    errorBannerBody: document.getElementById('error-banner-body'),

    conflictBanner: document.getElementById('conflict-banner'),
    conflictBannerBody: document.getElementById('conflict-banner-body'),
    conflictLoadLatest: document.getElementById('conflict-load-latest'),
    conflictOverwrite: document.getElementById('conflict-overwrite'),

    localModeBanner: document.getElementById('local-mode-banner'),

    previewGrid: document.getElementById('preview-grid'),
    btnPlayDemo: document.getElementById('btn-play-demo'),

    totalDurationPill: document.getElementById('total-duration-pill'),
    inputStartTime: document.getElementById('input-start-time'),
    startTimeEcho: document.getElementById('start-time-echo'),
    inputTimezone: document.getElementById('input-timezone'),
    inputTransitionEnabled: document.getElementById('input-transition-enabled'),
    transitionControls: document.getElementById('transition-controls'),
    transModeBtns: Array.from(document.querySelectorAll('[data-trans-mode]')),
    transitionDurationField: document.getElementById('transition-duration-field'),
    inputTransitionMinutes: document.getElementById('input-transition-minutes'),
    transitionModeNote: document.getElementById('transition-mode-note'),
    timezoneNowEcho: document.getElementById('timezone-now-echo'),
    timelineBar: document.getElementById('timeline-bar'),
    timelineLegend: document.getElementById('timeline-legend'),
    timelineNote: document.getElementById('timeline-note'),
    durationGrid: document.getElementById('duration-grid'),
    phasesGrid: document.getElementById('phases-grid'),

    syncDetails: document.getElementById('sync-details'),
    syncCardPill: document.getElementById('sync-card-pill'),
    inputEndpointUrl: document.getElementById('input-endpoint-url'),
    inputReadonlyUrl: document.getElementById('input-readonly-url'),
    syncFeedback: document.getElementById('sync-feedback'),
    btnSaveSync: document.getElementById('btn-save-sync'),
    btnTestSync: document.getElementById('btn-test-sync'),
    btnResetSync: document.getElementById('btn-reset-sync'),
    btnCopyDisplayUrl: document.getElementById('btn-copy-display-url'),
    btnReloadRemote: document.getElementById('btn-reload-remote'),
    btnExportCsv: document.getElementById('btn-export-csv'),
    btnResetDefaults: document.getElementById('btn-reset-defaults'),
    syncMetaInfo: document.getElementById('sync-meta-info'),

    saveStatus: document.getElementById('save-status'),
    saveStatusText: document.getElementById('save-status-text'),
    btnDiscard: document.getElementById('btn-discard'),
    btnApply: document.getElementById('btn-apply'),
    applySpinner: document.getElementById('apply-spinner'),
    applyLabel: document.getElementById('apply-label'),

    demoOverlay: document.getElementById('demo-overlay'),
    demoClockMount: document.getElementById('demo-clock-mount'),
    demoPhaseLabel: document.getElementById('demo-phase-label'),
    demoTimingLabel: document.getElementById('demo-timing-label'),
    demoProgressTrack: document.getElementById('demo-progress-track'),
    demoBtnToggle: document.getElementById('demo-btn-toggle'),
    demoBtnRestart: document.getElementById('demo-btn-restart'),
    demoBtnExit: document.getElementById('demo-btn-exit')
  };

  let syncTarget = Sync.getSyncTarget();
  let savedConfig = Schema.createDefaultConfig();
  let draftConfig = Schema.clone(savedConfig);
  let baseRevision = 0;
  let isSaving = false;
  let lastSavedTimeStr = '';
  let lastSaveError = '';
  let conflictLatest = null;
  let previewTickTimer = null;

  // Dynamic UI control references keyed by phase id.
  const previewRefs = {};
  const durationRefs = {};
  const phaseRefs = {};

  // Transition demo state.
  const demoClockEls = ClockView.createClockElements();
  dom.demoClockMount.appendChild(demoClockEls.stack);
  const demo = {
    open: false,
    paused: false,
    rafId: null,
    lastFrameMs: 0,
    elapsedMs: 0,
    totalDemoMs: 16000,
    segments: [],
    activeIndex: -1,
    stepFills: []
  };

  // Experience Mode state (Simple default for non-technical parents / Advanced for power users)
  const MODE_STORAGE_KEY = 'rtw.admin.mode.v1';
  let currentMode = 'simple';

  function applyExperienceMode(mode) {
    const valid = mode === 'advanced' ? 'advanced' : 'simple';
    currentMode = valid;
    document.body.setAttribute('data-mode', valid);
    dom.modeOptBtns.forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.modeOpt === valid);
    });
    if (dom.syncSummaryLabel) {
      dom.syncSummaryLabel.textContent = valid === 'advanced' ? 'Connection & Sync' : 'Links & Sharing';
    }
    if (dom.tabBtnSync) {
      dom.tabBtnSync.textContent = valid === 'advanced' ? 'Sync' : 'Links';
    }
    try {
      localStorage.setItem(MODE_STORAGE_KEY, valid);
    } catch (_) {}
    refreshConnectionUi();
  }

  // Layout mode state (Cards/collapsible default, plus Tabs and All — independent of Simple/Advanced)
  const LAYOUT_STORAGE_KEY = 'rtw.admin.layout.v2';
  let currentLayout = 'collapsible';
  let activeTab = 'preview';
  const collapsedSections = new Set(['schedule', 'red', 'yellow', 'green', 'black']);

  function setActiveTab(tabId) {
    activeTab = tabId;
    dom.tabBtns.forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.tab === tabId);
    });
    const isPhaseTab = Schema.PHASE_IDS.includes(tabId) || tabId === 'black';
    if (dom.phasesGridWrap) {
      dom.phasesGridWrap.classList.toggle('has-active-tab', isPhaseTab);
    }
    document.querySelectorAll('.view-section').forEach((sec) => {
      sec.classList.toggle('is-tab-active', sec.dataset.section === tabId);
    });
    if (tabId === 'sync' && dom.syncDetails) {
      dom.syncDetails.open = true;
    }
    requestAnimationFrame(fitAllAdminClocks);
  }

  function applyLayoutMode(mode) {
    const valid = ['all', 'collapsible', 'tabs'].includes(mode) ? mode : 'all';
    currentLayout = valid;
    document.body.setAttribute('data-layout', valid);
    dom.layoutOptBtns.forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.layoutOpt === valid);
    });
    if (valid === 'tabs') {
      setActiveTab(activeTab);
    }
    if (valid === 'collapsible') {
      document.querySelectorAll('.view-section[data-section]').forEach((sec) => {
        const key = sec.dataset.section;
        if (key === 'sync') return; // native <details> handles Sync
        const isCollapsed = collapsedSections.has(key);
        sec.classList.toggle('is-collapsed', isCollapsed);
        const head = sec.querySelector('.section-collapse-head');
        if (head) head.setAttribute('aria-expanded', String(!isCollapsed));
      });
    } else {
      document.querySelectorAll('.view-section.is-collapsed').forEach((sec) => {
        sec.classList.remove('is-collapsed');
        const head = sec.querySelector('.section-collapse-head');
        if (head) head.setAttribute('aria-expanded', 'true');
      });
    }
    try {
      localStorage.setItem(LAYOUT_STORAGE_KEY, valid);
    } catch (_) {}
    requestAnimationFrame(fitAllAdminClocks);
  }

  function wireCollapseHeader(headEl, sectionEl, key) {
    const toggle = () => {
      if (currentLayout !== 'collapsible') return;
      if (collapsedSections.has(key)) {
        collapsedSections.delete(key);
      } else {
        collapsedSections.add(key);
      }
      const isCollapsed = collapsedSections.has(key);
      sectionEl.classList.toggle('is-collapsed', isCollapsed);
      headEl.setAttribute('aria-expanded', String(!isCollapsed));
      if (!isCollapsed) {
        requestAnimationFrame(fitAllAdminClocks);
      }
    };
    headEl.addEventListener('click', toggle);
    headEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        if (currentLayout !== 'collapsible') return;
        e.preventDefault();
        toggle();
      }
    });
  }

  let blackPanelRef = null;
  let blackPreviewRef = null;

  function fitAllAdminClocks() {
    for (const id of Schema.PHASE_IDS) {
      if (previewRefs[id] && previewRefs[id].clockEls) ClockView.fitClockToContainer(previewRefs[id].clockEls);
      if (phaseRefs[id] && phaseRefs[id].inlineClockEls) ClockView.fitClockToContainer(phaseRefs[id].inlineClockEls);
    }
    if (blackPreviewRef && blackPreviewRef.clockEls) ClockView.fitClockToContainer(blackPreviewRef.clockEls);
    if (blackPanelRef && blackPanelRef.inlineClockEls) ClockView.fitClockToContainer(blackPanelRef.inlineClockEls);
    if (demo.open) ClockView.fitClockToContainer(demoClockEls);
  }

  function createSliderValControl(slider, min, max, ariaLabel, onCommit) {
    const wrap = document.createElement('span');
    wrap.className = 'slider-val-wrap';
    const input = document.createElement('input');
    input.type = 'number';
    input.className = 'slider-val-input';
    input.inputMode = 'numeric';
    input.min = String(min);
    input.max = String(max);
    input.step = '1';
    input.setAttribute('aria-label', `${ariaLabel} percent`);
    const unit = document.createElement('span');
    unit.className = 'slider-val-unit';
    unit.setAttribute('aria-hidden', 'true');
    unit.textContent = '%';
    wrap.appendChild(input);
    wrap.appendChild(unit);

    const commit = () => {
      const cleaned = String(input.value || '').trim().replace(/%$/, '');
      if (cleaned === '') {
        input.value = slider.value;
        return;
      }
      const parsed = Number(cleaned);
      if (!Number.isFinite(parsed)) {
        input.value = slider.value;
        return;
      }
      const clamped = Math.max(min, Math.min(max, Math.round(parsed)));
      const prev = Number(slider.value);
      slider.value = String(clamped);
      input.value = String(clamped);
      if (clamped !== prev) {
        onCommit(clamped);
      }
    };

    input.addEventListener('focus', () => input.select());
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        commit();
        input.blur();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        input.value = slider.value;
        input.blur();
      }
    });
    input.addEventListener('blur', commit);

    return { wrap, input };
  }

  function syncSliderVal(input, pct) {
    if (input && document.activeElement !== input) {
      input.value = String(pct);
    }
  }

  function createBgBrightnessControl(id, labelName, getTargetFn) {
    const field = document.createElement('div');
    field.className = 'field';
    const label = document.createElement('label');
    label.className = 'field-label';
    label.htmlFor = `bg-brightness-${id}`;
    label.textContent = 'Background brightness';
    const sliderRow = document.createElement('div');
    sliderRow.className = 'slider-row';
    const slider = document.createElement('input');
    slider.type = 'range';
    slider.className = 'slider';
    slider.id = `bg-brightness-${id}`;
    slider.min = '0';
    slider.max = '100';
    slider.step = '1';
    slider.setAttribute('aria-label', `${labelName} background brightness`);
    const applyPct = (pct) => {
      getTargetFn().backgroundBrightness = Math.round(pct) / 100;
      onDraftChanged();
    };
    const { wrap: valWrap, input: val } = createSliderValControl(slider, 0, 100, `${labelName} background brightness`, applyPct);
    sliderRow.appendChild(slider);
    sliderRow.appendChild(valWrap);
    field.appendChild(label);
    field.appendChild(sliderRow);

    slider.addEventListener('input', () => {
      const pct = Number(slider.value);
      val.value = String(Math.round(pct));
      applyPct(pct);
    });

    return { field, slider, val };
  }

  function getEffectiveBg(obj) {
    return Schema.applyBrightness(
      obj.backgroundColor,
      Number.isFinite(Number(obj.backgroundBrightness)) ? Number(obj.backgroundBrightness) : Schema.DEFAULT_BG_BRIGHTNESS
    );
  }

  function getBgBrightnessPct(obj) {
    const num = Number(obj.backgroundBrightness);
    return Math.round((Number.isFinite(num) ? num : Schema.DEFAULT_BG_BRIGHTNESS) * 100);
  }

  function ensureStandby() {
    if (!draftConfig.schedule.standby) {
      draftConfig.schedule.standby = {
        mode: Schema.DEFAULT_STANDBY.mode,
        backgroundColor: Schema.DEFAULT_STANDBY.backgroundColor,
        backgroundBrightness: Schema.DEFAULT_BG_BRIGHTNESS,
        clock: Schema.clone(Schema.DEFAULT_STANDBY.clock)
      };
    } else if (!draftConfig.schedule.standby.clock) {
      draftConfig.schedule.standby.clock = Schema.clone(Schema.DEFAULT_STANDBY.clock);
    }
    return draftConfig.schedule.standby;
  }

  function ensureTransition() {
    if (!draftConfig.schedule.transition) {
      draftConfig.schedule.transition = Schema.clone(Schema.DEFAULT_TRANSITION);
    }
    return draftConfig.schedule.transition;
  }

  function ensureIcon(ownerObj, defaultColor) {
    if (!ownerObj.icon || typeof ownerObj.icon !== 'object') {
      ownerObj.icon = {
        type: 'none',
        color: defaultColor || '#FFFFFF',
        glow: 'none',
        scale: Schema.DEFAULT_ICON.scale,
        opacity: Schema.DEFAULT_ICON.opacity,
        style: Schema.DEFAULT_ICON.style
      };
    } else {
      if (!Number.isFinite(Number(ownerObj.icon.scale))) ownerObj.icon.scale = Schema.DEFAULT_ICON.scale;
      if (!Number.isFinite(Number(ownerObj.icon.opacity))) ownerObj.icon.opacity = Schema.DEFAULT_ICON.opacity;
      if (!Schema.ICON_STYLE_IDS.includes(ownerObj.icon.style)) ownerObj.icon.style = Schema.DEFAULT_ICON.style;
    }
    return ownerObj.icon;
  }

  function buildIconControls(id, labelName, getIconFn, defaultColor) {
    const section = document.createElement('div');
    section.className = 'icon-controls-section';

    const typeField = document.createElement('div');
    typeField.className = 'field';
    const typeLabel = document.createElement('span');
    typeLabel.className = 'field-label';
    typeLabel.textContent = 'Signal icon (above clock)';
    const typeGroup = document.createElement('div');
    typeGroup.className = 'segmented segmented-3';
    typeGroup.setAttribute('role', 'group');
    typeGroup.setAttribute('aria-label', `${labelName} signal icon`);

    const typeBtns = Schema.ICON_TYPES.map((opt) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'segmented-btn icon-seg-btn';
      btn.dataset.iconType = opt.id;
      if (opt.id !== 'none') {
        btn.innerHTML = `${ClockView.getIconSvg(opt.id)}<span>${opt.label}</span>`;
      } else {
        btn.textContent = opt.label;
      }
      btn.addEventListener('click', () => {
        const ic = getIconFn();
        ic.type = opt.id;
        if (!Schema.normalizeHex(ic.color)) {
          ic.color = defaultColor || '#FFFFFF';
        }
        onDraftChanged();
      });
      typeGroup.appendChild(btn);
      return { id: opt.id, el: btn };
    });
    typeField.appendChild(typeLabel);
    typeField.appendChild(typeGroup);

    const detailFields = document.createElement('div');
    detailFields.className = 'icon-detail-fields is-hidden';

    const colorField = document.createElement('div');
    colorField.className = 'field';
    const colorLabel = document.createElement('label');
    colorLabel.className = 'field-label';
    colorLabel.htmlFor = `icon-hex-${id}`;
    colorLabel.textContent = 'Icon color';
    const colorControl = document.createElement('div');
    colorControl.className = 'color-control';
    const pickerWrap = document.createElement('label');
    pickerWrap.className = 'color-picker-wrap';
    pickerWrap.setAttribute('aria-label', `${labelName} icon color picker`);
    const picker = document.createElement('input');
    picker.type = 'color';
    picker.className = 'color-picker-input';
    pickerWrap.appendChild(picker);

    const hexInput = document.createElement('input');
    hexInput.type = 'text';
    hexInput.className = 'input hex-input';
    hexInput.id = `icon-hex-${id}`;
    hexInput.maxLength = 7;
    hexInput.placeholder = defaultColor || '#FFFFFF';
    hexInput.spellcheck = false;
    hexInput.autocomplete = 'off';
    hexInput.setAttribute('aria-label', `${labelName} icon HEX code`);

    const presetsWrap = document.createElement('div');
    presetsWrap.className = 'preset-row';
    const presetColors = [defaultColor, ...Schema.DEFAULT_ICON_PRESETS]
      .map((h) => Schema.normalizeHex(h))
      .filter((h, i, arr) => h && arr.indexOf(h) === i);
    const presetBtns = presetColors.map((hex) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'preset-dot';
      btn.style.backgroundColor = hex;
      btn.title = hex;
      btn.setAttribute('aria-label', `Set ${labelName} icon color to ${hex}`);
      btn.addEventListener('click', () => {
        getIconFn().color = hex;
        picker.value = hex;
        hexInput.value = hex;
        hexInput.classList.remove('is-invalid');
        onDraftChanged();
      });
      presetsWrap.appendChild(btn);
      return { hex, el: btn };
    });

    picker.addEventListener('input', () => {
      const norm = Schema.normalizeHex(picker.value);
      if (norm) {
        getIconFn().color = norm;
        hexInput.value = norm;
        hexInput.classList.remove('is-invalid');
        onDraftChanged();
      }
    });
    hexInput.addEventListener('input', () => {
      const norm = Schema.normalizeHex(hexInput.value);
      if (norm) {
        getIconFn().color = norm;
        picker.value = norm;
        hexInput.classList.remove('is-invalid');
        onDraftChanged();
      } else {
        hexInput.classList.add('is-invalid');
      }
    });
    hexInput.addEventListener('blur', () => {
      const norm = Schema.normalizeHex(hexInput.value);
      hexInput.value = norm || getIconFn().color;
      hexInput.classList.remove('is-invalid');
    });

    colorControl.appendChild(pickerWrap);
    colorControl.appendChild(hexInput);
    colorControl.appendChild(presetsWrap);
    colorField.appendChild(colorLabel);
    colorField.appendChild(colorControl);

    const styleField = document.createElement('div');
    styleField.className = 'field';
    const styleLabel = document.createElement('span');
    styleLabel.className = 'field-label';
    styleLabel.textContent = 'Icon style';
    const styleGroup = document.createElement('div');
    styleGroup.className = 'segmented segmented-2';
    styleGroup.setAttribute('role', 'group');
    styleGroup.setAttribute('aria-label', `${labelName} icon style`);
    const styleBtns = Schema.ICON_STYLES.map((st) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'segmented-btn';
      btn.textContent = st.label;
      btn.addEventListener('click', () => {
        getIconFn().style = st.id;
        onDraftChanged();
      });
      styleGroup.appendChild(btn);
      return { id: st.id, el: btn };
    });
    styleField.appendChild(styleLabel);
    styleField.appendChild(styleGroup);

    const sizeMinPct = Math.round(Schema.MIN_ICON_SCALE * 100);
    const sizeMaxPct = Math.round(Schema.MAX_ICON_SCALE * 100);
    const sizeField = document.createElement('div');
    sizeField.className = 'field';
    const sizeLabel = document.createElement('label');
    sizeLabel.className = 'field-label';
    sizeLabel.htmlFor = `icon-size-${id}`;
    sizeLabel.textContent = 'Icon size';
    const sizeSliderRow = document.createElement('div');
    sizeSliderRow.className = 'slider-row';
    const sizeSlider = document.createElement('input');
    sizeSlider.type = 'range';
    sizeSlider.className = 'slider';
    sizeSlider.id = `icon-size-${id}`;
    sizeSlider.min = String(sizeMinPct);
    sizeSlider.max = String(sizeMaxPct);
    sizeSlider.step = '1';
    const applySizePct = (pct) => {
      getIconFn().scale = Math.round(pct) / 100;
      onDraftChanged();
    };
    const { wrap: sizeValWrap, input: sizeVal } = createSliderValControl(
      sizeSlider,
      sizeMinPct,
      sizeMaxPct,
      `${labelName} icon size`,
      applySizePct
    );
    sizeSlider.addEventListener('input', () => {
      const pct = Number(sizeSlider.value);
      sizeVal.value = String(Math.round(pct));
      applySizePct(pct);
    });
    sizeSliderRow.appendChild(sizeSlider);
    sizeSliderRow.appendChild(sizeValWrap);
    sizeField.appendChild(sizeLabel);
    sizeField.appendChild(sizeSliderRow);

    const opacityMinPct = Math.round(Schema.MIN_ICON_OPACITY * 100);
    const opacityMaxPct = Math.round(Schema.MAX_ICON_OPACITY * 100);
    const opacityField = document.createElement('div');
    opacityField.className = 'field';
    const opacityLabel = document.createElement('label');
    opacityLabel.className = 'field-label';
    opacityLabel.htmlFor = `icon-opacity-${id}`;
    opacityLabel.textContent = 'Icon opacity';
    const opacitySliderRow = document.createElement('div');
    opacitySliderRow.className = 'slider-row';
    const opacitySlider = document.createElement('input');
    opacitySlider.type = 'range';
    opacitySlider.className = 'slider';
    opacitySlider.id = `icon-opacity-${id}`;
    opacitySlider.min = String(opacityMinPct);
    opacitySlider.max = String(opacityMaxPct);
    opacitySlider.step = '1';
    const applyOpacityPct = (pct) => {
      getIconFn().opacity = Math.round(pct) / 100;
      onDraftChanged();
    };
    const { wrap: opacityValWrap, input: opacityVal } = createSliderValControl(
      opacitySlider,
      opacityMinPct,
      opacityMaxPct,
      `${labelName} icon opacity`,
      applyOpacityPct
    );
    opacitySlider.addEventListener('input', () => {
      const pct = Number(opacitySlider.value);
      opacityVal.value = String(Math.round(pct));
      applyOpacityPct(pct);
    });
    opacitySliderRow.appendChild(opacitySlider);
    opacitySliderRow.appendChild(opacityValWrap);
    opacityField.appendChild(opacityLabel);
    opacityField.appendChild(opacitySliderRow);

    const glowField = document.createElement('div');
    glowField.className = 'field';
    const glowLabel = document.createElement('span');
    glowLabel.className = 'field-label';
    glowLabel.textContent = 'Icon glow';
    const glowGroup = document.createElement('div');
    glowGroup.className = 'segmented';
    glowGroup.setAttribute('role', 'group');
    glowGroup.setAttribute('aria-label', `${labelName} icon glow`);
    const glowBtns = Schema.CLOCK_GLOWS.map((g) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'segmented-btn';
      btn.textContent = g.label;
      btn.addEventListener('click', () => {
        getIconFn().glow = g.id;
        onDraftChanged();
      });
      glowGroup.appendChild(btn);
      return { id: g.id, el: btn };
    });
    glowField.appendChild(glowLabel);
    glowField.appendChild(glowGroup);

    detailFields.appendChild(styleField);
    detailFields.appendChild(colorField);
    detailFields.appendChild(sizeField);
    detailFields.appendChild(opacityField);
    detailFields.appendChild(glowField);
    section.appendChild(typeField);
    section.appendChild(detailFields);

    return {
      section,
      typeBtns,
      styleBtns,
      detailFields,
      pickerWrap,
      picker,
      hexInput,
      presetBtns,
      sizeSlider,
      sizeVal,
      opacitySlider,
      opacityVal,
      glowBtns
    };
  }

  function syncIconControls(ref, iconCfg, defaultColor) {
    if (!ref) return;
    const color = Schema.normalizeHex(iconCfg && iconCfg.color) || defaultColor || '#FFFFFF';
    ref.picker.value = color;
    ref.hexInput.value = color;
    ref.hexInput.classList.remove('is-invalid');
    const sizePct = Math.round((Number.isFinite(Number(iconCfg && iconCfg.scale)) ? Number(iconCfg.scale) : 1) * 100);
    ref.sizeSlider.value = String(sizePct);
    syncSliderVal(ref.sizeVal, sizePct);
    const opPct = Math.round((Number.isFinite(Number(iconCfg && iconCfg.opacity)) ? Number(iconCfg.opacity) : 1) * 100);
    ref.opacitySlider.value = String(opPct);
    syncSliderVal(ref.opacityVal, opPct);
  }

  function refreshIconControlsVisual(ref, iconCfg, defaultColor) {
    if (!ref) return;
    const type = iconCfg && Schema.ICON_TYPE_IDS.includes(iconCfg.type) ? iconCfg.type : 'none';
    const color = Schema.normalizeHex(iconCfg && iconCfg.color) || defaultColor || '#FFFFFF';
    const glow = iconCfg && Schema.CLOCK_GLOW_IDS.includes(iconCfg.glow) ? iconCfg.glow : 'none';
    const style = iconCfg && Schema.ICON_STYLE_IDS.includes(iconCfg.style) ? iconCfg.style : 'solid';
    const sizePct = Math.round((Number.isFinite(Number(iconCfg && iconCfg.scale)) ? Number(iconCfg.scale) : 1) * 100);
    const opPct = Math.round((Number.isFinite(Number(iconCfg && iconCfg.opacity)) ? Number(iconCfg.opacity) : 1) * 100);

    ref.typeBtns.forEach(({ id: tId, el }) => {
      el.classList.toggle('is-active', tId === type);
    });
    ref.styleBtns.forEach(({ id: sId, el }) => {
      el.classList.toggle('is-active', sId === style);
    });
    ref.detailFields.classList.toggle('is-hidden', type === 'none');
    ref.pickerWrap.style.backgroundColor = color;
    ref.presetBtns.forEach(({ hex, el }) => {
      el.classList.toggle('is-active', hex.toUpperCase() === color.toUpperCase());
    });
    syncSliderVal(ref.sizeVal, sizePct);
    syncSliderVal(ref.opacityVal, opPct);
    ref.glowBtns.forEach(({ id: gId, el }) => {
      el.classList.toggle('is-active', gId === glow);
    });
  }

  function getLayoutFitIssues() {
    const issues = [];
    for (const id of Schema.PHASE_IDS) {
      const p = draftConfig.schedule.phases[id];
      const meta = Schema.PHASE_META[id];
      const ic = ensureIcon(p, meta.defaultIconColor);
      const fit = Schema.checkIconClockFit(ic, p.clock);
      if (!fit.fits) {
        issues.push({ id, label: meta.label, fit });
      }
    }
    const standby = ensureStandby();
    if (standby.mode === 'color') {
      const sbIcon = ensureIcon(standby, Schema.DEFAULT_STANDBY.defaultIconColor);
      const sbFit = Schema.checkIconClockFit(sbIcon, standby.clock);
      if (!sbFit.fits) {
        issues.push({ id: 'black', label: 'Black', fit: sbFit });
      }
    }
    return issues;
  }

  function buildFitWarningBox(id, labelName, getOwnerFn, defaultIconColor, onAdjustFn) {
    const box = document.createElement('div');
    box.className = 'fit-warning-box is-hidden';
    box.setAttribute('role', 'alert');

    const title = document.createElement('p');
    title.className = 'fit-warning-title';
    title.textContent = `${labelName}: Icon and clock won't fit together`;

    const body = document.createElement('p');
    body.className = 'fit-warning-body';

    const actions = document.createElement('div');
    actions.className = 'fit-warning-actions';

    const btnScale = document.createElement('button');
    btnScale.type = 'button';
    btnScale.className = 'btn btn-primary btn-sm';
    btnScale.textContent = 'Scale together';

    const btnClockOff = document.createElement('button');
    btnClockOff.type = 'button';
    btnClockOff.className = 'btn btn-secondary btn-sm';
    btnClockOff.textContent = 'Turn off clock';

    const btnIconOff = document.createElement('button');
    btnIconOff.type = 'button';
    btnIconOff.className = 'btn btn-secondary btn-sm';
    btnIconOff.textContent = 'Turn off icon';

    const btnAdjust = document.createElement('button');
    btnAdjust.type = 'button';
    btnAdjust.className = 'btn btn-ghost btn-sm';
    btnAdjust.textContent = 'Adjust sizes';

    btnScale.addEventListener('click', () => {
      const owner = getOwnerFn();
      const ic = ensureIcon(owner, defaultIconColor);
      const fit = Schema.checkIconClockFit(ic, owner.clock);
      ic.scale = fit.recommendedIconScale;
      owner.clock.scale = fit.recommendedClockScale;
      syncFormFromDraft();
    });
    btnClockOff.addEventListener('click', () => {
      getOwnerFn().clock.enabled = false;
      syncFormFromDraft();
    });
    btnIconOff.addEventListener('click', () => {
      ensureIcon(getOwnerFn(), defaultIconColor).type = 'none';
      syncFormFromDraft();
    });
    btnAdjust.addEventListener('click', () => {
      onAdjustFn();
    });

    actions.appendChild(btnScale);
    actions.appendChild(btnClockOff);
    actions.appendChild(btnIconOff);
    actions.appendChild(btnAdjust);
    box.appendChild(title);
    box.appendChild(body);
    box.appendChild(actions);

    return { box, body, btnScale };
  }

  function refreshFitWarningBox(fitRef, ownerObj, defaultIconColor, durPillEl) {
    if (!fitRef) return;
    const ic = ensureIcon(ownerObj, defaultIconColor);
    const fit = Schema.checkIconClockFit(ic, ownerObj.clock);
    if (fit.fits) {
      fitRef.box.classList.add('is-hidden');
      if (durPillEl) durPillEl.classList.remove('pill-fit-warn');
      return;
    }

    const where = fit.reason === 'both'
      ? 'portrait and landscape phone screens'
      : (fit.reason === 'portrait' ? 'a portrait phone screen' : 'a landscape phone screen');
    const iPct = Math.round(fit.recommendedIconScale * 100);
    const cPct = Math.round(fit.recommendedClockScale * 100);
    fitRef.body.textContent = `At these sizes, the icon and clock would overlap or get cut off on ${where}. Choose one below or adjust their sizes before saving.`;
    fitRef.btnScale.textContent = `Scale together (${iPct}% icon · ${cPct}% clock)`;
    fitRef.box.classList.remove('is-hidden');
    if (durPillEl) {
      durPillEl.classList.add('pill-fit-warn');
      if (!durPillEl.textContent.includes('⚠')) {
        durPillEl.textContent = `${durPillEl.textContent} · ⚠ Fit`;
      }
    }
  }

  function buildClockControls(id, labelName, descText, getClockFn, iconRef) {
    const enableRow = document.createElement('label');
    enableRow.className = 'toggle-row';
    enableRow.innerHTML = `
      <span class="toggle-text">
        <span class="toggle-label">Show clock</span>
        <span class="toggle-desc">${descText}</span>
      </span>
      <span class="switch">
        <input type="checkbox" role="switch" id="clock-enabled-${id}">
        <span class="switch-track"></span>
      </span>
    `;
    const clockEnabled = enableRow.querySelector('input');

    const details = document.createElement('div');
    details.className = 'clock-details is-collapsed';
    details.id = `clock-details-${id}`;

    const moreBtn = document.createElement('button');
    moreBtn.type = 'button';
    moreBtn.className = 'btn-more-details';
    moreBtn.setAttribute('aria-expanded', 'false');
    moreBtn.setAttribute('aria-controls', details.id);
    const moreLabel = document.createElement('span');
    moreLabel.textContent = 'More details';
    const moreRight = document.createElement('span');
    moreRight.className = 'more-right';
    const moreSummary = document.createElement('span');
    moreSummary.className = 'more-summary';
    const moreChevron = document.createElement('span');
    moreChevron.className = 'settings-chevron';
    moreChevron.setAttribute('aria-hidden', 'true');
    moreChevron.textContent = '▼';
    moreRight.appendChild(moreSummary);
    moreRight.appendChild(moreChevron);
    moreBtn.appendChild(moreLabel);
    moreBtn.appendChild(moreRight);

    moreBtn.addEventListener('click', () => {
      const isOpen = moreBtn.getAttribute('aria-expanded') === 'true';
      moreBtn.setAttribute('aria-expanded', String(!isOpen));
      moreLabel.textContent = isOpen ? 'More details' : 'Hide details';
      details.classList.toggle('is-collapsed', isOpen);
    });

    const cColorField = document.createElement('div');
    cColorField.className = 'field';
    const cColorLabel = document.createElement('span');
    cColorLabel.className = 'field-label';
    cColorLabel.textContent = 'Clock text color';
    const cColorControl = document.createElement('div');
    cColorControl.className = 'color-control';
    const cPickerWrap = document.createElement('label');
    cPickerWrap.className = 'color-picker-wrap';
    cPickerWrap.setAttribute('aria-label', `${labelName} clock text color picker`);
    const cPicker = document.createElement('input');
    cPicker.type = 'color';
    cPicker.className = 'color-picker-input';
    cPickerWrap.appendChild(cPicker);
    const cHex = document.createElement('input');
    cHex.type = 'text';
    cHex.className = 'input hex-input';
    cHex.maxLength = 7;
    cHex.spellcheck = false;
    cHex.setAttribute('aria-label', `${labelName} clock text HEX code`);

    const cPresets = document.createElement('div');
    cPresets.className = 'preset-row';
    const cPresetBtns = CLOCK_PRESETS.map((hex) => {
      const dot = document.createElement('button');
      dot.type = 'button';
      dot.className = 'preset-dot';
      dot.style.backgroundColor = hex;
      dot.title = hex;
      dot.setAttribute('aria-label', `Set ${labelName} clock color to ${hex}`);
      dot.addEventListener('click', () => {
        getClockFn().color = hex;
        cPicker.value = hex;
        cHex.value = hex;
        cHex.classList.remove('is-invalid');
        onDraftChanged();
      });
      cPresets.appendChild(dot);
      return { hex, el: dot };
    });

    cColorControl.appendChild(cPickerWrap);
    cColorControl.appendChild(cHex);
    cColorControl.appendChild(cPresets);
    cColorField.appendChild(cColorLabel);
    cColorField.appendChild(cColorControl);

    const opacityField = document.createElement('div');
    opacityField.className = 'field';
    const opacityLabel = document.createElement('label');
    opacityLabel.className = 'field-label';
    opacityLabel.htmlFor = `clock-opacity-${id}`;
    opacityLabel.textContent = 'Clock brightness';
    const sliderRow = document.createElement('div');
    sliderRow.className = 'slider-row';
    const opacitySlider = document.createElement('input');
    opacitySlider.type = 'range';
    opacitySlider.className = 'slider';
    opacitySlider.id = `clock-opacity-${id}`;
    opacitySlider.min = '10';
    opacitySlider.max = '100';
    opacitySlider.step = '1';
    const applyOpacityPct = (pct) => {
      getClockFn().opacity = Math.round(pct) / 100;
      onDraftChanged();
    };
    const { wrap: opacityValWrap, input: opacityVal } = createSliderValControl(
      opacitySlider,
      10,
      100,
      `${labelName} clock brightness`,
      applyOpacityPct
    );
    sliderRow.appendChild(opacitySlider);
    sliderRow.appendChild(opacityValWrap);
    opacityField.appendChild(opacityLabel);
    opacityField.appendChild(sliderRow);

    const sizeField = document.createElement('div');
    sizeField.className = 'field';
    const sizeLabel = document.createElement('label');
    sizeLabel.className = 'field-label';
    sizeLabel.htmlFor = `clock-size-${id}`;
    sizeLabel.textContent = 'Clock size';
    const sizeSliderRow = document.createElement('div');
    sizeSliderRow.className = 'slider-row';
    const sizeMaxPct = Math.round(Schema.MAX_CLOCK_SCALE * 100);
    const sizeSlider = document.createElement('input');
    sizeSlider.type = 'range';
    sizeSlider.className = 'slider';
    sizeSlider.id = `clock-size-${id}`;
    sizeSlider.min = String(Math.round(Schema.MIN_CLOCK_SCALE * 100));
    sizeSlider.max = String(sizeMaxPct);
    sizeSlider.step = '1';
    const applySizePct = (pct) => {
      getClockFn().scale = Math.round(pct) / 100;
      onDraftChanged();
    };
    const { wrap: sizeValWrap, input: sizeVal } = createSliderValControl(
      sizeSlider,
      Math.round(Schema.MIN_CLOCK_SCALE * 100),
      sizeMaxPct,
      `${labelName} clock size`,
      applySizePct
    );
    sizeSliderRow.appendChild(sizeSlider);
    sizeSliderRow.appendChild(sizeValWrap);
    sizeField.appendChild(sizeLabel);
    sizeField.appendChild(sizeSliderRow);

    const fontField = document.createElement('div');
    fontField.className = 'field';
    const fontLabel = document.createElement('label');
    fontLabel.className = 'field-label';
    fontLabel.htmlFor = `clock-font-${id}`;
    fontLabel.textContent = 'Clock font';
    const fontSelect = document.createElement('select');
    fontSelect.className = 'select';
    fontSelect.id = `clock-font-${id}`;
    for (const f of Schema.CLOCK_FONTS) {
      const opt = document.createElement('option');
      opt.value = f.id;
      opt.textContent = f.label;
      fontSelect.appendChild(opt);
    }
    fontField.appendChild(fontLabel);
    fontField.appendChild(fontSelect);

    const styleField = document.createElement('div');
    styleField.className = 'field';
    const styleLabel = document.createElement('label');
    styleLabel.className = 'field-label';
    styleLabel.htmlFor = `clock-style-${id}`;
    styleLabel.textContent = 'Clock style';
    const styleSelect = document.createElement('select');
    styleSelect.className = 'select';
    styleSelect.id = `clock-style-${id}`;
    for (const s of Schema.CLOCK_STYLES) {
      const opt = document.createElement('option');
      opt.value = s.id;
      opt.textContent = s.label;
      styleSelect.appendChild(opt);
    }
    styleField.appendChild(styleLabel);
    styleField.appendChild(styleSelect);

    const glowField = document.createElement('div');
    glowField.className = 'field';
    const glowLabel = document.createElement('span');
    glowLabel.className = 'field-label';
    glowLabel.textContent = 'Clock glow';
    const glowGroup = document.createElement('div');
    glowGroup.className = 'segmented';
    glowGroup.setAttribute('role', 'group');
    glowGroup.setAttribute('aria-label', `${labelName} clock glow`);
    const glowBtns = Schema.CLOCK_GLOWS.map((g) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'segmented-btn';
      btn.textContent = g.label;
      btn.dataset.glow = g.id;
      btn.addEventListener('click', () => {
        getClockFn().glow = g.id;
        onDraftChanged();
      });
      glowGroup.appendChild(btn);
      return { id: g.id, el: btn };
    });
    glowField.appendChild(glowLabel);
    glowField.appendChild(glowGroup);

    const secRow = document.createElement('label');
    secRow.className = 'toggle-row';
    secRow.innerHTML = `
      <span class="toggle-text">
        <span class="toggle-label">Show seconds</span>
        <span class="toggle-desc">Include live seconds on the clock</span>
      </span>
      <span class="switch">
        <input type="checkbox" role="switch" id="clock-seconds-${id}">
        <span class="switch-track"></span>
      </span>
    `;
    const showSeconds = secRow.querySelector('input');

    const contrastHint = document.createElement('div');
    contrastHint.className = 'contrast-hint is-hidden';
    contrastHint.textContent = 'Low contrast — consider a darker or brighter clock color for easier reading.';

    clockEnabled.addEventListener('change', () => {
      getClockFn().enabled = clockEnabled.checked;
      onDraftChanged();
    });
    cPicker.addEventListener('input', () => {
      const norm = Schema.normalizeHex(cPicker.value);
      if (norm) {
        getClockFn().color = norm;
        cHex.value = norm;
        cHex.classList.remove('is-invalid');
        onDraftChanged();
      }
    });
    cHex.addEventListener('input', () => {
      const norm = Schema.normalizeHex(cHex.value);
      if (norm) {
        getClockFn().color = norm;
        cPicker.value = norm;
        cHex.classList.remove('is-invalid');
        onDraftChanged();
      } else {
        cHex.classList.add('is-invalid');
      }
    });
    cHex.addEventListener('blur', () => {
      const norm = Schema.normalizeHex(cHex.value);
      if (norm) {
        cHex.value = norm;
      } else {
        cHex.value = getClockFn().color;
      }
      cHex.classList.remove('is-invalid');
    });
    opacitySlider.addEventListener('input', () => {
      const pct = Number(opacitySlider.value);
      opacityVal.value = String(Math.round(pct));
      applyOpacityPct(pct);
    });
    sizeSlider.addEventListener('input', () => {
      const pct = Number(sizeSlider.value);
      sizeVal.value = String(Math.round(pct));
      applySizePct(pct);
    });
    fontSelect.addEventListener('change', () => {
      getClockFn().font = fontSelect.value;
      onDraftChanged();
    });
    styleSelect.addEventListener('change', () => {
      getClockFn().style = styleSelect.value;
      onDraftChanged();
    });
    showSeconds.addEventListener('change', () => {
      getClockFn().showSeconds = showSeconds.checked;
      onDraftChanged();
    });

    const clockFields = document.createElement('div');
    clockFields.className = 'clock-only-fields';
    clockFields.appendChild(cColorField);
    clockFields.appendChild(opacityField);
    clockFields.appendChild(sizeField);
    clockFields.appendChild(fontField);
    clockFields.appendChild(styleField);
    clockFields.appendChild(glowField);
    clockFields.appendChild(secRow);
    details.appendChild(clockFields);
    if (iconRef) {
      details.appendChild(iconRef.section);
    }

    const fragment = document.createDocumentFragment();
    fragment.appendChild(enableRow);
    fragment.appendChild(moreBtn);
    fragment.appendChild(details);
    fragment.appendChild(contrastHint);

    return {
      fragment,
      clockEnabled,
      details,
      clockFields,
      iconRef,
      moreBtn,
      moreSummary,
      cPickerWrap,
      cPicker,
      cHex,
      cPresetBtns,
      opacitySlider,
      opacityVal,
      sizeSlider,
      sizeVal,
      fontSelect,
      styleSelect,
      glowBtns,
      showSeconds,
      contrastHint
    };
  }

  function syncClockControls(ref, clockCfg) {
    ref.clockEnabled.checked = Boolean(clockCfg.enabled);
    ref.cPicker.value = clockCfg.color;
    ref.cHex.value = clockCfg.color;
    ref.cHex.classList.remove('is-invalid');
    const pct = Math.round(clockCfg.opacity * 100);
    ref.opacitySlider.value = String(pct);
    syncSliderVal(ref.opacityVal, pct);
    const sizePct = Math.round((Number(clockCfg.scale) || 1) * 100);
    ref.sizeSlider.value = String(sizePct);
    syncSliderVal(ref.sizeVal, sizePct);
    ref.fontSelect.value = clockCfg.font || 'rounded';
    ref.styleSelect.value = clockCfg.style || 'solid';
    ref.showSeconds.checked = Boolean(clockCfg.showSeconds);
  }

  function buildClockSummary(clockCfg, iconCfg) {
    const bits = [];
    if (!clockCfg.enabled) {
      bits.push('Clock off');
    } else {
      bits.push(`${Math.round(clockCfg.opacity * 100)}%`);
      const fontMeta = Schema.CLOCK_FONTS.find((f) => f.id === clockCfg.font);
      if (fontMeta && clockCfg.font !== 'rounded') bits.push(fontMeta.label);
      if (clockCfg.style && clockCfg.style !== 'solid') bits.push(clockCfg.style);
      if (clockCfg.glow && clockCfg.glow !== 'none') bits.push('glow');
      if (clockCfg.showSeconds) bits.push('sec');
    }
    if (iconCfg && iconCfg.type && iconCfg.type !== 'none') {
      bits.push(iconCfg.type === 'hand' ? 'Hand' : 'Walk');
      if (iconCfg.style === 'outline') bits.push('outline');
      if (iconCfg.glow && iconCfg.glow !== 'none') bits.push('icon glow');
    }
    return bits.join(' · ');
  }

  function refreshClockControlsVisual(ref, clockCfg, bgHex, iconCfg) {
    ref.cPickerWrap.style.backgroundColor = clockCfg.color;
    ref.cPresetBtns.forEach(({ hex, el }) => {
      el.classList.toggle('is-active', hex.toUpperCase() === clockCfg.color.toUpperCase());
    });
    if (ref.clockFields) {
      ref.clockFields.classList.toggle('is-disabled', !clockCfg.enabled);
    } else {
      ref.details.classList.toggle('is-disabled', !clockCfg.enabled);
    }
    syncSliderVal(ref.opacityVal, Math.round(clockCfg.opacity * 100));
    syncSliderVal(ref.sizeVal, Math.round((Number(clockCfg.scale) || 1) * 100));
    if (ref.moreSummary) ref.moreSummary.textContent = buildClockSummary(clockCfg, iconCfg);
    ref.glowBtns.forEach(({ id: glowId, el }) => {
      el.classList.toggle('is-active', glowId === (clockCfg.glow || 'none'));
    });
    if (clockCfg.enabled) {
      const blended = Schema.blendOverHex(clockCfg.color, clockCfg.opacity, bgHex);
      const ratio = Schema.contrastRatio(blended, bgHex);
      ref.contrastHint.classList.toggle('is-hidden', ratio >= 2.1);
    } else {
      ref.contrastHint.classList.add('is-hidden');
    }
  }

  function buildBlackPanel() {
    // 1. 4th Live Preview Card (Black)
    const previewBtn = document.createElement('button');
    previewBtn.type = 'button';
    previewBtn.className = 'preview-item';
    previewBtn.setAttribute('aria-label', 'Edit Black panel settings');

    const screen = document.createElement('div');
    screen.className = 'preview-screen';
    const clockEls = ClockView.createClockElements();
    screen.appendChild(clockEls.stack);

    const caption = document.createElement('div');
    caption.className = 'preview-caption';
    const labelRow = document.createElement('div');
    labelRow.className = 'preview-label-row';
    const labelText = document.createElement('span');
    labelText.textContent = 'Black';
    const durText = document.createElement('span');
    durText.className = 'preview-meta';
    labelRow.appendChild(labelText);
    labelRow.appendChild(durText);
    const clockMeta = document.createElement('div');
    clockMeta.className = 'preview-meta';
    caption.appendChild(labelRow);
    caption.appendChild(clockMeta);

    previewBtn.appendChild(screen);
    previewBtn.appendChild(caption);
    previewBtn.addEventListener('click', () => {
      if (currentLayout === 'tabs') {
        setActiveTab('black');
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      const card = document.getElementById('phase-card-black');
      if (card) {
        if (currentLayout === 'collapsible' && collapsedSections.has('black')) {
          collapsedSections.delete('black');
          card.classList.remove('is-collapsed');
          const head = card.querySelector('.section-collapse-head');
          if (head) head.setAttribute('aria-expanded', 'true');
        }
        card.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    });
    dom.previewGrid.appendChild(previewBtn);
    blackPreviewRef = { screen, clockEls, durText, clockMeta };

    // 2. 4th Panel Card (Black / Outside Cycle)
    const card = document.createElement('article');
    card.className = 'card phase-card view-section';
    card.id = 'phase-card-black';
    card.dataset.section = 'black';

    const accent = document.createElement('div');
    accent.className = 'phase-card-accent';
    card.appendChild(accent);

    const head = document.createElement('div');
    head.className = 'phase-card-head section-collapse-head';
    head.setAttribute('role', 'button');
    head.setAttribute('tabindex', '0');
    head.setAttribute('aria-expanded', 'true');
    const tGroup = document.createElement('div');
    tGroup.className = 'phase-title-group';
    const badge = document.createElement('span');
    badge.className = 'phase-swatch-badge';
    const tStack = document.createElement('div');
    const title = document.createElement('h3');
    title.className = 'phase-title';
    title.textContent = 'Black Panel';
    const meaning = document.createElement('p');
    meaning.className = 'phase-meaning';
    meaning.textContent = 'Outside wake-up cycle — rest of the day';
    tStack.appendChild(title);
    tStack.appendChild(meaning);
    tGroup.appendChild(badge);
    tGroup.appendChild(tStack);
    const headRight = document.createElement('div');
    headRight.className = 'phase-card-head-right';
    const durPill = document.createElement('span');
    durPill.className = 'pill pill-muted';
    const chevron = document.createElement('span');
    chevron.className = 'settings-chevron collapse-chevron';
    chevron.setAttribute('aria-hidden', 'true');
    chevron.textContent = '▼';
    headRight.appendChild(durPill);
    headRight.appendChild(chevron);
    head.appendChild(tGroup);
    head.appendChild(headRight);
    card.appendChild(head);
    wireCollapseHeader(head, card, 'black');

    const content = document.createElement('div');
    content.className = 'section-content';

    const inlinePreview = document.createElement('div');
    inlinePreview.className = 'phase-inline-preview';
    const inlineClockEls = ClockView.createClockElements();
    inlinePreview.appendChild(inlineClockEls.stack);
    content.appendChild(inlinePreview);

    // Mode toggle (Black / Custom vs Stay on Green)
    const modeSection = document.createElement('div');
    modeSection.className = 'subsection';
    const modeTitle = document.createElement('p');
    modeTitle.className = 'subsection-title';
    modeTitle.textContent = 'When Outside Cycle';
    const modeGroup = document.createElement('div');
    modeGroup.className = 'segmented segmented-2';
    modeGroup.setAttribute('role', 'group');
    modeGroup.setAttribute('aria-label', 'Black panel mode');
    const btnBlackOn = document.createElement('button');
    btnBlackOn.type = 'button';
    btnBlackOn.className = 'segmented-btn';
    btnBlackOn.textContent = 'Black / Custom';
    const btnStayLast = document.createElement('button');
    btnStayLast.type = 'button';
    btnStayLast.className = 'segmented-btn';
    btnStayLast.textContent = 'Stay on Green';
    btnBlackOn.addEventListener('click', () => {
      ensureStandby().mode = 'color';
      onDraftChanged();
    });
    btnStayLast.addEventListener('click', () => {
      ensureStandby().mode = 'last-phase';
      onDraftChanged();
    });
    modeGroup.appendChild(btnBlackOn);
    modeGroup.appendChild(btnStayLast);
    modeSection.appendChild(modeTitle);
    modeSection.appendChild(modeGroup);
    content.appendChild(modeSection);

    // Background + Clock controls (visible when Black / Custom is active)
    const modeBody = document.createElement('div');
    modeBody.className = 'black-mode-body';

    const bgSection = document.createElement('div');
    bgSection.className = 'subsection';
    const bgTitle = document.createElement('p');
    bgTitle.className = 'subsection-title';
    bgTitle.textContent = 'Background Color';
    const bgControl = document.createElement('div');
    bgControl.className = 'color-control';
    const bgPickerWrap = document.createElement('label');
    bgPickerWrap.className = 'color-picker-wrap';
    bgPickerWrap.setAttribute('aria-label', 'Black panel background color picker');
    const bgPicker = document.createElement('input');
    bgPicker.type = 'color';
    bgPicker.className = 'color-picker-input';
    bgPickerWrap.appendChild(bgPicker);
    const bgHex = document.createElement('input');
    bgHex.type = 'text';
    bgHex.className = 'input hex-input advanced-only';
    bgHex.maxLength = 7;
    bgHex.spellcheck = false;
    bgHex.setAttribute('aria-label', 'Black panel background HEX code');

    const bgPresetsWrap = document.createElement('div');
    bgPresetsWrap.className = 'preset-row';
    const bgPresetBtns = Schema.DEFAULT_STANDBY.presets.map((hex) => {
      const dot = document.createElement('button');
      dot.type = 'button';
      dot.className = 'preset-dot';
      dot.style.backgroundColor = hex;
      dot.title = hex;
      dot.setAttribute('aria-label', `Set Black panel background to ${hex}`);
      dot.addEventListener('click', () => {
        ensureStandby().backgroundColor = hex;
        bgPicker.value = hex;
        bgHex.value = hex;
        bgHex.classList.remove('is-invalid');
        onDraftChanged();
      });
      bgPresetsWrap.appendChild(dot);
      return { hex, el: dot };
    });

    bgPicker.addEventListener('input', () => {
      const norm = Schema.normalizeHex(bgPicker.value);
      if (norm) {
        ensureStandby().backgroundColor = norm;
        bgHex.value = norm;
        bgHex.classList.remove('is-invalid');
        onDraftChanged();
      }
    });
    bgHex.addEventListener('input', () => {
      const norm = Schema.normalizeHex(bgHex.value);
      if (norm) {
        ensureStandby().backgroundColor = norm;
        bgPicker.value = norm;
        bgHex.classList.remove('is-invalid');
        onDraftChanged();
      } else {
        bgHex.classList.add('is-invalid');
      }
    });
    bgHex.addEventListener('blur', () => {
      const norm = Schema.normalizeHex(bgHex.value);
      bgHex.value = norm || ensureStandby().backgroundColor;
      bgHex.classList.remove('is-invalid');
    });

    bgControl.appendChild(bgPickerWrap);
    bgControl.appendChild(bgHex);
    bgControl.appendChild(bgPresetsWrap);
    const bgBrightnessCtrl = createBgBrightnessControl('black', 'Black panel', () => ensureStandby());
    bgSection.appendChild(bgTitle);
    bgSection.appendChild(bgControl);
    bgSection.appendChild(bgBrightnessCtrl.field);
    modeBody.appendChild(bgSection);

    const clockSection = document.createElement('div');
    clockSection.className = 'subsection';
    const clockTitle = document.createElement('p');
    clockTitle.className = 'subsection-title';
    clockTitle.textContent = 'Clock Display';
    const blackIconRef = buildIconControls(
      'black',
      'Black panel',
      () => ensureIcon(ensureStandby(), Schema.DEFAULT_STANDBY.defaultIconColor),
      Schema.DEFAULT_STANDBY.defaultIconColor
    );
    const clockRef = buildClockControls(
      'black',
      'Black panel',
      'Display glowing digital time outside the wake cycle',
      () => ensureStandby().clock,
      blackIconRef
    );
    const blackFitRef = buildFitWarningBox(
      'black',
      'Black panel',
      () => ensureStandby(),
      Schema.DEFAULT_STANDBY.defaultIconColor,
      () => {
        if (clockRef.details.classList.contains('is-collapsed')) {
          clockRef.moreBtn.click();
        }
        const el = document.getElementById('icon-size-black');
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
          el.focus({ preventScroll: true });
        }
      }
    );
    clockSection.appendChild(clockTitle);
    clockSection.appendChild(blackFitRef.box);
    clockSection.appendChild(clockRef.fragment);
    modeBody.appendChild(clockSection);

    content.appendChild(modeBody);
    card.appendChild(content);
    dom.phasesGrid.appendChild(card);

    blackPanelRef = {
      card,
      accent,
      badge,
      durPill,
      inlinePreview,
      inlineClockEls,
      btnBlackOn,
      btnStayLast,
      modeBody,
      bgPickerWrap,
      bgPicker,
      bgHex,
      bgPresetBtns,
      bgBrightnessSlider: bgBrightnessCtrl.slider,
      bgBrightnessVal: bgBrightnessCtrl.val,
      iconRef: blackIconRef,
      fitRef: blackFitRef,
      clockRef
    };
  }

  function populateTimezones(selectedTz) {
    const detected = Schema.detectTimeZone();
    const tzSet = new Set(Schema.COMMON_TIMEZONES);
    tzSet.add(detected);
    if (selectedTz && Schema.isValidTimeZone(selectedTz)) {
      tzSet.add(selectedTz);
    }
    const list = Array.from(tzSet).sort((a, b) => a.localeCompare(b));
    dom.inputTimezone.innerHTML = '';
    for (const tz of list) {
      const opt = document.createElement('option');
      opt.value = tz;
      opt.textContent = tz === detected ? `${tz} (This device)` : tz;
      dom.inputTimezone.appendChild(opt);
    }
    dom.inputTimezone.value = selectedTz && tzSet.has(selectedTz) ? selectedTz : detected;
  }

  function buildDynamicSections() {
    dom.previewGrid.innerHTML = '';
    dom.durationGrid.innerHTML = '';
    dom.phasesGrid.innerHTML = '';

    for (const id of Schema.PHASE_IDS) {
      const meta = Schema.PHASE_META[id];

      // 1. Live Preview Card
      const previewBtn = document.createElement('button');
      previewBtn.type = 'button';
      previewBtn.className = 'preview-item';
      previewBtn.setAttribute('aria-label', `Edit ${meta.label} phase settings`);

      const screen = document.createElement('div');
      screen.className = 'preview-screen';
      const clockEls = ClockView.createClockElements();
      screen.appendChild(clockEls.stack);

      const caption = document.createElement('div');
      caption.className = 'preview-caption';
      const labelRow = document.createElement('div');
      labelRow.className = 'preview-label-row';
      const labelText = document.createElement('span');
      labelText.textContent = meta.label;
      const durText = document.createElement('span');
      durText.className = 'preview-meta';
      labelRow.appendChild(labelText);
      labelRow.appendChild(durText);
      const clockMeta = document.createElement('div');
      clockMeta.className = 'preview-meta';
      caption.appendChild(labelRow);
      caption.appendChild(clockMeta);

      previewBtn.appendChild(screen);
      previewBtn.appendChild(caption);
      previewBtn.addEventListener('click', () => {
        if (currentLayout === 'tabs') {
          setActiveTab(id);
          window.scrollTo({ top: 0, behavior: 'smooth' });
          return;
        }
        const card = document.getElementById(`phase-card-${id}`);
        if (card) {
          if (currentLayout === 'collapsible' && collapsedSections.has(id)) {
            collapsedSections.delete(id);
            card.classList.remove('is-collapsed');
            const head = card.querySelector('.section-collapse-head');
            if (head) head.setAttribute('aria-expanded', 'true');
          }
          card.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      });

      dom.previewGrid.appendChild(previewBtn);
      previewRefs[id] = { screen, clockEls, durText, clockMeta };

      // 2. Duration Stepper Row
      const dRow = document.createElement('div');
      dRow.className = 'duration-row';

      const dInfo = document.createElement('div');
      dInfo.className = 'duration-info';
      const dDot = document.createElement('span');
      dDot.className = 'swatch-dot';
      const dTextWrap = document.createElement('div');
      const dName = document.createElement('div');
      dName.className = 'duration-name';
      dName.textContent = meta.label;
      const dHuman = document.createElement('div');
      dHuman.className = 'duration-human';
      dTextWrap.appendChild(dName);
      dTextWrap.appendChild(dHuman);
      dInfo.appendChild(dDot);
      dInfo.appendChild(dTextWrap);

      const stepper = document.createElement('div');
      stepper.className = 'stepper';
      const minusBtn = document.createElement('button');
      minusBtn.type = 'button';
      minusBtn.className = 'stepper-btn';
      minusBtn.textContent = '−5';
      minusBtn.setAttribute('aria-label', `Decrease ${meta.label} duration by 5 minutes`);

      const numInput = document.createElement('input');
      numInput.type = 'number';
      numInput.className = 'stepper-input';
      numInput.min = String(Schema.MIN_PHASE_MINUTES);
      numInput.max = String(Schema.MAX_PHASE_MINUTES);
      numInput.step = '1';
      numInput.inputMode = 'numeric';
      numInput.setAttribute('aria-label', `${meta.label} duration in minutes`);

      const unit = document.createElement('span');
      unit.className = 'stepper-unit';
      unit.textContent = 'm';

      const plusBtn = document.createElement('button');
      plusBtn.type = 'button';
      plusBtn.className = 'stepper-btn';
      plusBtn.textContent = '+5';
      plusBtn.setAttribute('aria-label', `Increase ${meta.label} duration by 5 minutes`);

      minusBtn.addEventListener('click', () => adjustDuration(id, -5));
      plusBtn.addEventListener('click', () => adjustDuration(id, 5));
      numInput.addEventListener('input', () => {
        const val = parseInt(numInput.value, 10);
        if (Number.isFinite(val)) {
          draftConfig.schedule.phases[id].durationMinutes = val;
        } else {
          draftConfig.schedule.phases[id].durationMinutes = NaN;
        }
        onDraftChanged();
      });

      stepper.appendChild(minusBtn);
      stepper.appendChild(numInput);
      stepper.appendChild(plusBtn);
      stepper.appendChild(unit);

      dRow.appendChild(dInfo);
      dRow.appendChild(stepper);
      dom.durationGrid.appendChild(dRow);
      durationRefs[id] = { dot: dDot, human: dHuman, input: numInput };

      // 3. Full Phase Customization Card
      const card = document.createElement('article');
      card.className = 'card phase-card view-section';
      card.id = `phase-card-${id}`;
      card.dataset.section = id;

      const accent = document.createElement('div');
      accent.className = 'phase-card-accent';
      card.appendChild(accent);

      const head = document.createElement('div');
      head.className = 'phase-card-head section-collapse-head';
      head.setAttribute('role', 'button');
      head.setAttribute('tabindex', '0');
      head.setAttribute('aria-expanded', 'true');
      const tGroup = document.createElement('div');
      tGroup.className = 'phase-title-group';
      const badge = document.createElement('span');
      badge.className = 'phase-swatch-badge';
      const tStack = document.createElement('div');
      const title = document.createElement('h3');
      title.className = 'phase-title';
      title.textContent = `${meta.label} Phase`;
      const meaning = document.createElement('p');
      meaning.className = 'phase-meaning';
      meaning.textContent = meta.meaning;
      tStack.appendChild(title);
      tStack.appendChild(meaning);
      tGroup.appendChild(badge);
      tGroup.appendChild(tStack);
      const headRight = document.createElement('div');
      headRight.className = 'phase-card-head-right';
      const durPill = document.createElement('span');
      durPill.className = 'pill pill-muted';
      const chevron = document.createElement('span');
      chevron.className = 'settings-chevron collapse-chevron';
      chevron.setAttribute('aria-hidden', 'true');
      chevron.textContent = '▼';
      headRight.appendChild(durPill);
      headRight.appendChild(chevron);
      head.appendChild(tGroup);
      head.appendChild(headRight);
      card.appendChild(head);
      wireCollapseHeader(head, card, id);

      const content = document.createElement('div');
      content.className = 'section-content';

      // Compact live preview shown in Tabs / Collapsible modes
      const inlinePreview = document.createElement('div');
      inlinePreview.className = 'phase-inline-preview';
      const inlineClockEls = ClockView.createClockElements();
      inlinePreview.appendChild(inlineClockEls.stack);
      content.appendChild(inlinePreview);

      // Background color subsection
      const bgSection = document.createElement('div');
      bgSection.className = 'subsection';
      const bgTitle = document.createElement('p');
      bgTitle.className = 'subsection-title';
      bgTitle.textContent = 'Background Color';

      const bgControl = document.createElement('div');
      bgControl.className = 'color-control';
      const bgPickerWrap = document.createElement('label');
      bgPickerWrap.className = 'color-picker-wrap';
      bgPickerWrap.setAttribute('aria-label', `${meta.label} background color picker`);
      const bgPicker = document.createElement('input');
      bgPicker.type = 'color';
      bgPicker.className = 'color-picker-input';
      bgPickerWrap.appendChild(bgPicker);

      const bgHex = document.createElement('input');
      bgHex.type = 'text';
      bgHex.className = 'input hex-input advanced-only';
      bgHex.maxLength = 7;
      bgHex.spellcheck = false;
      bgHex.setAttribute('aria-label', `${meta.label} background HEX code`);

      const bgPresetsWrap = document.createElement('div');
      bgPresetsWrap.className = 'preset-row';
      const bgPresetBtns = meta.presets.map((hex) => {
        const dot = document.createElement('button');
        dot.type = 'button';
        dot.className = 'preset-dot';
        dot.style.backgroundColor = hex;
        dot.title = hex;
        dot.setAttribute('aria-label', `Set ${meta.label} background to ${hex}`);
        dot.addEventListener('click', () => {
          draftConfig.schedule.phases[id].backgroundColor = hex;
          bgPicker.value = hex;
          bgHex.value = hex;
          bgHex.classList.remove('is-invalid');
          onDraftChanged();
        });
        bgPresetsWrap.appendChild(dot);
        return { hex, el: dot };
      });

      bgPicker.addEventListener('input', () => {
        const norm = Schema.normalizeHex(bgPicker.value);
        if (norm) {
          draftConfig.schedule.phases[id].backgroundColor = norm;
          bgHex.value = norm;
          bgHex.classList.remove('is-invalid');
          onDraftChanged();
        }
      });

      bgHex.addEventListener('input', () => {
        const norm = Schema.normalizeHex(bgHex.value);
        if (norm) {
          draftConfig.schedule.phases[id].backgroundColor = norm;
          bgPicker.value = norm;
          bgHex.classList.remove('is-invalid');
          onDraftChanged();
        } else {
          bgHex.classList.add('is-invalid');
        }
      });
      bgHex.addEventListener('blur', () => {
        const norm = Schema.normalizeHex(bgHex.value);
        if (norm) {
          bgHex.value = norm;
          bgHex.classList.remove('is-invalid');
        } else {
          bgHex.value = draftConfig.schedule.phases[id].backgroundColor;
          bgHex.classList.remove('is-invalid');
        }
      });

      bgControl.appendChild(bgPickerWrap);
      bgControl.appendChild(bgHex);
      bgControl.appendChild(bgPresetsWrap);
      const bgBrightnessCtrl = createBgBrightnessControl(id, meta.label, () => draftConfig.schedule.phases[id]);

      bgSection.appendChild(bgTitle);
      bgSection.appendChild(bgControl);
      bgSection.appendChild(bgBrightnessCtrl.field);

      // Phase Duration stepper right inside Basics (synced with Schedule card)
      const pDurRow = document.createElement('div');
      pDurRow.className = 'phase-duration-row';
      const pDurLabelWrap = document.createElement('div');
      pDurLabelWrap.className = 'phase-duration-label';
      const pDurTitle = document.createElement('span');
      pDurTitle.className = 'toggle-label';
      pDurTitle.textContent = 'Duration';
      const pDurHuman = document.createElement('span');
      pDurHuman.className = 'toggle-desc';
      pDurLabelWrap.appendChild(pDurTitle);
      pDurLabelWrap.appendChild(pDurHuman);

      const pStepper = document.createElement('div');
      pStepper.className = 'stepper';
      const pMinusBtn = document.createElement('button');
      pMinusBtn.type = 'button';
      pMinusBtn.className = 'stepper-btn';
      pMinusBtn.textContent = '−5';
      pMinusBtn.setAttribute('aria-label', `Decrease ${meta.label} duration by 5 minutes`);

      const pDurInput = document.createElement('input');
      pDurInput.type = 'number';
      pDurInput.className = 'stepper-input';
      pDurInput.min = String(Schema.MIN_PHASE_MINUTES);
      pDurInput.max = String(Schema.MAX_PHASE_MINUTES);
      pDurInput.step = '1';
      pDurInput.inputMode = 'numeric';
      pDurInput.setAttribute('aria-label', `${meta.label} duration in minutes`);

      const pDurUnit = document.createElement('span');
      pDurUnit.className = 'stepper-unit';
      pDurUnit.textContent = 'm';

      const pPlusBtn = document.createElement('button');
      pPlusBtn.type = 'button';
      pPlusBtn.className = 'stepper-btn';
      pPlusBtn.textContent = '+5';
      pPlusBtn.setAttribute('aria-label', `Increase ${meta.label} duration by 5 minutes`);

      pMinusBtn.addEventListener('click', () => adjustDuration(id, -5));
      pPlusBtn.addEventListener('click', () => adjustDuration(id, 5));
      pDurInput.addEventListener('input', () => {
        const val = parseInt(pDurInput.value, 10);
        draftConfig.schedule.phases[id].durationMinutes = Number.isFinite(val) ? val : NaN;
        if (durationRefs[id] && durationRefs[id].input !== document.activeElement) {
          durationRefs[id].input.value = Number.isFinite(val) ? String(val) : '';
        }
        onDraftChanged();
      });

      pStepper.appendChild(pMinusBtn);
      pStepper.appendChild(pDurInput);
      pStepper.appendChild(pDurUnit);
      pStepper.appendChild(pPlusBtn);
      pDurRow.appendChild(pDurLabelWrap);
      pDurRow.appendChild(pStepper);
      bgSection.appendChild(pDurRow);
      content.appendChild(bgSection);

      // Clock Display subsection
      const clockSection = document.createElement('div');
      clockSection.className = 'subsection';
      const clockTitle = document.createElement('p');
      clockTitle.className = 'subsection-title';
      clockTitle.textContent = 'Clock Display';

      const enableRow = document.createElement('label');
      enableRow.className = 'toggle-row';
      enableRow.innerHTML = `
        <span class="toggle-text">
          <span class="toggle-label">Show clock</span>
          <span class="toggle-desc">Display digital time during ${meta.label}</span>
        </span>
        <span class="switch">
          <input type="checkbox" role="switch" id="clock-enabled-${id}">
          <span class="switch-track"></span>
        </span>
      `;
      const clockEnabled = enableRow.querySelector('input');

      const details = document.createElement('div');
      details.className = 'clock-details is-collapsed';
      details.id = `clock-details-${id}`;

      const moreBtn = document.createElement('button');
      moreBtn.type = 'button';
      moreBtn.className = 'btn-more-details';
      moreBtn.setAttribute('aria-expanded', 'false');
      moreBtn.setAttribute('aria-controls', details.id);
      const moreLabel = document.createElement('span');
      moreLabel.textContent = 'More details';
      const moreRight = document.createElement('span');
      moreRight.className = 'more-right';
      const moreSummary = document.createElement('span');
      moreSummary.className = 'more-summary';
      const moreChevron = document.createElement('span');
      moreChevron.className = 'settings-chevron';
      moreChevron.setAttribute('aria-hidden', 'true');
      moreChevron.textContent = '▼';
      moreRight.appendChild(moreSummary);
      moreRight.appendChild(moreChevron);
      moreBtn.appendChild(moreLabel);
      moreBtn.appendChild(moreRight);

      moreBtn.addEventListener('click', () => {
        const isOpen = moreBtn.getAttribute('aria-expanded') === 'true';
        moreBtn.setAttribute('aria-expanded', String(!isOpen));
        moreLabel.textContent = isOpen ? 'More details' : 'Hide details';
        details.classList.toggle('is-collapsed', isOpen);
      });

      // Clock text color
      const cColorField = document.createElement('div');
      cColorField.className = 'field';
      const cColorLabel = document.createElement('span');
      cColorLabel.className = 'field-label';
      cColorLabel.textContent = 'Clock text color';
      const cColorControl = document.createElement('div');
      cColorControl.className = 'color-control';
      const cPickerWrap = document.createElement('label');
      cPickerWrap.className = 'color-picker-wrap';
      cPickerWrap.setAttribute('aria-label', `${meta.label} clock text color picker`);
      const cPicker = document.createElement('input');
      cPicker.type = 'color';
      cPicker.className = 'color-picker-input';
      cPickerWrap.appendChild(cPicker);
      const cHex = document.createElement('input');
      cHex.type = 'text';
      cHex.className = 'input hex-input';
      cHex.maxLength = 7;
      cHex.spellcheck = false;
      cHex.setAttribute('aria-label', `${meta.label} clock text HEX code`);

      const cPresets = document.createElement('div');
      cPresets.className = 'preset-row';
      const cPresetBtns = CLOCK_PRESETS.map((hex) => {
        const dot = document.createElement('button');
        dot.type = 'button';
        dot.className = 'preset-dot';
        dot.style.backgroundColor = hex;
        dot.title = hex;
        dot.setAttribute('aria-label', `Set ${meta.label} clock color to ${hex}`);
        dot.addEventListener('click', () => {
          draftConfig.schedule.phases[id].clock.color = hex;
          cPicker.value = hex;
          cHex.value = hex;
          cHex.classList.remove('is-invalid');
          onDraftChanged();
        });
        cPresets.appendChild(dot);
        return { hex, el: dot };
      });

      cColorControl.appendChild(cPickerWrap);
      cColorControl.appendChild(cHex);
      cColorField.appendChild(cColorLabel);
      cColorField.appendChild(cColorControl);
      cColorField.appendChild(cPresets);

      // Clock opacity slider
      const opacityField = document.createElement('div');
      opacityField.className = 'field';
      const opacityLabel = document.createElement('label');
      opacityLabel.className = 'field-label';
      opacityLabel.htmlFor = `clock-opacity-${id}`;
      opacityLabel.textContent = 'Clock brightness';
      const sliderRow = document.createElement('div');
      sliderRow.className = 'slider-row';
      const opacitySlider = document.createElement('input');
      opacitySlider.type = 'range';
      opacitySlider.className = 'slider';
      opacitySlider.id = `clock-opacity-${id}`;
      opacitySlider.min = '10';
      opacitySlider.max = '100';
      opacitySlider.step = '1';
      const applyOpacityPct = (pct) => {
        draftConfig.schedule.phases[id].clock.opacity = Math.round(pct) / 100;
        onDraftChanged();
      };
      const { wrap: opacityValWrap, input: opacityVal } = createSliderValControl(
        opacitySlider,
        10,
        100,
        `${meta.label} clock brightness`,
        applyOpacityPct
      );
      sliderRow.appendChild(opacitySlider);
      sliderRow.appendChild(opacityValWrap);
      opacityField.appendChild(opacityLabel);
      opacityField.appendChild(sliderRow);

      // Clock size slider
      const sizeField = document.createElement('div');
      sizeField.className = 'field';
      const sizeLabel = document.createElement('label');
      sizeLabel.className = 'field-label';
      sizeLabel.htmlFor = `clock-size-${id}`;
      sizeLabel.textContent = 'Clock size';
      const sizeSliderRow = document.createElement('div');
      sizeSliderRow.className = 'slider-row';
      const sizeMinPct = Math.round(Schema.MIN_CLOCK_SCALE * 100);
      const sizeMaxPct = Math.round(Schema.MAX_CLOCK_SCALE * 100);
      const sizeSlider = document.createElement('input');
      sizeSlider.type = 'range';
      sizeSlider.className = 'slider';
      sizeSlider.id = `clock-size-${id}`;
      sizeSlider.min = String(sizeMinPct);
      sizeSlider.max = String(sizeMaxPct);
      sizeSlider.step = '1';
      const applySizePct = (pct) => {
        draftConfig.schedule.phases[id].clock.scale = Math.round(pct) / 100;
        onDraftChanged();
      };
      const { wrap: sizeValWrap, input: sizeVal } = createSliderValControl(
        sizeSlider,
        sizeMinPct,
        sizeMaxPct,
        `${meta.label} clock size`,
        applySizePct
      );
      sizeSliderRow.appendChild(sizeSlider);
      sizeSliderRow.appendChild(sizeValWrap);
      sizeField.appendChild(sizeLabel);
      sizeField.appendChild(sizeSliderRow);

      // Clock font selector
      const fontField = document.createElement('div');
      fontField.className = 'field';
      const fontLabel = document.createElement('label');
      fontLabel.className = 'field-label';
      fontLabel.htmlFor = `clock-font-${id}`;
      fontLabel.textContent = 'Clock font';
      const fontSelect = document.createElement('select');
      fontSelect.className = 'select';
      fontSelect.id = `clock-font-${id}`;
      for (const f of Schema.CLOCK_FONTS) {
        const opt = document.createElement('option');
        opt.value = f.id;
        opt.textContent = f.label;
        fontSelect.appendChild(opt);
      }
      fontField.appendChild(fontLabel);
      fontField.appendChild(fontSelect);

      // Clock style selector
      const styleField = document.createElement('div');
      styleField.className = 'field';
      const styleLabel = document.createElement('label');
      styleLabel.className = 'field-label';
      styleLabel.htmlFor = `clock-style-${id}`;
      styleLabel.textContent = 'Clock style';
      const styleSelect = document.createElement('select');
      styleSelect.className = 'select';
      styleSelect.id = `clock-style-${id}`;
      for (const s of Schema.CLOCK_STYLES) {
        const opt = document.createElement('option');
        opt.value = s.id;
        opt.textContent = s.label;
        styleSelect.appendChild(opt);
      }
      styleField.appendChild(styleLabel);
      styleField.appendChild(styleSelect);

      // Clock glow segmented control
      const glowField = document.createElement('div');
      glowField.className = 'field';
      const glowLabel = document.createElement('span');
      glowLabel.className = 'field-label';
      glowLabel.textContent = 'Clock glow';
      const glowGroup = document.createElement('div');
      glowGroup.className = 'segmented';
      glowGroup.setAttribute('role', 'group');
      glowGroup.setAttribute('aria-label', `${meta.label} clock glow`);
      const glowBtns = Schema.CLOCK_GLOWS.map((g) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'segmented-btn';
        btn.textContent = g.label;
        btn.dataset.glow = g.id;
        btn.addEventListener('click', () => {
          draftConfig.schedule.phases[id].clock.glow = g.id;
          onDraftChanged();
        });
        glowGroup.appendChild(btn);
        return { id: g.id, el: btn };
      });
      glowField.appendChild(glowLabel);
      glowField.appendChild(glowGroup);

      // Show seconds toggle
      const secRow = document.createElement('label');
      secRow.className = 'toggle-row';
      secRow.innerHTML = `
        <span class="toggle-text">
          <span class="toggle-label">Show seconds</span>
          <span class="toggle-desc">Include live seconds on the clock</span>
        </span>
        <span class="switch">
          <input type="checkbox" role="switch" id="clock-seconds-${id}">
          <span class="switch-track"></span>
        </span>
      `;
      const showSeconds = secRow.querySelector('input');

      const contrastHint = document.createElement('div');
      contrastHint.className = 'contrast-hint is-hidden';
      contrastHint.textContent = 'Low contrast — consider a darker or brighter clock color for easier reading.';

      clockEnabled.addEventListener('change', () => {
        draftConfig.schedule.phases[id].clock.enabled = clockEnabled.checked;
        onDraftChanged();
      });

      cPicker.addEventListener('input', () => {
        const norm = Schema.normalizeHex(cPicker.value);
        if (norm) {
          draftConfig.schedule.phases[id].clock.color = norm;
          cHex.value = norm;
          cHex.classList.remove('is-invalid');
          onDraftChanged();
        }
      });
      cHex.addEventListener('input', () => {
        const norm = Schema.normalizeHex(cHex.value);
        if (norm) {
          draftConfig.schedule.phases[id].clock.color = norm;
          cPicker.value = norm;
          cHex.classList.remove('is-invalid');
          onDraftChanged();
        } else {
          cHex.classList.add('is-invalid');
        }
      });
      cHex.addEventListener('blur', () => {
        const norm = Schema.normalizeHex(cHex.value);
        if (norm) {
          cHex.value = norm;
          cHex.classList.remove('is-invalid');
        } else {
          cHex.value = draftConfig.schedule.phases[id].clock.color;
          cHex.classList.remove('is-invalid');
        }
      });

      opacitySlider.addEventListener('input', () => {
        const pct = Number(opacitySlider.value);
        opacityVal.value = String(Math.round(pct));
        applyOpacityPct(pct);
      });

      sizeSlider.addEventListener('input', () => {
        const pct = Number(sizeSlider.value);
        sizeVal.value = String(Math.round(pct));
        applySizePct(pct);
      });

      fontSelect.addEventListener('change', () => {
        draftConfig.schedule.phases[id].clock.font = fontSelect.value;
        onDraftChanged();
      });

      styleSelect.addEventListener('change', () => {
        draftConfig.schedule.phases[id].clock.style = styleSelect.value;
        onDraftChanged();
      });

      showSeconds.addEventListener('change', () => {
        draftConfig.schedule.phases[id].clock.showSeconds = showSeconds.checked;
        onDraftChanged();
      });

      const clockFields = document.createElement('div');
      clockFields.className = 'clock-only-fields';
      clockFields.appendChild(cColorField);
      clockFields.appendChild(opacityField);
      clockFields.appendChild(sizeField);
      clockFields.appendChild(fontField);
      clockFields.appendChild(styleField);
      clockFields.appendChild(glowField);
      clockFields.appendChild(secRow);
      details.appendChild(clockFields);

      const iconRef = buildIconControls(
        id,
        meta.label,
        () => ensureIcon(draftConfig.schedule.phases[id], meta.defaultIconColor),
        meta.defaultIconColor
      );
      details.appendChild(iconRef.section);

      const fitRef = buildFitWarningBox(
        id,
        meta.label,
        () => draftConfig.schedule.phases[id],
        meta.defaultIconColor,
        () => {
          if (details.classList.contains('is-collapsed')) {
            moreBtn.click();
          }
          const el = document.getElementById(`icon-size-${id}`);
          if (el) {
            el.scrollIntoView({ behavior: 'smooth', block: 'center' });
            el.focus({ preventScroll: true });
          }
        }
      );

      clockSection.appendChild(clockTitle);
      clockSection.appendChild(fitRef.box);
      clockSection.appendChild(enableRow);
      clockSection.appendChild(moreBtn);
      clockSection.appendChild(details);
      clockSection.appendChild(contrastHint);
      content.appendChild(clockSection);
      card.appendChild(content);

      dom.phasesGrid.appendChild(card);

      phaseRefs[id] = {
        accent,
        badge,
        durPill,
        inlinePreview,
        inlineClockEls,
        pDurInput,
        pDurHuman,
        moreBtn,
        moreSummary,
        bgPickerWrap,
        bgPicker,
        bgHex,
        bgPresetBtns,
        bgBrightnessSlider: bgBrightnessCtrl.slider,
        bgBrightnessVal: bgBrightnessCtrl.val,
        clockEnabled,
        details,
        clockFields,
        iconRef,
        fitRef,
        cPickerWrap,
        cPicker,
        cHex,
        cPresetBtns,
        opacitySlider,
        opacityVal,
        sizeSlider,
        sizeVal,
        fontSelect,
        styleSelect,
        glowBtns,
        showSeconds,
        contrastHint
      };
    }

    buildBlackPanel();
  }

  function adjustDuration(phaseId, delta) {
    const phase = draftConfig.schedule.phases[phaseId];
    const current = Number.isFinite(phase.durationMinutes) ? phase.durationMinutes : Schema.PHASE_META[phaseId].defaultDuration;
    let next = current + delta;
    if (next < Schema.MIN_PHASE_MINUTES) next = Schema.MIN_PHASE_MINUTES;
    if (next > Schema.MAX_PHASE_MINUTES) next = Schema.MAX_PHASE_MINUTES;
    phase.durationMinutes = next;
    durationRefs[phaseId].input.value = String(next);
    if (phaseRefs[phaseId] && phaseRefs[phaseId].pDurInput) {
      phaseRefs[phaseId].pDurInput.value = String(next);
    }
    onDraftChanged();
  }

  function syncFormFromDraft() {
    dom.inputStartTime.value = draftConfig.schedule.startTime;
    populateTimezones(draftConfig.timezone);

    const trans = ensureTransition();
    if (dom.inputTransitionEnabled) {
      dom.inputTransitionEnabled.checked = Boolean(trans.enabled);
    }
    if (dom.inputTransitionMinutes) {
      dom.inputTransitionMinutes.value = Number.isFinite(Number(trans.durationMinutes))
        ? String(trans.durationMinutes)
        : String(Schema.DEFAULT_TRANSITION.durationMinutes);
      dom.inputTransitionMinutes.classList.remove('is-invalid');
    }

    const standby = ensureStandby();
    if (blackPanelRef) {
      blackPanelRef.bgPicker.value = standby.backgroundColor;
      blackPanelRef.bgHex.value = standby.backgroundColor;
      blackPanelRef.bgHex.classList.remove('is-invalid');
      const sbBgPct = getBgBrightnessPct(standby);
      blackPanelRef.bgBrightnessSlider.value = String(sbBgPct);
      syncSliderVal(blackPanelRef.bgBrightnessVal, sbBgPct);
      syncIconControls(blackPanelRef.iconRef, ensureIcon(standby, Schema.DEFAULT_STANDBY.defaultIconColor), Schema.DEFAULT_STANDBY.defaultIconColor);
      syncClockControls(blackPanelRef.clockRef, standby.clock);
    }

    for (const id of Schema.PHASE_IDS) {
      const p = draftConfig.schedule.phases[id];
      const dRef = durationRefs[id];
      const pRef = phaseRefs[id];

      dRef.input.value = Number.isFinite(p.durationMinutes) ? String(p.durationMinutes) : '';
      if (pRef.pDurInput) {
        pRef.pDurInput.value = Number.isFinite(p.durationMinutes) ? String(p.durationMinutes) : '';
      }
      pRef.bgPicker.value = p.backgroundColor;
      pRef.bgHex.value = p.backgroundColor;
      pRef.bgHex.classList.remove('is-invalid');
      const bgPct = getBgBrightnessPct(p);
      pRef.bgBrightnessSlider.value = String(bgPct);
      syncSliderVal(pRef.bgBrightnessVal, bgPct);

      pRef.clockEnabled.checked = Boolean(p.clock.enabled);
      pRef.cPicker.value = p.clock.color;
      pRef.cHex.value = p.clock.color;
      pRef.cHex.classList.remove('is-invalid');

      const pct = Math.round(p.clock.opacity * 100);
      pRef.opacitySlider.value = String(pct);
      syncSliderVal(pRef.opacityVal, pct);

      const sizePct = Math.round((Number(p.clock.scale) || 1) * 100);
      pRef.sizeSlider.value = String(sizePct);
      syncSliderVal(pRef.sizeVal, sizePct);
      pRef.fontSelect.value = p.clock.font || 'rounded';
      pRef.styleSelect.value = p.clock.style || 'solid';
      pRef.showSeconds.checked = Boolean(p.clock.showSeconds);
      const pMeta = Schema.PHASE_META[id];
      syncIconControls(pRef.iconRef, ensureIcon(p, pMeta.defaultIconColor), pMeta.defaultIconColor);
    }

    refreshLiveVisuals();
  }

  function isDirty() {
    return Schema.computeSignature(draftConfig) !== Schema.computeSignature(savedConfig);
  }

  function chooseReadableText(bgHex) {
    const whiteRatio = Schema.contrastRatio('#FFFFFF', bgHex);
    const darkRatio = Schema.contrastRatio('#0F172A', bgHex);
    return whiteRatio >= darkRatio ? '#FFFFFF' : '#0F172A';
  }

  function buildSegmentGradient(seg, nextSeg, trans) {
    const fromHex = getEffectiveBg(seg.phase);
    if (!trans || !trans.enabled || !nextSeg || seg.phaseId === 'green') {
      return fromHex;
    }
    const durMs = Math.max(1, seg.durationMinutes * 60000);
    const stops = [];
    for (let i = 0; i <= 10; i += 1) {
      const pct = i * 10;
      const elapsed = durMs * (i / 10);
      const b = Schedule.resolveSegmentBackground(seg.phase, nextSeg.phase, elapsed, durMs, trans);
      stops.push(`${b.colorHex} ${pct}%`);
    }
    return `linear-gradient(to right, ${stops.join(', ')})`;
  }

  function refreshTransitionUi() {
    const trans = ensureTransition();
    const enabled = Boolean(trans.enabled);
    const mode = trans.mode === 'minutes' ? 'minutes' : 'continuous';
    const mins = Number(trans.durationMinutes);
    const isDurValid = Number.isInteger(mins) && mins >= Schema.MIN_PHASE_MINUTES && mins <= Schema.MAX_PHASE_MINUTES;

    if (dom.inputTransitionEnabled) dom.inputTransitionEnabled.checked = enabled;
    if (dom.transitionControls) dom.transitionControls.classList.toggle('is-hidden', !enabled);
    dom.transModeBtns.forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.transMode === mode);
    });
    if (dom.transitionDurationField) {
      dom.transitionDurationField.classList.toggle('is-hidden', mode !== 'minutes');
    }
    if (dom.inputTransitionMinutes) {
      dom.inputTransitionMinutes.classList.toggle('is-invalid', enabled && mode === 'minutes' && !isDurValid);
      if (document.activeElement !== dom.inputTransitionMinutes) {
        dom.inputTransitionMinutes.value = Number.isFinite(mins) ? String(mins) : '';
      }
    }
    if (dom.transitionModeNote) {
      if (!enabled) {
        dom.transitionModeNote.textContent = 'Colors change at each phase boundary. Green → Black flips instantly.';
      } else if (mode === 'continuous') {
        dom.transitionModeNote.textContent = 'Gradually blends across the whole Red → Yellow and Yellow → Green phase (leaning toward the current color). Green → Black flips instantly.';
      } else {
        const label = isDurValid ? Schedule.formatDuration(mins) : 'your chosen duration';
        dom.transitionModeNote.textContent = `Stays solid until the final ${label} of Red and Yellow, then eases into the next color (capped at phase length). Green → Black flips instantly.`;
      }
    }
  }

  function refreshTimeline() {
    refreshTransitionUi();
    const trans = ensureTransition();
    const nowMs = Date.now();
    const tz = Schema.isValidTimeZone(draftConfig.timezone) ? draftConfig.timezone : Schema.detectTimeZone();
    dom.startTimeEcho.textContent = Schedule.formatStartTime12h(draftConfig.schedule.startTime);
    dom.timezoneNowEcho.textContent = `Now ${Schedule.formatTimeShort(nowMs, tz)}`;

    const safeConfig = Schema.clone(draftConfig);
    let total = 0;
    for (const id of Schema.PHASE_IDS) {
      const rawDur = safeConfig.schedule.phases[id].durationMinutes;
      const clamped = Number.isInteger(rawDur) && rawDur >= 1 ? Math.min(rawDur, 1440) : 1;
      safeConfig.schedule.phases[id].durationMinutes = clamped;
      total += Number.isFinite(rawDur) ? Math.max(0, rawDur) : 0;
    }

    dom.totalDurationPill.textContent = `${Schedule.formatStartTime12h(draftConfig.schedule.startTime)} · ${Schedule.formatDuration(total)}`;
    dom.totalDurationPill.className = total > Schema.MAX_CYCLE_MINUTES ? 'pill pill-err' : 'pill pill-muted';

    const timeline = Schedule.getTodayTimeline(safeConfig, nowMs);

    dom.timelineBar.innerHTML = '';
    dom.timelineLegend.innerHTML = '';

    for (let idx = 0; idx < timeline.segments.length; idx += 1) {
      const seg = timeline.segments[idx];
      const nextSeg = idx < timeline.segments.length - 1 ? timeline.segments[idx + 1] : null;
      const actualDur = draftConfig.schedule.phases[seg.phaseId].durationMinutes;
      const barSeg = document.createElement('div');
      barSeg.className = 'timeline-seg';
      barSeg.style.flexGrow = String(Math.max(1, seg.durationMinutes));
      const effectiveSegBg = getEffectiveBg(seg.phase);
      barSeg.style.background = buildSegmentGradient(seg, nextSeg, trans);
      barSeg.style.color = chooseReadableText(effectiveSegBg);

      const n = document.createElement('span');
      n.className = 'timeline-seg-name';
      n.textContent = seg.phase.label;
      const d = document.createElement('span');
      d.className = 'timeline-seg-dur';
      d.textContent = Number.isFinite(actualDur) && actualDur >= 1 ? Schedule.formatDuration(actualDur) : '—';
      barSeg.appendChild(n);
      barSeg.appendChild(d);
      dom.timelineBar.appendChild(barSeg);

      const leg = document.createElement('div');
      leg.className = 'timeline-leg';
      const legLeft = document.createElement('div');
      legLeft.className = 'timeline-leg-left';
      const dot = document.createElement('span');
      dot.className = 'swatch-dot';
      dot.style.backgroundColor = getEffectiveBg(seg.phase);
      const nameSpan = document.createElement('span');
      nameSpan.textContent = seg.phase.label;
      legLeft.appendChild(dot);
      legLeft.appendChild(nameSpan);

      const timeSpan = document.createElement('span');
      timeSpan.className = 'timeline-leg-time';
      const startSuffix = seg.startsNextDay ? ' (+1d)' : '';
      const endSuffix = seg.endsNextDay ? ' (+1d)' : '';
      timeSpan.textContent = `${seg.startLabel}${startSuffix} – ${seg.endLabel}${endSuffix}`;

      leg.appendChild(legLeft);
      leg.appendChild(timeSpan);
      dom.timelineLegend.appendChild(leg);
    }

    const lastPhase = timeline.segments[timeline.segments.length - 1].phase;
    const standby = ensureStandby();
    const sbClock = standby.clock || Schema.DEFAULT_STANDBY.clock;
    const sbClockNote = sbClock.enabled
      ? `with clock ${Math.round(sbClock.opacity * 100)}%${sbClock.glow && sbClock.glow !== 'none' ? ' · glow' : ''}`
      : 'no clock';
    if (total > Schema.MAX_CYCLE_MINUTES) {
      dom.timelineNote.textContent = `Total duration exceeds 24 hours (${total} min). Reduce one or more phases to fit inside a daily cycle.`;
    } else if (timeline.remainsInFinalPhaseUntilNextStart) {
      if (standby.mode === 'color') {
        const sbEff = getEffectiveBg(standby);
        const sbBgPct = getBgBrightnessPct(standby);
        const bgDesc = sbEff.toUpperCase() === '#000000'
          ? 'pitch black'
          : (currentMode === 'simple'
              ? (sbBgPct < 100 ? `your dimmed color (${sbBgPct}%)` : 'your chosen dark color')
              : `custom color ${sbEff}${sbBgPct < 100 ? ` (${sbBgPct}%)` : ''}`);
        dom.timelineNote.textContent = `After ${timeline.finalHoldStartLabel}, the display switches to ${bgDesc} (${sbClockNote}) until the next ${timeline.nextStartLabel} cycle.`;
      } else {
        dom.timelineNote.textContent = `After ${timeline.finalHoldStartLabel}, the display stays on ${lastPhase.label} until the next ${timeline.nextStartLabel} cycle.`;
      }
    } else {
      dom.timelineNote.textContent = `This cycle spans a full 24 hours, restarting immediately at ${timeline.nextStartLabel}.`;
    }

    // Update 4th Black Panel & preview summary
    const isStandbyColor = standby.mode === 'color';
    const remainingMins = Math.max(0, Schema.MAX_CYCLE_MINUTES - total);
    if (dom.summaryPreview) {
      dom.summaryPreview.textContent = '4 panels';
    }
    const sbBgEff = getEffectiveBg(standby);
    const sbBgPct = getBgBrightnessPct(standby);
    const lastBgEff = getEffectiveBg(lastPhase);
    const sbIcon = ensureIcon(standby, Schema.DEFAULT_STANDBY.defaultIconColor);
    const lastIcon = ensureIcon(lastPhase, Schema.PHASE_META[lastPhase.id].defaultIconColor);
    if (blackPreviewRef) {
      const previewBg = isStandbyColor ? sbBgEff : lastBgEff;
      const previewClock = isStandbyColor ? sbClock : lastPhase.clock;
      const previewIcon = isStandbyColor ? sbIcon : lastIcon;
      blackPreviewRef.screen.style.backgroundColor = previewBg;
      ClockView.applyIconState(blackPreviewRef.clockEls, previewIcon, Boolean(previewClock.enabled));
      blackPreviewRef.clockEls.wrapper.classList.toggle('has-seconds', Boolean(previewClock.enabled && previewClock.showSeconds));
      ClockView.applyClockState(blackPreviewRef.clockEls, previewClock, nowMs, tz);
      blackPreviewRef.durText.textContent = remainingMins > 0 ? Schedule.formatDuration(remainingMins) : 'Off';
      if (!isStandbyColor) {
        blackPreviewRef.clockMeta.textContent = `Stays ${lastPhase.label}`;
      } else {
        const metaBits = [];
        if (sbBgPct < 100 && standby.backgroundColor.toUpperCase() !== '#000000') metaBits.push(`Bg ${sbBgPct}%`);
        if (sbClock.enabled) {
          metaBits.push(`Clock ${Math.round(sbClock.opacity * 100)}%`);
          if (sbClock.showSeconds) metaBits.push('sec');
          if (sbClock.glow && sbClock.glow !== 'none') metaBits.push('glow');
        } else {
          metaBits.push('No clock');
        }
        if (sbIcon.type !== 'none') metaBits.push(sbIcon.type);
        blackPreviewRef.clockMeta.textContent = metaBits.join(' · ');
      }
    }
    if (blackPanelRef) {
      const panelColor = isStandbyColor ? sbBgEff : lastBgEff;
      blackPanelRef.card.classList.toggle('is-standby-off', !isStandbyColor);
      blackPanelRef.accent.style.backgroundColor = panelColor;
      blackPanelRef.badge.style.backgroundColor = panelColor;
      if (dom.tabDots.black) dom.tabDots.black.style.backgroundColor = panelColor;
      blackPanelRef.btnBlackOn.classList.toggle('is-active', isStandbyColor);
      blackPanelRef.btnStayLast.textContent = `Stay on ${lastPhase.label}`;
      blackPanelRef.btnStayLast.classList.toggle('is-active', !isStandbyColor);
      blackPanelRef.modeBody.classList.toggle('is-hidden', !isStandbyColor);
      blackPanelRef.inlinePreview.style.backgroundColor = panelColor;
      const inlineClk = isStandbyColor ? sbClock : lastPhase.clock;
      const inlineIcon = isStandbyColor ? sbIcon : lastIcon;
      ClockView.applyIconState(blackPanelRef.inlineClockEls, inlineIcon, Boolean(inlineClk.enabled));
      blackPanelRef.inlineClockEls.wrapper.classList.toggle('has-seconds', Boolean(inlineClk.enabled && inlineClk.showSeconds));
      ClockView.applyClockState(blackPanelRef.inlineClockEls, inlineClk, nowMs, tz);
      blackPanelRef.durPill.textContent = isStandbyColor
        ? `${remainingMins > 0 ? Schedule.formatDuration(remainingMins) : '0m'} · ${sbClock.enabled ? `Clock ${Math.round(sbClock.opacity * 100)}%` : 'No clock'}${sbIcon.type !== 'none' ? ` · ${sbIcon.type === 'hand' ? 'Hand' : 'Walk'}` : ''}`
        : `Off (${lastPhase.label})`;
      blackPanelRef.bgPickerWrap.style.backgroundColor = sbBgEff;
      syncSliderVal(blackPanelRef.bgBrightnessVal, sbBgPct);
      blackPanelRef.bgPresetBtns.forEach(({ hex, el }) => {
        el.classList.toggle('is-active', hex.toUpperCase() === standby.backgroundColor.toUpperCase());
      });
      refreshIconControlsVisual(blackPanelRef.iconRef, sbIcon, Schema.DEFAULT_STANDBY.defaultIconColor);
      refreshClockControlsVisual(blackPanelRef.clockRef, sbClock, sbBgEff, sbIcon);
      if (isStandbyColor) {
        refreshFitWarningBox(blackPanelRef.fitRef, standby, Schema.DEFAULT_STANDBY.defaultIconColor, blackPanelRef.durPill);
      } else if (blackPanelRef.fitRef) {
        blackPanelRef.fitRef.box.classList.add('is-hidden');
        blackPanelRef.durPill.classList.remove('pill-fit-warn');
      }
    }
  }

  function refreshLivePreviewsAndCards() {
    const nowMs = Date.now();
    const tz = Schema.isValidTimeZone(draftConfig.timezone) ? draftConfig.timezone : Schema.detectTimeZone();

    for (const id of Schema.PHASE_IDS) {
      const p = draftConfig.schedule.phases[id];
      const pr = previewRefs[id];
      const dr = durationRefs[id];
      const cr = phaseRefs[id];

      // Preview card (shows exact dimmed background color!)
      const effectiveBg = getEffectiveBg(p);
      const bgPct = getBgBrightnessPct(p);
      const pMeta = Schema.PHASE_META[id];
      const pIcon = ensureIcon(p, pMeta.defaultIconColor);
      pr.screen.style.backgroundColor = effectiveBg;
      ClockView.applyIconState(pr.clockEls, pIcon, Boolean(p.clock.enabled));
      pr.clockEls.wrapper.classList.toggle('has-seconds', Boolean(p.clock.enabled && p.clock.showSeconds));
      ClockView.applyClockState(pr.clockEls, p.clock, nowMs, tz);
      pr.durText.textContent = Number.isFinite(p.durationMinutes) && p.durationMinutes >= 1
        ? Schedule.formatDuration(p.durationMinutes)
        : '—';
      const metaBits = [];
      if (bgPct < 100) metaBits.push(`Bg ${bgPct}%`);
      if (p.clock.enabled) {
        metaBits.push(`Clock ${Math.round(p.clock.opacity * 100)}%`);
        if (p.clock.showSeconds) metaBits.push('sec');
        if (p.clock.glow && p.clock.glow !== 'none') metaBits.push('glow');
      } else {
        metaBits.push('No clock');
      }
      if (pIcon.type !== 'none') metaBits.push(pIcon.type);
      pr.clockMeta.textContent = metaBits.join(' · ');

      // Duration row (Schedule card + Phase card Basics)
      dr.dot.style.backgroundColor = effectiveBg;
      const isDurValid = Number.isInteger(p.durationMinutes) && p.durationMinutes >= Schema.MIN_PHASE_MINUTES && p.durationMinutes <= Schema.MAX_PHASE_MINUTES;
      dr.input.classList.toggle('is-invalid', !isDurValid);
      dr.human.textContent = isDurValid ? Schedule.formatDuration(p.durationMinutes) : 'Enter 1–1440 min';
      if (cr.pDurInput) {
        cr.pDurInput.classList.toggle('is-invalid', !isDurValid);
        if (document.activeElement !== cr.pDurInput) {
          cr.pDurInput.value = Number.isFinite(p.durationMinutes) ? String(p.durationMinutes) : '';
        }
      }
      if (document.activeElement !== dr.input) {
        dr.input.value = Number.isFinite(p.durationMinutes) ? String(p.durationMinutes) : '';
      }
      if (cr.pDurHuman) {
        cr.pDurHuman.textContent = isDurValid ? Schedule.formatDuration(p.durationMinutes) : 'Enter 1–1440 min';
      }

      // Phase card styling & inline preview
      cr.accent.style.backgroundColor = effectiveBg;
      cr.badge.style.backgroundColor = effectiveBg;
      if (dom.tabDots[id]) dom.tabDots[id].style.backgroundColor = effectiveBg;
      cr.inlinePreview.style.backgroundColor = effectiveBg;
      ClockView.applyIconState(cr.inlineClockEls, pIcon, Boolean(p.clock.enabled));
      cr.inlineClockEls.wrapper.classList.toggle('has-seconds', Boolean(p.clock.enabled && p.clock.showSeconds));
      ClockView.applyClockState(cr.inlineClockEls, p.clock, nowMs, tz);
      cr.durPill.textContent = isDurValid
        ? `${Schedule.formatDuration(p.durationMinutes)}${bgPct < 100 ? ` · Bg ${bgPct}%` : ''} · ${p.clock.enabled ? `Clock ${Math.round(p.clock.opacity * 100)}%` : 'No clock'}${pIcon.type !== 'none' ? ` · ${pIcon.type === 'hand' ? 'Hand' : 'Walk'}` : ''}`
        : 'Invalid';
      cr.bgPickerWrap.style.backgroundColor = effectiveBg;
      syncSliderVal(cr.bgBrightnessVal, bgPct);
      cr.cPickerWrap.style.backgroundColor = p.clock.color;

      cr.bgPresetBtns.forEach(({ hex, el }) => {
        el.classList.toggle('is-active', hex.toUpperCase() === p.backgroundColor.toUpperCase());
      });
      cr.cPresetBtns.forEach(({ hex, el }) => {
        el.classList.toggle('is-active', hex.toUpperCase() === p.clock.color.toUpperCase());
      });

      cr.clockFields.classList.toggle('is-disabled', !p.clock.enabled);
      syncSliderVal(cr.opacityVal, Math.round(p.clock.opacity * 100));
      syncSliderVal(cr.sizeVal, Math.round((Number(p.clock.scale) || 1) * 100));
      refreshIconControlsVisual(cr.iconRef, pIcon, pMeta.defaultIconColor);
      refreshFitWarningBox(cr.fitRef, p, pMeta.defaultIconColor, cr.durPill);
      if (cr.moreSummary) {
        cr.moreSummary.textContent = buildClockSummary(p.clock, pIcon);
      }
      cr.glowBtns.forEach(({ id: glowId, el }) => {
        el.classList.toggle('is-active', glowId === (p.clock.glow || 'none'));
      });

      // Helpful contrast warning only when clock is enabled and blended text is faint against dimmed bg.
      if (p.clock.enabled) {
        const blended = Schema.blendOverHex(p.clock.color, p.clock.opacity, effectiveBg);
        const ratio = Schema.contrastRatio(blended, effectiveBg);
        cr.contrastHint.classList.toggle('is-hidden', ratio >= 2.1);
      } else {
        cr.contrastHint.classList.add('is-hidden');
      }
    }
  }

  function refreshSaveUi() {
    const validation = Schema.validateConfig(draftConfig);
    const fitIssues = getLayoutFitIssues();
    const dirty = isDirty();
    const readOnly = syncTarget.mode === 'sheet-csv';

    if (!validation.valid && dirty) {
      dom.errorBanner.classList.remove('is-hidden');
      dom.errorBannerTitle.textContent = 'Check your settings';
      dom.errorBannerBody.textContent = validation.errors[0];
    } else if (fitIssues.length > 0) {
      dom.errorBanner.classList.remove('is-hidden');
      dom.errorBannerTitle.textContent = 'Resolve icon & clock fit before saving';
      const names = fitIssues.map((i) => i.label).join(', ');
      dom.errorBannerBody.textContent = `${names}: Icon and clock are too large to fit together cleanly on a phone screen. Open ${fitIssues.length === 1 ? 'that card' : 'those cards'} to scale them together, turn one off, or adjust their sizes.`;
    } else if (lastSaveError) {
      dom.errorBanner.classList.remove('is-hidden');
      dom.errorBannerTitle.textContent = 'Could not save changes';
      dom.errorBannerBody.textContent = lastSaveError;
    } else {
      dom.errorBanner.classList.add('is-hidden');
    }

    // Header pill
    if (isSaving) {
      dom.headerStatePill.className = 'pill pill-muted';
      dom.headerStatePill.textContent = 'Saving…';
    } else if (fitIssues.length > 0) {
      dom.headerStatePill.className = 'pill pill-err';
      dom.headerStatePill.textContent = 'Fix fit';
    } else if (dirty) {
      dom.headerStatePill.className = 'pill pill-warn';
      dom.headerStatePill.textContent = 'Unsaved changes';
    } else {
      dom.headerStatePill.className = 'pill pill-ok';
      dom.headerStatePill.textContent = 'Saved';
    }

    // Bottom bar status
    dom.saveStatus.className = 'save-status';
    if (isSaving) {
      dom.saveStatusText.textContent = 'Saving changes…';
    } else if (lastSaveError) {
      dom.saveStatus.classList.add('is-error');
      dom.saveStatusText.textContent = 'Save failed';
    } else if (!validation.valid) {
      dom.saveStatus.classList.add('is-error');
      dom.saveStatusText.textContent = 'Fix invalid settings';
    } else if (fitIssues.length > 0) {
      dom.saveStatus.classList.add('is-error');
      dom.saveStatusText.textContent = 'Fix icon & clock fit';
    } else if (dirty) {
      dom.saveStatus.classList.add('is-dirty');
      dom.saveStatusText.textContent = 'Unsaved changes';
    } else if (lastSavedTimeStr) {
      dom.saveStatus.classList.add('is-saved');
      dom.saveStatusText.textContent = `Saved at ${lastSavedTimeStr}`;
    } else {
      dom.saveStatusText.textContent = 'All changes saved';
    }

    dom.btnDiscard.style.display = dirty && !isSaving ? 'inline-flex' : 'none';
    dom.applySpinner.classList.toggle('is-hidden', !isSaving);
    dom.applyLabel.textContent = isSaving ? 'Saving…' : 'Apply Changes';
    dom.btnApply.disabled = isSaving || !dirty || !validation.valid || fitIssues.length > 0 || readOnly;
    if (readOnly) {
      dom.btnApply.title = 'Read-only spreadsheet connection — configure Apps Script URL to save remotely.';
    } else {
      dom.btnApply.title = '';
    }
  }

  function refreshLiveVisuals() {
    refreshTimeline();
    refreshLivePreviewsAndCards();
    refreshSaveUi();
  }

  function onDraftChanged() {
    lastSaveError = '';
    refreshLiveVisuals();
  }

  function refreshConnectionUi() {
    syncTarget = Sync.getSyncTarget();
    const displayUrl = Sync.buildDisplayUrl(window.location.href, syncTarget);
    dom.openDisplayLink.href = displayUrl;
    if (dom.previewDisplayLink) dom.previewDisplayLink.href = displayUrl;
    if (dom.syncDisplayUrlLink) {
      dom.syncDisplayUrlLink.href = displayUrl;
      dom.syncDisplayUrlLink.textContent = displayUrl;
    }

    let pillText = 'Local Mode';
    let pillClass = 'pill pill-muted';
    if (syncTarget.mode === 'apps-script') {
      pillText = currentMode === 'advanced' ? 'Google Sheet' : 'Synced';
      pillClass = 'pill pill-ok';
    } else if (syncTarget.mode === 'sheet-csv') {
      pillText = currentMode === 'advanced' ? 'Read-only Sheet' : 'View only';
      pillClass = 'pill pill-warn';
    }

    dom.headerModePill.className = pillClass;
    dom.headerModePill.textContent = pillText;
    dom.syncCardPill.className = pillClass;
    dom.syncCardPill.textContent = pillText;
    dom.localModeBanner.classList.toggle('is-hidden', syncTarget.mode !== 'local');

    dom.inputEndpointUrl.value = syncTarget.endpointUrl || '';
    dom.inputReadonlyUrl.value =
      syncTarget.readUrl && syncTarget.readUrl !== syncTarget.endpointUrl
        ? syncTarget.readUrl
        : '';

    const rev = savedConfig.revision || 0;
    const updatedLabel = savedConfig.updatedAt
      ? new Date(savedConfig.updatedAt).toLocaleString()
      : 'Not saved remotely yet';
    dom.syncMetaInfo.textContent = `Source: ${syncTarget.source} · Revision: ${rev} · Last updated: ${updatedLabel}`;
    refreshSaveUi();
  }

  function showSyncFeedback(kind, message) {
    dom.syncFeedback.className = `inline-feedback is-${kind}`;
    dom.syncFeedback.textContent = message;
  }

  function clearSyncFeedback() {
    dom.syncFeedback.className = 'inline-feedback is-hidden';
    dom.syncFeedback.textContent = '';
  }

  async function loadConfigFromSource(replaceDraft = true) {
    const res = await Sync.fetchRemoteConfig(syncTarget);
    if (res.ok && res.config) {
      savedConfig = res.config;
      baseRevision = Number(res.config.revision) || 0;
      if (replaceDraft) {
        draftConfig = Schema.clone(savedConfig);
        syncFormFromDraft();
      }
      lastSaveError = '';
      dom.conflictBanner.classList.add('is-hidden');
      conflictLatest = null;
      refreshConnectionUi();
      return { ok: true };
    }

    // Fall back to cached or default config without losing usability.
    const cached = Sync.loadCachedDisplayConfig(syncTarget);
    if (cached && replaceDraft) {
      savedConfig = cached;
      baseRevision = Number(cached.revision) || 0;
      draftConfig = Schema.clone(savedConfig);
      syncFormFromDraft();
    }
    lastSaveError = res.message || 'Could not load current configuration from the spreadsheet.';
    refreshConnectionUi();
    return { ok: false, message: lastSaveError };
  }

  async function applyChanges(forceOverwrite = false) {
    const validation = Schema.validateConfig(draftConfig);
    if (!validation.valid) {
      lastSaveError = validation.errors[0];
      refreshSaveUi();
      return;
    }
    const fitIssues = getLayoutFitIssues();
    if (fitIssues.length > 0) {
      refreshSaveUi();
      return;
    }

    isSaving = true;
    lastSaveError = '';
    dom.conflictBanner.classList.add('is-hidden');
    refreshSaveUi();

    const result = await Sync.saveRemoteConfig(validation.config, {
      target: syncTarget,
      expectedRevision: forceOverwrite ? undefined : baseRevision,
      force: forceOverwrite
    });

    isSaving = false;

    if (result.ok && result.config) {
      savedConfig = result.config;
      draftConfig = Schema.clone(result.config);
      baseRevision = Number(result.config.revision) || 0;
      conflictLatest = null;
      lastSavedTimeStr = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
      syncFormFromDraft();
      refreshConnectionUi();
      return;
    }

    if (result.error === 'conflict') {
      conflictLatest = result.latest || null;
      dom.conflictBanner.classList.remove('is-hidden');
      dom.conflictBannerBody.textContent = conflictLatest
        ? `Another device saved revision ${conflictLatest.revision}. Load the latest settings or overwrite with yours.`
        : 'Another device saved newer settings while you were editing.';
      refreshSaveUi();
      return;
    }

    if (result.error === 'outdated-backend' && Number.isFinite(result.latestRevision)) {
      baseRevision = Number(result.latestRevision);
    }

    lastSaveError = result.message || 'Saving failed. Please try again.';
    refreshSaveUi();
  }

  function schedulePreviewClockTick() {
    if (previewTickTimer !== null) {
      clearTimeout(previewTickTimer);
      previewTickTimer = null;
    }
    const nowMs = Date.now();
    const tz = Schema.isValidTimeZone(draftConfig.timezone) ? draftConfig.timezone : Schema.detectTimeZone();
    let needsSeconds = false;

    for (const id of Schema.PHASE_IDS) {
      const p = draftConfig.schedule.phases[id];
      const pr = previewRefs[id];
      const cr = phaseRefs[id];
      if (p.clock.enabled && p.clock.showSeconds) needsSeconds = true;
      ClockView.applyClockState(pr.clockEls, p.clock, nowMs, tz);
      if (cr && cr.inlineClockEls) {
        ClockView.applyClockState(cr.inlineClockEls, p.clock, nowMs, tz);
      }
    }

    const sb = ensureStandby();
    const lastPhaseObj = draftConfig.schedule.phases[Schema.PHASE_IDS[Schema.PHASE_IDS.length - 1]];
    const blackClockObj = sb.mode === 'color' ? sb.clock : lastPhaseObj.clock;
    if (blackClockObj && blackClockObj.enabled) {
      if (blackClockObj.showSeconds) needsSeconds = true;
      if (blackPreviewRef) {
        ClockView.applyClockState(blackPreviewRef.clockEls, blackClockObj, nowMs, tz);
      }
      if (blackPanelRef) {
        ClockView.applyClockState(blackPanelRef.inlineClockEls, blackClockObj, nowMs, tz);
      }
    }

    if (demo.open && demo.activeIndex >= 0) {
      const seg = demo.segments[demo.activeIndex];
      if (seg) {
        if (seg.phase.clock.enabled && seg.phase.clock.showSeconds) needsSeconds = true;
        ClockView.applyClockState(demoClockEls, seg.phase.clock, nowMs, tz);
      }
    }

    dom.timezoneNowEcho.textContent = `Now ${Schedule.formatTimeShort(nowMs, tz)}`;

    const delay = needsSeconds ? (1000 - (nowMs % 1000) + 20) : (60000 - (nowMs % 60000) + 50);
    previewTickTimer = setTimeout(schedulePreviewClockTick, delay);
  }

  // Transition Demo (completely isolated from saved config and live display)
  function buildDemoSegments() {
    const ordered = Schema.getOrderedPhases(draftConfig).map((p) => Schema.clone(p));
    // Scale proportionally to user durations inside a ~16s demo, with 3.0s–8.0s bounds per phase.
    const targetTotalMs = 16000;
    const minMs = 3000;
    const maxMs = 8000;
    const rawTotalMin = ordered.reduce((sum, p) => sum + Math.max(1, Number(p.durationMinutes) || 1), 0);

    const rawDurs = ordered.map((p) => {
      const weight = Math.max(1, Number(p.durationMinutes) || 1) / rawTotalMin;
      return Math.max(minMs, Math.min(maxMs, Math.round(weight * targetTotalMs)));
    });

    let cursor = 0;
    const segments = ordered.map((phase, idx) => {
      const durMs = rawDurs[idx];
      const seg = {
        index: idx,
        phase,
        startMs: cursor,
        endMs: cursor + durMs,
        durationMs: durMs
      };
      cursor += durMs;
      return seg;
    });

    return { segments, totalDemoMs: cursor };
  }

  function applyDemoPhase(index, instant) {
    const seg = demo.segments[index];
    if (!seg) return;
    const tz = Schema.isValidTimeZone(draftConfig.timezone) ? draftConfig.timezone : Schema.detectTimeZone();
    if (instant) {
      dom.demoOverlay.classList.add('no-transition');
    }
    dom.demoOverlay.style.backgroundColor = getEffectiveBg(seg.phase);
    const demoIcon = ensureIcon(seg.phase, (Schema.PHASE_META[seg.phase.id] && Schema.PHASE_META[seg.phase.id].defaultIconColor) || '#FFFFFF');
    ClockView.applyIconState(demoClockEls, demoIcon, Boolean(seg.phase.clock.enabled));
    demoClockEls.wrapper.classList.toggle('has-seconds', Boolean(seg.phase.clock.enabled && seg.phase.clock.showSeconds));
    ClockView.applyClockState(demoClockEls, seg.phase.clock, Date.now(), tz);
    requestAnimationFrame(() => ClockView.fitClockToContainer(demoClockEls));
    if (instant) {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          dom.demoOverlay.classList.remove('no-transition');
        });
      });
    }
    const secLabel = (seg.durationMs / 1000).toFixed(1).replace(/\.0$/, '');
    dom.demoPhaseLabel.textContent = `${seg.phase.label} Phase`;
    dom.demoTimingLabel.textContent = `${Schedule.formatDuration(seg.phase.durationMinutes)} → ${secLabel}s demo`;
    demo.activeIndex = index;
  }

  function updateDemoProgress() {
    for (let i = 0; i < demo.segments.length; i += 1) {
      const seg = demo.segments[i];
      let pct = 0;
      if (demo.elapsedMs >= seg.endMs) {
        pct = 100;
      } else if (demo.elapsedMs > seg.startMs) {
        pct = ((demo.elapsedMs - seg.startMs) / seg.durationMs) * 100;
      }
      if (demo.stepFills[i]) {
        demo.stepFills[i].style.width = `${pct.toFixed(1)}%`;
      }
    }
  }

  function demoFrame(ts) {
    if (!demo.open) return;
    if (!demo.lastFrameMs) demo.lastFrameMs = ts;
    const dt = Math.min(250, ts - demo.lastFrameMs);
    demo.lastFrameMs = ts;

    if (!demo.paused) {
      demo.elapsedMs += dt;
      if (demo.elapsedMs >= demo.totalDemoMs) {
        demo.elapsedMs = demo.totalDemoMs;
        demo.paused = true;
        dom.demoBtnToggle.textContent = 'Replay';
      }
    }

    let nextIdx = demo.segments.length - 1;
    for (let i = 0; i < demo.segments.length; i += 1) {
      if (demo.elapsedMs < demo.segments[i].endMs) {
        nextIdx = i;
        break;
      }
    }
    if (nextIdx !== demo.activeIndex) {
      applyDemoPhase(nextIdx, false);
    }

    // Apply live smooth color blend inside Demo Preview matching Display Mode's exact curve.
    const trans = ensureTransition();
    const curSeg = demo.segments[demo.activeIndex];
    const nextSeg = demo.activeIndex >= 0 && demo.activeIndex < demo.segments.length - 1
      ? demo.segments[demo.activeIndex + 1]
      : null;
    if (curSeg && trans.enabled && nextSeg && curSeg.phase.id !== 'green') {
      const scaledTrans = trans.mode === 'minutes'
        ? {
            enabled: true,
            mode: 'minutes',
            durationMinutes: Math.max(
              0.01,
              (Math.min(Number(trans.durationMinutes) || 10, curSeg.phase.durationMinutes) / Math.max(1, curSeg.phase.durationMinutes)) *
              (curSeg.durationMs / 60000)
            )
          }
        : { enabled: true, mode: 'continuous', durationMinutes: 10 };
      const blend = Schedule.resolveSegmentBackground(
        curSeg.phase,
        nextSeg.phase,
        Math.max(0, demo.elapsedMs - curSeg.startMs),
        curSeg.durationMs,
        scaledTrans
      );
      dom.demoOverlay.classList.add('no-transition');
      dom.demoOverlay.style.backgroundColor = blend.colorHex;
    }

    updateDemoProgress();
    demo.rafId = requestAnimationFrame(demoFrame);
  }

  function openDemo() {
    const built = buildDemoSegments();
    demo.segments = built.segments;
    demo.totalDemoMs = built.totalDemoMs;
    demo.elapsedMs = 0;
    demo.paused = false;
    demo.lastFrameMs = 0;
    demo.activeIndex = -1;
    demo.open = true;

    dom.demoProgressTrack.innerHTML = '';
    demo.stepFills = demo.segments.map((seg) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'demo-step';
      btn.style.flexGrow = String(seg.durationMs);
      btn.setAttribute('aria-label', `Jump to ${seg.phase.label} phase`);
      const label = document.createElement('span');
      label.textContent = seg.phase.label;
      const bar = document.createElement('span');
      bar.className = 'demo-step-bar';
      const fill = document.createElement('span');
      fill.className = 'demo-step-fill';
      fill.style.backgroundColor = '#FFFFFF';
      bar.appendChild(fill);
      btn.appendChild(bar);
      btn.appendChild(label);
      btn.addEventListener('click', () => {
        demo.elapsedMs = seg.startMs;
        applyDemoPhase(seg.index, false);
        updateDemoProgress();
      });
      dom.demoProgressTrack.appendChild(btn);
      return fill;
    });

    dom.demoBtnToggle.textContent = 'Pause';
    dom.demoOverlay.classList.remove('is-hidden');
    document.body.style.overflow = 'hidden';
    applyDemoPhase(0, true);
    updateDemoProgress();
    schedulePreviewClockTick();
    if (demo.rafId) cancelAnimationFrame(demo.rafId);
    demo.rafId = requestAnimationFrame(demoFrame);
  }

  function closeDemo() {
    demo.open = false;
    if (demo.rafId) {
      cancelAnimationFrame(demo.rafId);
      demo.rafId = null;
    }
    dom.demoOverlay.classList.add('is-hidden');
    dom.demoOverlay.classList.remove('no-transition');
    document.body.style.overflow = '';
  }

  function restartDemo() {
    demo.elapsedMs = 0;
    demo.paused = false;
    demo.lastFrameMs = 0;
    dom.demoBtnToggle.textContent = 'Pause';
    applyDemoPhase(0, true);
    updateDemoProgress();
  }

  // Event listeners
  dom.inputStartTime.addEventListener('input', () => {
    const norm = Schema.normalizeTimeHHMM(dom.inputStartTime.value);
    if (norm) {
      draftConfig.schedule.startTime = norm;
      dom.inputStartTime.classList.remove('is-invalid');
      onDraftChanged();
    } else {
      dom.inputStartTime.classList.add('is-invalid');
    }
  });
  dom.inputStartTime.addEventListener('blur', () => {
    const norm = Schema.normalizeTimeHHMM(dom.inputStartTime.value);
    dom.inputStartTime.value = norm || draftConfig.schedule.startTime;
    dom.inputStartTime.classList.remove('is-invalid');
  });

  dom.inputTimezone.addEventListener('change', () => {
    if (Schema.isValidTimeZone(dom.inputTimezone.value)) {
      draftConfig.timezone = dom.inputTimezone.value;
      onDraftChanged();
      schedulePreviewClockTick();
    }
  });

  if (dom.inputTransitionEnabled) {
    dom.inputTransitionEnabled.addEventListener('change', () => {
      ensureTransition().enabled = dom.inputTransitionEnabled.checked;
      onDraftChanged();
    });
  }
  dom.transModeBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.transMode === 'minutes' ? 'minutes' : 'continuous';
      ensureTransition().mode = mode;
      onDraftChanged();
    });
  });
  if (dom.inputTransitionMinutes) {
    dom.inputTransitionMinutes.addEventListener('input', () => {
      const raw = dom.inputTransitionMinutes.value.trim();
      const num = Number(raw);
      if (raw !== '' && Number.isInteger(num) && num >= Schema.MIN_PHASE_MINUTES && num <= Schema.MAX_PHASE_MINUTES) {
        ensureTransition().durationMinutes = num;
        dom.inputTransitionMinutes.classList.remove('is-invalid');
        onDraftChanged();
      } else {
        dom.inputTransitionMinutes.classList.add('is-invalid');
      }
    });
    dom.inputTransitionMinutes.addEventListener('blur', () => {
      const trans = ensureTransition();
      const raw = dom.inputTransitionMinutes.value.trim();
      const num = Number(raw);
      if (raw !== '' && Number.isFinite(num)) {
        const clamped = Math.max(Schema.MIN_PHASE_MINUTES, Math.min(Schema.MAX_PHASE_MINUTES, Math.round(num)));
        trans.durationMinutes = clamped;
        dom.inputTransitionMinutes.value = String(clamped);
        dom.inputTransitionMinutes.classList.remove('is-invalid');
        onDraftChanged();
      } else {
        dom.inputTransitionMinutes.value = String(trans.durationMinutes);
        dom.inputTransitionMinutes.classList.remove('is-invalid');
      }
    });
    dom.inputTransitionMinutes.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        dom.inputTransitionMinutes.blur();
      }
    });
  }

  dom.btnApply.addEventListener('click', () => applyChanges(false));
  dom.btnDiscard.addEventListener('click', () => {
    draftConfig = Schema.clone(savedConfig);
    lastSaveError = '';
    dom.inputStartTime.classList.remove('is-invalid');
    dom.conflictBanner.classList.add('is-hidden');
    syncFormFromDraft();
  });

  dom.conflictLoadLatest.addEventListener('click', async () => {
    if (conflictLatest) {
      savedConfig = conflictLatest;
      draftConfig = Schema.clone(conflictLatest);
      baseRevision = Number(conflictLatest.revision) || 0;
      conflictLatest = null;
      dom.conflictBanner.classList.add('is-hidden');
      syncFormFromDraft();
      refreshConnectionUi();
    } else {
      await loadConfigFromSource(true);
    }
  });

  dom.conflictOverwrite.addEventListener('click', async () => {
    await applyChanges(true);
  });

  dom.btnPlayDemo.addEventListener('click', openDemo);
  dom.demoBtnToggle.addEventListener('click', () => {
    if (demo.elapsedMs >= demo.totalDemoMs) {
      restartDemo();
      return;
    }
    demo.paused = !demo.paused;
    demo.lastFrameMs = 0;
    dom.demoBtnToggle.textContent = demo.paused ? 'Resume' : 'Pause';
  });
  dom.demoBtnRestart.addEventListener('click', restartDemo);
  dom.demoBtnExit.addEventListener('click', closeDemo);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && demo.open) closeDemo();
  });

  // Connection settings controls
  dom.btnSaveSync.addEventListener('click', async () => {
    clearSyncFeedback();
    try {
      const endpointVal = dom.inputEndpointUrl.value.trim();
      const readVal = dom.inputReadonlyUrl.value.trim();
      if (!endpointVal && !readVal) {
        Sync.clearOverride();
      } else {
        Sync.saveOverride(endpointVal, readVal);
      }
      refreshConnectionUi();
      const res = await loadConfigFromSource(true);
      if (res.ok) {
        showSyncFeedback(syncTarget.writable ? 'ok' : 'warn', `Saved connection: ${syncTarget.label}.`);
      } else {
        showSyncFeedback('err', res.message);
      }
    } catch (err) {
      showSyncFeedback('err', err.message || 'Invalid URL.');
    }
  });

  dom.btnTestSync.addEventListener('click', async () => {
    showSyncFeedback('warn', 'Testing connection…');
    const res = await Sync.testConnection(
      dom.inputEndpointUrl.value.trim(),
      dom.inputReadonlyUrl.value.trim()
    );
    if (res.ok) {
      showSyncFeedback(res.writable ? 'ok' : 'warn', res.message);
    } else {
      showSyncFeedback('err', res.message || 'Connection failed.');
    }
  });

  dom.btnResetSync.addEventListener('click', async () => {
    Sync.clearOverride();
    clearSyncFeedback();
    refreshConnectionUi();
    await loadConfigFromSource(true);
    showSyncFeedback('ok', 'Reset connection to repository default.');
  });

  dom.btnCopyDisplayUrl.addEventListener('click', async () => {
    const url = Sync.buildDisplayUrl(window.location.href, syncTarget);
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(url);
        showSyncFeedback('ok', 'Copied Display Mode link to clipboard.');
      } else {
        window.prompt('Copy this Display Mode URL:', url);
      }
    } catch (_) {
      window.prompt('Copy this Display Mode URL:', url);
    }
  });

  document.querySelectorAll('.btn-copy-shortcut').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const url = btn.dataset.copyUrl;
      const label = btn.dataset.copyLabel || 'Link';
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(url);
          showSyncFeedback('ok', `Copied ${label}: ${url}`);
        } else {
          window.prompt(`Copy ${label}:`, url);
        }
      } catch (_) {
        window.prompt(`Copy ${label}:`, url);
      }
    });
  });

  dom.btnReloadRemote.addEventListener('click', async () => {
    showSyncFeedback('warn', 'Refreshing from spreadsheet…');
    const res = await loadConfigFromSource(true);
    if (res.ok) {
      showSyncFeedback('ok', `Loaded revision ${savedConfig.revision || 0}.`);
    } else {
      showSyncFeedback('err', res.message);
    }
  });

  dom.btnExportCsv.addEventListener('click', () => {
    const csv = Schema.configToCsv(draftConfig);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'ready-to-wake-config.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showSyncFeedback('ok', 'Downloaded ready-to-wake-config.csv (Excel & Google Sheets compatible).');
  });

  dom.btnResetDefaults.addEventListener('click', () => {
    const defaults = Schema.createDefaultConfig(draftConfig.timezone);
    defaults.revision = savedConfig.revision;
    defaults.updatedAt = savedConfig.updatedAt;
    draftConfig = defaults;
    lastSaveError = '';
    dom.inputStartTime.classList.remove('is-invalid');
    dom.conflictBanner.classList.add('is-hidden');
    syncFormFromDraft();
    showSyncFeedback('warn', 'Defaults loaded into editor. Click "Apply Changes" to save them.');
  });

  // Warn before accidentally closing tab with unsaved edits.
  window.addEventListener('beforeunload', (e) => {
    if (isDirty()) {
      e.preventDefault();
      e.returnValue = '';
    }
  });

  // Sync changes between tabs in Local Mode.
  window.addEventListener('storage', (e) => {
    if (syncTarget.mode === 'local' && e.key === Sync.STORAGE_KEYS.localSheet && e.newValue && !isDirty()) {
      loadConfigFromSource(true);
    }
  });

  // Admin UI theme toggle (defaults to Dark Mode, persisted per device)
  const THEME_STORAGE_KEY = 'rtw.admin.theme.v1';

  function applyAdminTheme(theme) {
    const resolved = theme === 'light' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', resolved);
    const meta = document.getElementById('meta-theme-color');
    if (meta) meta.setAttribute('content', resolved === 'dark' ? '#0F172A' : '#FFFFFF');
    if (dom.btnThemeToggle) {
      const isDark = resolved === 'dark';
      dom.btnThemeToggle.textContent = isDark ? '☀' : '☾';
      dom.btnThemeToggle.setAttribute('aria-label', isDark ? 'Switch to light mode' : 'Switch to dark mode');
      dom.btnThemeToggle.title = isDark ? 'Switch to light mode' : 'Switch to dark mode';
    }
    try {
      localStorage.setItem(THEME_STORAGE_KEY, resolved);
    } catch (_) {
      // Ignore storage errors.
    }
  }

  let initialTheme = 'dark';
  try {
    const savedTheme = localStorage.getItem(THEME_STORAGE_KEY);
    if (savedTheme === 'light' || savedTheme === 'dark') initialTheme = savedTheme;
  } catch (_) {}
  applyAdminTheme(initialTheme);

  if (dom.btnThemeToggle) {
    dom.btnThemeToggle.addEventListener('click', () => {
      const current = document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
      applyAdminTheme(current === 'dark' ? 'light' : 'dark');
    });
  }

  // PWA Service Worker + Install Prompt (Wake Admin standalone app)
  let deferredInstallPrompt = null;

  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    if (window.location.protocol !== 'https:' && window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1') {
      return;
    }
    navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {
      // Non-fatal; app runs normally without SW.
    });
  }

  function isStandaloneMode() {
    return (
      (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
      window.navigator.standalone === true
    );
  }

  if (!isStandaloneMode()) {
    window.addEventListener('beforeinstallprompt', (event) => {
      event.preventDefault();
      deferredInstallPrompt = event;
      if (dom.btnInstallApp) {
        dom.btnInstallApp.style.display = 'inline-flex';
        dom.btnInstallApp.classList.remove('is-hidden');
      }
    });
  }

  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    if (dom.btnInstallApp) {
      dom.btnInstallApp.style.display = 'none';
      dom.btnInstallApp.classList.add('is-hidden');
    }
  });

  if (dom.btnInstallApp) {
    dom.btnInstallApp.addEventListener('click', async () => {
      if (!deferredInstallPrompt) return;
      deferredInstallPrompt.prompt();
      try {
        await deferredInstallPrompt.userChoice;
      } catch (_) {
        // Ignore dismissal errors.
      }
      deferredInstallPrompt = null;
      dom.btnInstallApp.style.display = 'none';
      dom.btnInstallApp.classList.add('is-hidden');
    });
  }

  if (dom.btnResetDefaultsSimple) {
    dom.btnResetDefaultsSimple.addEventListener('click', () => {
      dom.btnResetDefaults.click();
    });
  }

  // Experience mode toggle (Simple vs Advanced)
  dom.modeOptBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      applyExperienceMode(btn.dataset.modeOpt);
    });
  });

  // Layout picker & tabs
  dom.layoutOptBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      applyLayoutMode(btn.dataset.layoutOpt);
    });
  });
  dom.tabBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      setActiveTab(btn.dataset.tab);
    });
  });
  document.querySelectorAll('.section-collapse-head[data-collapse-target]').forEach((head) => {
    const key = head.dataset.collapseTarget;
    const sec = head.closest('.view-section');
    if (sec) wireCollapseHeader(head, sec, key);
  });

  window.addEventListener('resize', fitAllAdminClocks);
  window.addEventListener('orientationchange', () => setTimeout(fitAllAdminClocks, 80));

  // Bootstrap
  registerServiceWorker();
  buildDynamicSections();
  let savedLayout = 'collapsible';
  try {
    const stored = localStorage.getItem(LAYOUT_STORAGE_KEY);
    if (stored === 'all' || stored === 'collapsible' || stored === 'tabs') savedLayout = stored;
  } catch (_) {}
  currentLayout = savedLayout;
  applyLayoutMode(savedLayout);
  let savedMode = 'simple';
  try {
    const storedMode = localStorage.getItem(MODE_STORAGE_KEY);
    if (storedMode === 'simple' || storedMode === 'advanced') savedMode = storedMode;
  } catch (_) {}
  applyExperienceMode(savedMode);
  syncFormFromDraft();
  refreshConnectionUi();
  loadConfigFromSource(true).then(() => {
    schedulePreviewClockTick();
  });
})();
