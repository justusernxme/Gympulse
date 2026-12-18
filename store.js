// ============================================================================
// GymPulse — Persistent State Store & Double Progression Engine
// ============================================================================

import { WORKOUT_PLANS, getWorkoutById, MUSCLE_GROUPS } from './data.js?v=7';

const STORAGE_KEY = 'gympulse_state_v1';

export const DEFAULT_SETTINGS = {
  unit: 'lb',
  autoStartRest: true,
  soundEnabled: true,
  hapticsEnabled: true,
  deloadMode: false,
  ohpSwapActive: false,
  keepAwake: true
};

function daysAgoIso(days) {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d.toISOString();
}

function buildBaselineSeed() {
  // Seed the 4 Gym workouts with the exact baseline numbers logged in the PDF
  // so progress charts, weekly muscle volume, and double progression suggestions work immediately!
  const seedMeta = [
    { id: 'upper-a', daysAgo: 7, durationSec: 3420, hiitDone: true },
    { id: 'lower-a', daysAgo: 6, durationSec: 2880, hiitDone: false },
    { id: 'upper-b', daysAgo: 5, durationSec: 3180, hiitDone: false },
    { id: 'lower-b', daysAgo: 4, durationSec: 2760, hiitDone: false }
  ];

  return seedMeta.map((meta) => {
    const workout = getWorkoutById(meta.id);
    const entries = workout.exercises.map((ex) => {
      const sets = (ex.baseline || []).map((s) => ({
        ...s,
        done: true
      }));
      return { exerciseId: ex.id, name: ex.name, sets };
    });

    return {
      id: `seed-${meta.id}`,
      workoutId: meta.id,
      workoutTitle: `${workout.shortName} — ${workout.title}`,
      mode: workout.mode,
      completedAt: daysAgoIso(meta.daysAgo),
      durationSec: meta.durationSec,
      deload: false,
      hiitDone: meta.hiitDone,
      isBaseline: true,
      exercises: entries
    };
  });
}

function createDefaultState() {
  return {
    version: 1,
    mode: 'gym',
    settings: { ...DEFAULT_SETTINGS },
    history: buildBaselineSeed(),
    activeSession: null,
    notes: {},
    hiddenTags: {},
    exerciseDefaults: {}
  };
}

let state = loadState();

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createDefaultState();
    const parsed = JSON.parse(raw);
    return {
      ...createDefaultState(),
      ...parsed,
      settings: { ...DEFAULT_SETTINGS, ...(parsed.settings || {}) },
      hiddenTags: parsed.hiddenTags || {},
      exerciseDefaults: parsed.exerciseDefaults || {}
    };
  } catch {
    return createDefaultState();
  }
}

export function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // storage quota ignored
  }
}

export function getState() {
  return state;
}

export function setMode(mode) {
  state.mode = mode === 'vacation' ? 'vacation' : 'gym';
  saveState();
}

export function updateSettings(patch) {
  state.settings = { ...state.settings, ...patch };
  saveState();
}

export function setExerciseNote(exId, note) {
  state.notes[exId] = note;
  saveState();
}

export function isExerciseTagHidden(exId) {
  return !!state.hiddenTags?.[exId];
}

export function hideExerciseTag(exId) {
  if (!state.hiddenTags) state.hiddenTags = {};
  state.hiddenTags[exId] = true;
  saveState();
}

export function restoreExerciseTag(exId) {
  if (state.hiddenTags && state.hiddenTags[exId]) {
    delete state.hiddenTags[exId];
    saveState();
  }
}

export function getHiddenTagCount() {
  return Object.keys(state.hiddenTags || {}).length;
}

export function restoreAllHiddenTags() {
  state.hiddenTags = {};
  saveState();
}

// ---------- Weight Conversion Helpers ----------
export function formatWeight(valLb, unit = state.settings.unit) {
  if (valLb === null || valLb === undefined || Number.isNaN(Number(valLb))) return '';
  const n = Number(valLb);
  if (unit === 'kg') {
    const kg = Math.round((n * 0.45359237) * 2) / 2;
    return String(kg);
  }
  return String(Math.round(n * 10) / 10);
}

