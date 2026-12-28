/*
 * Absolute-time schedule calculation engine with IANA timezone, midnight
 * crossover, and DST transition handling.
 */
(function (root, factory) {
  const Schema = (typeof module !== 'undefined' && module.exports)
    ? require('./schema.js')
    : root.RTW.Schema;
  const api = factory(Schema);
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.RTW = root.RTW || {};
    root.RTW.Schedule = api;
  }
})(typeof window !== 'undefined' ? window : globalThis, function (Schema) {
  'use strict';

  const formatterCache = new Map();

  function getPartsFormatter(timeZone) {
    if (formatterCache.has(timeZone)) return formatterCache.get(timeZone);
    const fmt = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
      hourCycle: 'h23'
    });
    formatterCache.set(timeZone, fmt);
    return fmt;
  }

  function safeTimeZone(tz) {
    return Schema.isValidTimeZone(tz) ? tz : Schema.detectTimeZone();
  }

  function getWallParts(epochMs, timeZone) {
    const tz = safeTimeZone(timeZone);
    const parts = getPartsFormatter(tz).formatToParts(new Date(epochMs));
    const map = {};
    for (const part of parts) {
      if (part.type !== 'literal') map[part.type] = Number(part.value);
    }
    return {
      year: map.year,
      month: map.month,
      day: map.day,
      hour: map.hour === 24 ? 0 : map.hour,
      minute: map.minute,
      second: map.second
    };
  }

  function getTimeZoneOffsetMs(epochMs, timeZone) {
    const p = getWallParts(epochMs, timeZone);
    const wallAsUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    const roundedEpoch = Math.floor(epochMs / 1000) * 1000;
    return wallAsUtc - roundedEpoch;
  }

  function addCalendarDays(year, month, day, deltaDays) {
    const d = new Date(Date.UTC(year, month - 1, day + deltaDays));
    return {
      year: d.getUTCFullYear(),
      month: d.getUTCMonth() + 1,
      day: d.getUTCDate()
    };
  }

  function matchesWall(parts, year, month, day, hour, minute) {
    return (
      parts.year === year &&
      parts.month === month &&
      parts.day === day &&
      parts.hour === hour &&
      parts.minute === minute
    );
  }

  // Convert a wall-clock date/time in an IANA timezone to UTC epoch ms.
  // - Ambiguous fall-back time: chooses the earliest occurrence deterministically.
  // - Nonexistent spring-forward time: shifts forward cleanly past the DST gap.
  function zonedWallTimeToUtcMs(year, month, day, hour, minute, timeZone) {
    const tz = safeTimeZone(timeZone);
    const naiveUtc = Date.UTC(year, month - 1, day, hour, minute, 0, 0);

    const offsets = [
      getTimeZoneOffsetMs(naiveUtc - 12 * 3600 * 1000, tz),
      getTimeZoneOffsetMs(naiveUtc - 3 * 3600 * 1000, tz),
      getTimeZoneOffsetMs(naiveUtc, tz),
      getTimeZoneOffsetMs(naiveUtc + 3 * 3600 * 1000, tz),
      getTimeZoneOffsetMs(naiveUtc + 12 * 3600 * 1000, tz)
    ];

    const uniqueOffsets = Array.from(new Set(offsets));
    const exactMatches = [];
    for (const offset of uniqueOffsets) {
      const candidate = naiveUtc - offset;
      const parts = getWallParts(candidate, tz);
      if (matchesWall(parts, year, month, day, hour, minute)) {
        exactMatches.push(candidate);
      }
    }

    if (exactMatches.length > 0) {
      exactMatches.sort((a, b) => a - b);
      return exactMatches[0];
    }

    // Spring-forward gap: advance by the pre-transition offset so wall time rolls forward.
    const beforeOffset = getTimeZoneOffsetMs(naiveUtc - 6 * 3600 * 1000, tz);
    return naiveUtc - beforeOffset;
  }

  function parseStartTime(startTime) {
    const norm = Schema.normalizeTimeHHMM(startTime) || '06:00';
    const [h, m] = norm.split(':').map(Number);
    return { hour: h, minute: m };
  }

  function buildSegmentsFromStart(orderedPhases, cycleStartMs, timeZone) {
    const startParts = getWallParts(cycleStartMs, timeZone);
    const startDateKey = `${startParts.year}-${startParts.month}-${startParts.day}`;

    const segments = [];
    let cursorMs = cycleStartMs;
    let totalDurationMinutes = 0;

    for (let i = 0; i < orderedPhases.length; i += 1) {
      const phase = orderedPhases[i];
      const durationMs = phase.durationMinutes * 60 * 1000;
      const endMs = cursorMs + durationMs;
      const segStartParts = getWallParts(cursorMs, timeZone);
      const segEndParts = getWallParts(endMs, timeZone);
      const segStartKey = `${segStartParts.year}-${segStartParts.month}-${segStartParts.day}`;
      const segEndKey = `${segEndParts.year}-${segEndParts.month}-${segEndParts.day}`;

      segments.push({
        index: i,
        phase,
        phaseId: phase.id,
        startMs: cursorMs,
        endMs,
        durationMinutes: phase.durationMinutes,
        startLabel: formatTimeShort(cursorMs, timeZone),
        endLabel: formatTimeShort(endMs, timeZone),
        startsNextDay: segStartKey !== startDateKey,
        endsNextDay: segEndKey !== startDateKey
      });

      cursorMs = endMs;
      totalDurationMinutes += phase.durationMinutes;
    }

    return { segments, cycleEndMs: cursorMs, totalDurationMinutes };
  }

  function resolveScheduleState(config, nowMs = Date.now()) {
    const timeZone = safeTimeZone(config.timezone);
    const orderedPhases = Schema.getOrderedPhases(config);
    const { hour: startH, minute: startM } = parseStartTime(config.schedule.startTime);

    const nowParts = getWallParts(nowMs, timeZone);
    const todayStartMs = zonedWallTimeToUtcMs(
      nowParts.year,
      nowParts.month,
      nowParts.day,
      startH,
      startM,
      timeZone
    );

    let cycleStartMs;
    let nextCycleStartMs;

    if (nowMs >= todayStartMs) {
      cycleStartMs = todayStartMs;
      const tomorrow = addCalendarDays(nowParts.year, nowParts.month, nowParts.day, 1);
      nextCycleStartMs = zonedWallTimeToUtcMs(
        tomorrow.year,
        tomorrow.month,
        tomorrow.day,
        startH,
        startM,
        timeZone
      );
    } else {
      const yesterday = addCalendarDays(nowParts.year, nowParts.month, nowParts.day, -1);
      cycleStartMs = zonedWallTimeToUtcMs(
        yesterday.year,
        yesterday.month,
        yesterday.day,
        startH,
        startM,
        timeZone
      );
      nextCycleStartMs = todayStartMs;
    }

    const { segments, cycleEndMs, totalDurationMinutes } = buildSegmentsFromStart(
      orderedPhases,
      cycleStartMs,
      timeZone
    );

    let activeSegment = segments[segments.length - 1];
    let inPostCycleHold = true;
    let nextTransitionMs = nextCycleStartMs;

    for (let i = 0; i < segments.length; i += 1) {
      const seg = segments[i];
      if (nowMs >= seg.startMs && nowMs < seg.endMs) {
        activeSegment = seg;
        inPostCycleHold = false;
        nextTransitionMs = i < segments.length - 1 ? seg.endMs : nextCycleStartMs;
        break;
      }
    }

    const standbyCfg = (config.schedule && config.schedule.standby) || Schema.DEFAULT_STANDBY;
    const transitionCfg = (config.schedule && config.schedule.transition) || Schema.DEFAULT_TRANSITION;
    let resolvedPhase = activeSegment.phase;
    let resolvedPhaseId = activeSegment.phaseId;
    let resolvedPhaseIndex = activeSegment.index;
    let nextPhase = null;
    if (inPostCycleHold && standbyCfg.mode === 'color') {
      resolvedPhaseId = 'standby';
      resolvedPhaseIndex = segments.length;
      resolvedPhase = {
        id: 'standby',
        label: 'Standby',
        order: segments.length + 1,
        durationMinutes: Math.max(0, Math.round((nextCycleStartMs - cycleEndMs) / 60000)),
        backgroundColor: Schema.normalizeHex(standbyCfg.backgroundColor) || Schema.DEFAULT_STANDBY.backgroundColor,
        backgroundBrightness: Number.isFinite(Number(standbyCfg.backgroundBrightness)) ? Number(standbyCfg.backgroundBrightness) : Schema.DEFAULT_BG_BRIGHTNESS,
        icon: Schema.clone(standbyCfg.icon || Schema.DEFAULT_STANDBY.icon),
        clock: Schema.clone(standbyCfg.clock || Schema.DEFAULT_STANDBY.clock)
      };
    } else if (!inPostCycleHold && activeSegment.index < segments.length - 1) {
      nextPhase = segments[activeSegment.index + 1].phase;
    }

    const elapsedInSegMs = inPostCycleHold ? 0 : Math.max(0, nowMs - activeSegment.startMs);
    const segDurationMs = inPostCycleHold ? 0 : Math.max(0, activeSegment.endMs - activeSegment.startMs);
    const blend = resolveSegmentBackground(resolvedPhase, nextPhase, elapsedInSegMs, segDurationMs, transitionCfg);

    return {
      phase: resolvedPhase,
      phaseId: resolvedPhaseId,
      phaseIndex: resolvedPhaseIndex,
      activeBgHex: blend.colorHex,
      isTransitioning: blend.isTransitioning,
      transitionWindowMs: blend.windowMs,
      msUntilTransitionWindow: blend.msUntilWindow,
      inPostCycleHold,
      cycleStartMs,
      cycleEndMs,
      nextCycleStartMs,
      nextTransitionMs,
      segments,
      totalDurationMinutes,
      timezone: timeZone
    };
  }

  // Computes blended background color during Red -> Yellow and Yellow -> Green.
  // Green -> Black (standby) is never blended; it flips instantly.
  // Uses ease-in power curve (t^2.5) so the display leans toward the older color.
  function resolveSegmentBackground(phase, nextPhase, elapsedMs, durationMs, transitionCfg) {
    const fromHex = Schema.applyBrightness(phase.backgroundColor, phase.backgroundBrightness);
    const enabled = Boolean(transitionCfg && transitionCfg.enabled);
    if (!enabled || !nextPhase || phase.id === 'green' || phase.id === 'standby' || durationMs <= 0) {
      return { colorHex: fromHex, isTransitioning: false, windowMs: 0, msUntilWindow: 0, progress: 0 };
    }

    const toHex = Schema.applyBrightness(nextPhase.backgroundColor, nextPhase.backgroundBrightness);
    const mode = transitionCfg.mode === 'minutes' ? 'minutes' : 'continuous';
    const rawMins = Number(transitionCfg.durationMinutes);
    const windowMs = mode === 'minutes'
      ? Math.min(durationMs, Math.max(1, Number.isFinite(rawMins) ? rawMins : Schema.DEFAULT_TRANSITION.durationMinutes) * 60000)
      : durationMs;
    const startBlendMs = Math.max(0, durationMs - windowMs);

    if (elapsedMs < startBlendMs) {
      return {
        colorHex: fromHex,
        isTransitioning: false,
        windowMs,
        msUntilWindow: startBlendMs - elapsedMs,
        progress: 0
      };
    }

    const rawT = Math.max(0, Math.min(1, (elapsedMs - startBlendMs) / Math.max(1, windowMs)));
    const easedT = Schema.transitionEase(rawT);
    return {
      colorHex: Schema.mixHex(fromHex, toHex, easedT),
      isTransitioning: true,
      windowMs,
      msUntilWindow: 0,
      progress: rawT
    };
  }

  // Timeline anchored to today's start time in the configured timezone,
  // ideal for displaying in Admin Mode regardless of current time of day.
  function getTodayTimeline(config, referenceNowMs = Date.now()) {
    const timeZone = safeTimeZone(config.timezone);
    const orderedPhases = Schema.getOrderedPhases(config);
    const { hour: startH, minute: startM } = parseStartTime(config.schedule.startTime);
    const todayParts = getWallParts(referenceNowMs, timeZone);
    const startMs = zonedWallTimeToUtcMs(
      todayParts.year,
      todayParts.month,
      todayParts.day,
      startH,
      startM,
      timeZone
    );
    const tomorrow = addCalendarDays(todayParts.year, todayParts.month, todayParts.day, 1);
    const nextStartMs = zonedWallTimeToUtcMs(
      tomorrow.year,
      tomorrow.month,
      tomorrow.day,
      startH,
      startM,
      timeZone
    );

    const { segments, cycleEndMs, totalDurationMinutes } = buildSegmentsFromStart(
      orderedPhases,
      startMs,
      timeZone
    );

    return {
      timezone: timeZone,
      cycleStartMs: startMs,
      cycleEndMs,
      nextStartMs,
      segments,
      totalDurationMinutes,
      remainsInFinalPhaseUntilNextStart: cycleEndMs < nextStartMs,
      finalHoldStartLabel: formatTimeShort(cycleEndMs, timeZone),
      nextStartLabel: formatTimeShort(nextStartMs, timeZone)
    };
  }

  function formatClockParts(epochMs, timeZone, showSeconds = false) {
    const p = getWallParts(epochMs, timeZone);
    const dayPeriod = p.hour >= 12 ? 'PM' : 'AM';
    let h12 = p.hour % 12;
    if (h12 === 0) h12 = 12;
    const hour = String(h12);
    const minute = String(p.minute).padStart(2, '0');
    const second = String(p.second).padStart(2, '0');
    const timeText = showSeconds ? `${hour}:${minute}:${second}` : `${hour}:${minute}`;
    return {
      hour,
      minute,
      second,
      dayPeriod,
      timeText,
      fullText: `${timeText} ${dayPeriod}`
    };
  }

  function formatTimeShort(epochMs, timeZone) {
    return formatClockParts(epochMs, timeZone, false).fullText;
  }

  function formatStartTime12h(hhmm) {
    const norm = Schema.normalizeTimeHHMM(hhmm) || '06:00';
    const [h, m] = norm.split(':').map(Number);
    const period = h >= 12 ? 'PM' : 'AM';
    const h12 = h % 12 === 0 ? 12 : h % 12;
    return `${h12}:${String(m).padStart(2, '0')} ${period}`;
  }

  function formatDuration(minutes) {
    const total = Math.max(0, Math.round(Number(minutes) || 0));
    const h = Math.floor(total / 60);
    const m = total % 60;
    if (h === 0) return `${m} min`;
    if (m === 0) return h === 1 ? '1 hr' : `${h} hrs`;
    return `${h}h ${m}m`;
  }

  return {
    getWallParts,
    getTimeZoneOffsetMs,
    zonedWallTimeToUtcMs,
    addCalendarDays,
    resolveScheduleState,
    resolveSegmentBackground,
    getTodayTimeline,
    formatClockParts,
    formatTimeShort,
    formatStartTime12h,
    formatDuration
  };
});