export function parseInputToLb(rawVal, unit = state.settings.unit) {
  const n = parseFloat(rawVal);
  if (Number.isNaN(n)) return 0;
  if (unit === 'kg') return Math.round((n / 0.45359237) * 2) / 2;
  return n;
}

// ---------- History Lookup & Progression Engine ----------
export function getLatestExerciseLog(exId) {
  const sorted = [...state.history].sort((a, b) => new Date(b.completedAt) - new Date(a.completedAt));
  for (const session of sorted) {
    const found = session.exercises.find((e) => e.exerciseId === exId);
    if (found && found.sets && found.sets.some((s) => s.done)) {
      return { session, entry: found };
    }
  }
  return null;
}

export function getExerciseHistorySeries(exId) {
  const sorted = [...state.history].sort((a, b) => new Date(a.completedAt) - new Date(b.completedAt));
  const points = [];
  for (const session of sorted) {
    const found = session.exercises.find((e) => e.exerciseId === exId);
    if (!found) continue;
    const doneSets = found.sets.filter((s) => s.done);
    if (!doneSets.length) continue;

    let bestWeight = 0;
    let bestE1RM = 0;
    let totalReps = 0;
    let volume = 0;
    for (const s of doneSets) {
      const w = Number(s.weight) || 0;
      const r = s.repsR !== undefined ? Math.min(Number(s.repsR) || 0, Number(s.repsL) || 0) : (Number(s.reps) || 0);
      totalReps += r;
      volume += w * r;
      if (w > bestWeight) bestWeight = w;
      const e1rm = w > 0 ? w * (1 + r / 30) : r;
      if (e1rm > bestE1RM) bestE1RM = e1rm;
    }
    points.push({
      date: session.completedAt,
      sets: doneSets,
      bestWeight,
      bestE1RM: Math.round(bestE1RM * 10) / 10,
      totalReps,
      volume: Math.round(volume)
    });
  }
  return points;
}

export function evaluateProgression(ex) {
  const last = getLatestExerciseLog(ex.id);
  if (!last) {
    return { status: 'new', badge: 'New', targetText: 'Log baseline sets' };
  }

  const doneSets = last.entry.sets.filter((s) => s.done);
  if (!doneSets.length) {
    return { status: 'new', badge: 'New', targetText: 'Log baseline sets' };
  }

  if (ex.type === 'timed') {
    return {
      status: 'hold',
      badge: `${ex.holdSec || 30}s hold`,
      targetText: 'Keep lower back flat'
    };
  }

  const maxR = ex.maxReps || 12;
  const minR = ex.minReps || 8;
  const inc = ex.incrementLb || 5;

  const isUni = ex.type === 'unilateral' || ex.type === 'bw-unilateral';
  const effectiveReps = doneSets.map((s) => {
    if (isUni) {
      const r = Number(s.repsR ?? s.reps ?? 0);
      const l = Number(s.repsL ?? s.reps ?? 0);
      return Math.min(r, l);
    }
    return Number(s.reps ?? 0);
  });

  // Check unilateral mismatch in last session
  const hasMismatch = isUni && doneSets.some((s) => Number(s.repsR ?? 0) !== Number(s.repsL ?? 0));

  const allAtMax = effectiveReps.every((r) => r >= maxR);
  const allValid = effectiveReps.every((r) => r > 0);
  const topWeight = Math.max(...doneSets.map((s) => Number(s.weight) || 0));

  if (allAtMax && allValid) {
    if (ex.type === 'bw' || ex.type === 'bw-unilateral') {
      return {
        status: 'ready',
        badge: 'Add Tempo/Load',
        targetText: `All sets hit ${maxR} — slow eccentric or add backpack load`,
        nextWeight: topWeight
      };
    }
    const nextW = Math.round((topWeight + inc) * 10) / 10;
    const incDisplay = state.settings.unit === 'kg' ? formatWeight(inc, 'kg') : inc;
    return {
      status: 'ready',
      badge: `Ready +${incDisplay} ${state.settings.unit}`,
      targetText: `All sets hit ${maxR} — bump to ${formatWeight(nextW)} ${state.settings.unit} × ${minR}`,
      nextWeight: nextW,
      increment: inc
    };
  }

  if (hasMismatch) {
    return {
      status: 'match',
      badge: 'Match R/L',
      targetText: 'Cap stronger side to match weaker side reps'
    };
  }

  // Find lowest set to nudge +1 rep
  const minSetIdx = effectiveReps.indexOf(Math.min(...effectiveReps));
  const lowest = effectiveReps[minSetIdx];
  return {
    status: 'build',
    badge: `+1 rep goal`,
    targetText: `Target Set ${minSetIdx + 1}: ${Math.min(maxR, lowest + 1)} reps${topWeight > 0 ? ` @ ${formatWeight(topWeight)} ${state.settings.unit}` : ''}`
  };
}

export function getAllProgressionReady() {
  const ready = [];
  for (const w of WORKOUT_PLANS.gym) {
    for (const ex of w.exercises) {
      const ev = evaluateProgression(ex);
      if (ev.status === 'ready') {
        ready.push({ workout: w, exercise: ex, eval: ev });
      }
    }
  }
  return ready;
}

export function getWeeklyMuscleSets() {
  const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const recent = state.history.filter((s) => {
    const t = new Date(s.completedAt).getTime();
    return s.mode === 'gym' && t >= cutoff;
  });

  // If user just opened app & baseline seeds are 4-7 days old, they naturally fall in 7 days.
  // Note: if user opens days later and recent is empty, fallback to most recent 4 gym sessions for reference.
  const source = recent.length > 0
    ? recent
    : [...state.history].filter((s) => s.mode === 'gym').slice(-4);

  const totals = {};
  for (const m of MUSCLE_GROUPS) totals[m] = 0;

  for (const session of source) {
    const workout = getWorkoutById(session.workoutId);
    if (!workout) continue;
    for (const entry of session.exercises) {
      const ex = workout.exercises.find((e) => e.id === entry.exerciseId);
      if (!ex || !ex.muscles) continue;
      const doneCount = entry.sets.filter((s) => s.done).length;
      for (const [muscle, factor] of Object.entries(ex.muscles)) {
        if (totals[muscle] !== undefined) {
          totals[muscle] += doneCount * factor;
        }
      }
    }
  }

  // Round nicely to nearest 0.5
  for (const k of Object.keys(totals)) {
    totals[k] = Math.round(totals[k] * 2) / 2;
  }

  return { totals, sessionCount: source.length, usingFallback: recent.length === 0 };
}

export function getRecommendedNextWorkout(mode = state.mode) {
  const list = WORKOUT_PLANS[mode] || WORKOUT_PLANS.gym;
  const modeHistory = [...state.history]
    .filter((s) => s.mode === mode)
    .sort((a, b) => new Date(b.completedAt) - new Date(a.completedAt));

  if (!modeHistory.length) return list[0];
  const lastId = modeHistory[0].workoutId;
  const idx = list.findIndex((w) => w.id === lastId);
  if (idx === -1) return list[0];
  return list[(idx + 1) % list.length];
}

export function getWorkoutLastCompleted(workoutId) {
  const found = [...state.history]
    .filter((s) => s.workoutId === workoutId)
    .sort((a, b) => new Date(b.completedAt) - new Date(a.completedAt))[0];
  return found || null;
}

function getLastNonDeloadEntry(exId) {
  const sorted = [...state.history]
    .filter((s) => !s.deload)
    .sort((a, b) => new Date(b.completedAt) - new Date(a.completedAt));
  for (const session of sorted) {
    const found = (session.exercises || []).find((e) => e.exerciseId === exId);
    if (found && Array.isArray(found.sets) && found.sets.length > 0) {
      return found;
    }
  }
  return null;
}

export function getPlannedSetCount(ex) {
  const savedCount = state.exerciseDefaults?.[ex.id]?.setCount;
  const lastEntry = getLastNonDeloadEntry(ex.id);
  const lastCount = lastEntry?.sets?.length;

  let base = ex.sets;
  if (Number.isInteger(savedCount) && savedCount >= 1) {
    base = savedCount;
  } else if (Number.isInteger(lastCount) && lastCount >= 1) {
    base = lastCount;
  }

  if (state.settings.deloadMode) {
    return Math.max(1, Math.round(base * 0.6));
  }
  return base;
}

function persistExerciseDefaults(exId, sets) {
  if (state.activeSession?.deload) return;
  if (!state.exerciseDefaults) state.exerciseDefaults = {};
  state.exerciseDefaults[exId] = {
    setCount: sets.length,
    sets: sets.map((s) => {
      const clean = { weight: s.weight ?? 0, rir: s.rir ?? 1 };
      if (s.repsR !== undefined) {
        clean.repsR = s.repsR;
        clean.repsL = s.repsL;
      } else if (s.holdSec !== undefined) {
        clean.holdSec = s.holdSec;
      } else {
        clean.reps = s.reps ?? 0;
      }
      return clean;
    })
  };
}

// ---------- Active Session Lifecycle ----------
export function startWorkoutSession(workoutId) {
  const workout = getWorkoutById(workoutId);
  if (!workout) return null;

  const deload = state.settings.deloadMode;

  const exercises = workout.exercises.map((ex) => {
    const saved = state.exerciseDefaults?.[ex.id];
    const lastNonDeload = getLastNonDeloadEntry(ex.id);
    const last = getLatestExerciseLog(ex.id);
    const prevSets = lastNonDeload?.sets?.length
      ? lastNonDeload.sets
      : (last ? last.entry.sets.filter((s) => s.done) : (ex.baseline || []));

    const baseCount = saved?.setCount && saved.setCount >= 1
      ? saved.setCount
      : (lastNonDeload?.sets?.length || ex.sets);

    // Deload drops working sets by ~40% (minimum 1 set) without overwriting saved defaults
    const targetCount = deload ? Math.max(1, Math.round(baseCount * 0.6)) : baseCount;

    const savedSets = Array.isArray(saved?.sets) ? saved.sets : [];
    const sets = [];
    for (let i = 0; i < targetCount; i++) {
      const prev = savedSets[i]
        || prevSets[i]
        || savedSets[savedSets.length - 1]
        || prevSets[prevSets.length - 1]
        || {};
      const rirVal = deload ? 3 : (prev.rir ?? ex.defaultRir ?? 1);

      if (ex.type === 'unilateral') {
        sets.push({
          weight: prev.weight ?? 0,
          repsR: prev.repsR ?? prev.reps ?? ex.minReps ?? 10,
          repsL: prev.repsL ?? prev.reps ?? ex.minReps ?? 10,
          rir: rirVal,
          done: false
        });
      } else if (ex.type === 'bw-unilateral') {
        sets.push({
          weight: 0,
          repsR: prev.repsR ?? ex.minReps ?? 12,
          repsL: prev.repsL ?? ex.minReps ?? 12,
          rir: rirVal,
          done: false
        });
      } else if (ex.type === 'bw') {
        sets.push({
          weight: 0,
          reps: prev.reps ?? ex.minReps ?? 12,
          rir: rirVal,
          done: false
        });
      } else if (ex.type === 'timed') {
        sets.push({
          weight: 0,
          holdSec: prev.holdSec ?? ex.holdSec ?? 30,
          rir: rirVal,
          done: false
        });
      } else {
        sets.push({
          weight: prev.weight ?? 0,
          reps: prev.reps ?? ex.minReps ?? 8,
          rir: rirVal,
          done: false
        });
      }
    }

    return {
      exerciseId: ex.id,
      sets,
      swapped: ex.id === 'bb-standing-ohp' && state.settings.ohpSwapActive,
      weekTrend: null // 'improved' | 'static' | 'less' | null
    };
  });

  state.activeSession = {
    workoutId: workout.id,
    mode: workout.mode,
    startedAt: new Date().toISOString(),
    deload,
    hiitDone: false,
    weekTrend: null,
    exercises
  };
  saveState();
  return state.activeSession;
}

export function discardActiveSession() {
  state.activeSession = null;
  saveState();
}

export function updateActiveSet(exId, setIdx, patch) {
  if (!state.activeSession) return;
  const ex = state.activeSession.exercises.find((e) => e.exerciseId === exId);
  if (!ex || !ex.sets[setIdx]) return;
  ex.sets[setIdx] = { ...ex.sets[setIdx], ...patch };
  // Automatically remember updated reps, weights, RIR, and hold times for next week
  if (
    'weight' in patch ||
    'reps' in patch ||
    'repsR' in patch ||
    'repsL' in patch ||
    'holdSec' in patch ||
    'rir' in patch
  ) {
    persistExerciseDefaults(exId, ex.sets);
  }
  saveState();
}

export function addSetToActive(exId) {
  if (!state.activeSession) return;
  const ex = state.activeSession.exercises.find((e) => e.exerciseId === exId);
  if (!ex) return;
  const last = ex.sets[ex.sets.length - 1] || { weight: 0, reps: 10, rir: 1 };
  ex.sets.push({ ...last, done: false });
  persistExerciseDefaults(exId, ex.sets);
  saveState();
  return ex.sets.length;
}

export function removeSetFromActive(exId, setIdx) {
  if (!state.activeSession) return;
  const ex = state.activeSession.exercises.find((e) => e.exerciseId === exId);
  if (!ex || ex.sets.length <= 1) return;
  ex.sets.splice(setIdx, 1);
  persistExerciseDefaults(exId, ex.sets);
  saveState();
  return ex.sets.length;
}

export function toggleActiveSwap(exId) {
  if (!state.activeSession) return;
  const ex = state.activeSession.exercises.find((e) => e.exerciseId === exId);
  if (!ex) return;
  ex.swapped = !ex.swapped;
  if (exId === 'bb-standing-ohp') {
    state.settings.ohpSwapActive = ex.swapped;
  }
  saveState();
}

export function setActiveExerciseTrend(exId, trend) {
  if (!state.activeSession) return;
  const ex = state.activeSession.exercises.find((e) => e.exerciseId === exId);
  if (!ex) return;
  ex.weekTrend = ex.weekTrend === trend ? null : trend;
  saveState();
}

export function setActiveSessionTrend(trend) {
  if (!state.activeSession) return;
  state.activeSession.weekTrend = state.activeSession.weekTrend === trend ? null : trend;
  saveState();
}

export function setHistorySessionTrend(sessionId, trend) {
  const rec = state.history.find((h) => h.id === sessionId);
  if (!rec) return;
  rec.weekTrend = rec.weekTrend === trend ? null : trend;
  saveState();
}

export function getRecentTrendSummary() {
  const sorted = [...state.history]
    .filter((h) => !h.isBaseline)
    .sort((a, b) => new Date(b.completedAt) - new Date(a.completedAt));

  let improved = 0;
  let staticCount = 0;
  let less = 0;
  const repeatedLess = {};

  for (const sess of sorted.slice(0, 8)) {
    for (const ex of sess.exercises || []) {
      if (ex.weekTrend === 'improved') improved++;
      else if (ex.weekTrend === 'static') staticCount++;
      else if (ex.weekTrend === 'less') {
        less++;
        repeatedLess[ex.name] = (repeatedLess[ex.name] || 0) + 1;
      }
    }
  }

  const flaggedLifts = Object.entries(repeatedLess)
    .filter(([, count]) => count >= 2)
    .map(([name]) => name);

  const recentTwoLess = sorted.slice(0, 2).length === 2 &&
    sorted.slice(0, 2).every((s) => s.weekTrend === 'less');

  return {
    improved,
    staticCount,
    less,
    total: improved + staticCount + less,
    flaggedLifts,
    fatigueAlert: recentTwoLess || flaggedLifts.length > 0
  };
}

export function setActiveHiitDone(done) {
  if (!state.activeSession) return;
  state.activeSession.hiitDone = !!done;
  saveState();
}

export function computeSessionVolume(sessionExercises) {
  let vol = 0;
  let setsDone = 0;
  let repsDone = 0;
  for (const e of sessionExercises) {
    for (const s of e.sets) {
      if (!s.done) continue;
      setsDone++;
      const w = Number(s.weight) || 0;
      const r = s.repsR !== undefined
        ? (Number(s.repsR) || 0) + (Number(s.repsL) || 0)
        : (Number(s.reps) || 0);
      repsDone += r;
      if (s.repsR !== undefined) {
        vol += w * Math.min(Number(s.repsR) || 0, Number(s.repsL) || 0);
      } else {
        vol += w * r;
      }
    }
  }
  return { volumeLb: Math.round(vol), setsDone, repsDone };
}

export function finishActiveSession() {
  if (!state.activeSession) return null;
  const sess = state.activeSession;
  const workout = getWorkoutById(sess.workoutId);
  const startedMs = new Date(sess.startedAt).getTime();
  const durationSec = Math.max(60, Math.round((Date.now() - startedMs) / 1000));

  const exercises = sess.exercises.map((e) => {
    const def = workout.exercises.find((d) => d.id === e.exerciseId);
    return {
      exerciseId: e.exerciseId,
      name: e.swapped && def?.swapOption ? def.swapOption : (def?.name || e.exerciseId),
      swapped: !!e.swapped,
      weekTrend: e.weekTrend || null,
      sets: e.sets.map((s) => ({ ...s }))
    };
  });

  // Detect PRs (higher volume or top weight×reps vs prior history)
  const prs = [];
  for (const e of exercises) {
    const def = workout.exercises.find((d) => d.id === e.exerciseId);
    if (!def || def.type === 'timed') continue;
    const prevSeries = getExerciseHistorySeries(e.exerciseId);
    const prevBestE1RM = prevSeries.length ? Math.max(...prevSeries.map((p) => p.bestE1RM)) : 0;
    const done = e.sets.filter((s) => s.done);
    if (!done.length) continue;

    let currentBest = 0;
    for (const s of done) {
      const w = Number(s.weight) || 0;
      const r = s.repsR !== undefined ? Math.min(Number(s.repsR) || 0, Number(s.repsL) || 0) : (Number(s.reps) || 0);
      const est = w > 0 ? w * (1 + r / 30) : r;
      if (est > currentBest) currentBest = est;
    }
    if (prevBestE1RM > 0 && currentBest > prevBestE1RM + 0.2) {
      prs.push(def.name);
    }
  }

  const trendCounts = { improved: 0, static: 0, less: 0 };
  for (const e of exercises) {
    if (e.weekTrend && trendCounts[e.weekTrend] !== undefined) {
      trendCounts[e.weekTrend]++;
    }
  }

  let derivedTrend = sess.weekTrend || null;
  if (!derivedTrend) {
    const { improved, staticCount: stc, less } = {
      improved: trendCounts.improved,
      staticCount: trendCounts.static,
      less: trendCounts.less
    };
    if (improved + stc + less > 0) {
      if (improved >= stc && improved >= less) derivedTrend = 'improved';
      else if (less > improved && less >= stc) derivedTrend = 'less';
      else derivedTrend = 'static';
    }
  }

  const record = {
    id: `sess-${Date.now()}`,
    workoutId: sess.workoutId,
    workoutTitle: `${workout.shortName} — ${workout.title}`,
    mode: workout.mode,
    completedAt: new Date().toISOString(),
    durationSec,
    deload: !!sess.deload,
    hiitDone: !!sess.hiitDone,
    weekTrend: derivedTrend,
    exercises
  };

  // Sync final set counts & reps to defaults for next week (skipped during deload)
  if (!sess.deload) {
    for (const e of exercises) {
      persistExerciseDefaults(e.exerciseId, e.sets);
    }
  }

  state.history.push(record);
  state.activeSession = null;
  saveState();

  const stats = computeSessionVolume(exercises);
  return { record, stats, prs, workout, trendCounts };
}

export function deleteHistoryItem(id) {
  state.history = state.history.filter((h) => h.id !== id);
  saveState();
}

export function exportBackupJson() {
  return JSON.stringify(state, null, 2);
}

export function importBackupJson(jsonText) {
  const parsed = JSON.parse(jsonText);
  if (!parsed || !Array.isArray(parsed.history)) {
    throw new Error('Invalid backup format');
  }
  state = {
    ...createDefaultState(),
    ...parsed,
    settings: { ...DEFAULT_SETTINGS, ...(parsed.settings || {}) },
    hiddenTags: parsed.hiddenTags || {},
    exerciseDefaults: parsed.exerciseDefaults || {}
  };
  saveState();
  return state;
}

export function resetAllData() {
  state = createDefaultState();
  saveState();
  return state;
}
