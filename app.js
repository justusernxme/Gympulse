// ============================================================================
// GymPulse — Main Mobile Application Controller
// ============================================================================

import {
  WORKOUT_PLANS,
  HIIT_SPEC,
  GUIDE_DATA,
  MUSCLE_GROUPS,
  getAllWorkouts,
  getWorkoutById
} from './data.js?v=7';

import {
  getState,
  setMode,
  updateSettings,
  setExerciseNote,
  isExerciseTagHidden,
  hideExerciseTag,
  restoreExerciseTag,
  getHiddenTagCount,
  restoreAllHiddenTags,
  formatWeight,
  parseInputToLb,
  getLatestExerciseLog,
  getExerciseHistorySeries,
  evaluateProgression,
  getAllProgressionReady,
  getWeeklyMuscleSets,
  getRecommendedNextWorkout,
  getWorkoutLastCompleted,
  getPlannedSetCount,
  startWorkoutSession,
  discardActiveSession,
  updateActiveSet,
  addSetToActive,
  removeSetFromActive,
  toggleActiveSwap,
  setActiveExerciseTrend,
  setHistorySessionTrend,
  getRecentTrendSummary,
  setActiveHiitDone,
  computeSessionVolume,
  finishActiveSession,
  deleteHistoryItem,
  exportBackupJson,
  importBackupJson,
  resetAllData
} from './store.js?v=7';

import {
  playTick,
  playCountdownBeep,
  playRestDone,
  playSprintStart,
  playWalkStart,
  playCheckHaptic,
  requestWakeLock,
  releaseWakeLock
} from './audio.js?v=7';

// ---------- UI Local State ----------
let currentTab = 'today'; // 'today' | 'progress' | 'guide' | 'workout'
let selectedChartExId = 'bb-bench-press';
let expandedCues = new Set();
let expandedHistory = new Set();
let elapsedInterval = null;
let toastTimer = null;

// Rest Timer State
const restTimer = {
  active: false,
  paused: false,
  totalSec: 90,
  remainingSec: 90,
  label: 'Rest',
  interval: null
};

// HIIT Timer State (shared between workout inline card & Guide tab)
const hiitTimer = {
  running: false,
  round: 1,
  totalRounds: HIIT_SPEC.rounds,
  phase: 'walk', // 'walk' | 'sprint' | 'done'
  phaseRemaining: HIIT_SPEC.walkSec,
  walkSec: HIIT_SPEC.walkSec,
  sprintSec: HIIT_SPEC.sprintSec,
  interval: null
};

// Tempo Pacer State
const tempoPacer = {
  running: false,
  pattern: '3-1-1', // lower-pause-up
  phaseIdx: 0, // 0=lower, 1=pause, 2=up
  secInPhase: 3,
  repsCompleted: 0,
  interval: null
};

// Timed Hold Modal State
const holdTimer = {
  running: false,
  totalSec: 30,
  remainingSec: 30,
  interval: null,
  exId: null,
  setIdx: null
};

// ---------- Helpers ----------
const $ = (sel) => document.querySelector(sel);

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtMMSS(sec) {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

function fmtDuration(sec) {
  const m = Math.floor(sec / 60);
  if (m >= 60) {
    const h = Math.floor(m / 60);
    return `${h}h ${m % 60}m`;
  }
  return `${m}m`;
}

function fmtShortDate(iso) {
  const d = new Date(iso);
  const now = new Date();
  const diffDays = Math.floor((now - d) / (1000 * 60 * 60 * 24));
  if (diffDays <= 0) return 'Today';
  if (diffDays === 1) return 'Yesterday';
  if (diffDays < 7) return `${diffDays}d ago`;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function trendChipHtml(trend, small = false) {
  if (!trend) return '';
  const map = {
    improved: { cls: 'success', text: '↑ Improved' },
    static: { cls: 'accent', text: '= Static' },
    less: { cls: 'warning', text: '↓ Less' }
  };
  const info = map[trend];
  if (!info) return '';
  const style = small ? 'style="font-size:9.5px;padding:2px 6px;margin-left:4px;"' : '';
  return `<span class="chip ${info.cls}" ${style}>${info.text}</span>`;
}

function trendFeedbackHtml(trend, ex) {
  if (!trend) return '';
  if (trend === 'improved') {
    return `<div class="trend-feedback improved"><strong>Nice progress!</strong> Keep adding 1 rep per set until all sets hit the top of ${escapeHtml(ex.repLabel)}, then bump weight.</div>`;
  }
  if (trend === 'static') {
    if (ex.id === 'bb-standing-ohp') {
      return `<div class="trend-feedback static"><strong>Stayed static:</strong> Try full 2.5–3 min rest, micro-load +2.5 lb, or tap <em>Plateau Swap</em> for a 2-week seated press block.</div>`;
    }
    return `<div class="trend-feedback static"><strong>Stayed static:</strong> Hold weight steady and aim for +1 rep next week. Check rest times, form, and sleep.</div>`;
  }
  return `<div class="trend-feedback less"><strong>Less than last week:</strong> Normal on off days. If this happens across 2 sessions, hold load constant and trim 1 set per lift.</div>`;
}

function showToast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 2400);
}

// ---------- Modal Sheet ----------
function openModal(html) {
  $('#modal-body').innerHTML = html;
  $('#modal-backdrop').classList.remove('hidden');
  $('#modal-sheet').classList.remove('hidden');
}

function closeModal() {
  stopHoldTimer();
  $('#modal-backdrop').classList.add('hidden');
  $('#modal-sheet').classList.add('hidden');
  $('#modal-body').innerHTML = '';
}

// ---------- Theme & Chrome Sync ----------
function syncChrome() {
  const st = getState();
  document.body.dataset.mode = st.mode;

  const isWorkout = currentTab === 'workout' && !!st.activeSession;
  $('#app-header').classList.toggle('hidden', isWorkout);
  $('#workout-header').classList.toggle('hidden', !isWorkout);
  $('#bottom-nav').classList.toggle('hidden', isWorkout);
  $('#main-content').classList.toggle('in-workout', isWorkout);
  $('#rest-timer-bar').classList.toggle('in-workout', isWorkout);

  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === currentTab);
  });

  if (!isWorkout) {
    const titleMap = {
      today: 'GymPulse',
      progress: 'Progress',
      guide: 'Timers & Guide'
    };
    const subMap = {
      today: st.mode === 'gym' ? '4-Day Upper / Lower Split' : 'Vacation BW + 30 lb Band',
      progress: 'Double Progression & Volume',
      guide: 'HIIT, Tempo & Recovery Rules'
    };
    $('#header-title').textContent = titleMap[currentTab] || 'GymPulse';
    $('#header-subtitle').textContent = subMap[currentTab] || '';

    const deloadActive = st.settings.deloadMode;
    $('#header-actions').innerHTML = `
      <button class="pill-toggle-mini ${deloadActive ? 'deload-on' : ''}" id="header-deload-btn" title="Toggle Deload Week">
        ${deloadActive ? 'Deload ON' : 'Deload'}
      </button>
    `;
    $('#header-deload-btn')?.addEventListener('click', () => {
      updateSettings({ deloadMode: !st.settings.deloadMode });
      showToast(st.settings.deloadMode ? 'Deload ON: ~40% fewer sets, 3–4 RIR' : 'Deload OFF: normal volume');
      renderCurrent();
    });
  } else {
    const workout = getWorkoutById(st.activeSession.workoutId);
    $('#workout-header-title').textContent = workout ? `${workout.shortName} • ${workout.title}` : 'Workout';
    updateWorkoutHeaderProgress();
  }
}

function updateWorkoutHeaderProgress() {
  const st = getState();
  if (!st.activeSession) return;
  let total = 0;
  let done = 0;
  for (const e of st.activeSession.exercises) {
    total += e.sets.length;
    done += e.sets.filter((s) => s.done).length;
  }
  const pct = total ? Math.round((done / total) * 100) : 0;
  $('#workout-progress-text').textContent = `${done} / ${total} sets`;
  $('#workout-progress-bar').style.width = `${pct}%`;

  const elapsed = Math.floor((Date.now() - new Date(st.activeSession.startedAt).getTime()) / 1000);
  $('#workout-elapsed').textContent = fmtMMSS(elapsed);
}

function startElapsedTicker() {
  clearInterval(elapsedInterval);
  elapsedInterval = setInterval(() => {
    if (currentTab === 'workout' && getState().activeSession) {
      updateWorkoutHeaderProgress();
    }
  }, 1000);
}

function switchTab(tab) {
  currentTab = tab;
  document.querySelectorAll('.view').forEach((v) => v.classList.remove('active'));
  $(`#view-${tab}`)?.classList.add('active');
  syncChrome();
  renderCurrent();
  $('#main-content').scrollTop = 0;
}

function renderCurrent() {
  syncChrome();
  if (currentTab === 'today') renderToday();
  else if (currentTab === 'progress') renderProgress();
  else if (currentTab === 'guide') renderGuide();
  else if (currentTab === 'workout') renderWorkout();
}

// ============================================================================
// REST TIMER
// ============================================================================
function startRestTimer(seconds, label = 'Rest') {
  clearInterval(restTimer.interval);
  restTimer.active = true;
  restTimer.paused = false;
  restTimer.totalSec = Math.max(10, Math.round(seconds));
  restTimer.remainingSec = restTimer.totalSec;
  restTimer.label = label;
  renderRestBar();

  restTimer.interval = setInterval(() => {
    if (restTimer.paused) return;
    restTimer.remainingSec -= 1;
    const st = getState().settings;
    if (restTimer.remainingSec <= 3 && restTimer.remainingSec > 0) {
      playCountdownBeep(st.soundEnabled, st.hapticsEnabled);
    }
    if (restTimer.remainingSec <= 0) {
      clearInterval(restTimer.interval);
      restTimer.active = false;
      playRestDone(st.soundEnabled, st.hapticsEnabled);
      showToast('Rest complete — hit your next set!');
      renderRestBar();
      return;
    }
    renderRestBar();
  }, 1000);
}

function stopRestTimer() {
  clearInterval(restTimer.interval);
  restTimer.active = false;
  restTimer.paused = false;
  renderRestBar();
}

function renderRestBar() {
  const bar = $('#rest-timer-bar');
  if (!restTimer.active) {
    bar.classList.add('hidden');
    return;
  }
  bar.classList.remove('hidden');
  $('#rest-bar-label').textContent = restTimer.paused ? 'Paused' : restTimer.label;
  $('#rest-bar-time').textContent = fmtMMSS(restTimer.remainingSec);
  const ratio = restTimer.totalSec ? Math.max(0, restTimer.remainingSec / restTimer.totalSec) : 0;
  $('#rest-bar-progress').style.transform = `scaleX(${ratio})`;
  const circ = 97.4;
  $('#rest-ring-fg').setAttribute('stroke-dashoffset', String(circ * (1 - ratio)));
  $('#rest-toggle-pause').textContent = restTimer.paused ? '▶' : '❚❚';
}

// ============================================================================
// HIIT WALK / SPRINT INTERVAL TIMER
// ============================================================================
function startOrResumeHIIT() {
  if (hiitTimer.phase === 'done') resetHIIT(false);
  if (hiitTimer.running) return;
  hiitTimer.running = true;
  const st = getState().settings;
  if (hiitTimer.round === 1 && hiitTimer.phase === 'walk' && hiitTimer.phaseRemaining === hiitTimer.walkSec) {
    playWalkStart(st.soundEnabled, st.hapticsEnabled);
  }
  clearInterval(hiitTimer.interval);
  hiitTimer.interval = setInterval(() => {
    hiitTimer.phaseRemaining -= 1;
    const cfg = getState().settings;
    if (hiitTimer.phaseRemaining <= 3 && hiitTimer.phaseRemaining > 0) {
      playCountdownBeep(cfg.soundEnabled, cfg.hapticsEnabled);
    }
    if (hiitTimer.phaseRemaining <= 0) {
      if (hiitTimer.phase === 'walk') {
        hiitTimer.phase = 'sprint';
        hiitTimer.phaseRemaining = hiitTimer.sprintSec;
        playSprintStart(cfg.soundEnabled, cfg.hapticsEnabled);
      } else {
        if (hiitTimer.round >= hiitTimer.totalRounds) {
          hiitTimer.phase = 'done';
          hiitTimer.running = false;
          hiitTimer.phaseRemaining = 0;
          clearInterval(hiitTimer.interval);
          playRestDone(cfg.soundEnabled, cfg.hapticsEnabled);
          if (getState().activeSession) {
            setActiveHiitDone(true);
          }
          showToast('HIIT Complete — 5 rounds done!');
        } else {
          hiitTimer.round += 1;
          hiitTimer.phase = 'walk';
          hiitTimer.phaseRemaining = hiitTimer.walkSec;
          playWalkStart(cfg.soundEnabled, cfg.hapticsEnabled);
        }
      }
    }
    updateHIITDom();
  }, 1000);
  updateHIITDom();
}

function pauseHIIT() {
  hiitTimer.running = false;
  clearInterval(hiitTimer.interval);
  updateHIITDom();
}

function resetHIIT(reRender = true) {
  hiitTimer.running = false;
  clearInterval(hiitTimer.interval);
  hiitTimer.round = 1;
  hiitTimer.phase = 'walk';
  hiitTimer.phaseRemaining = hiitTimer.walkSec;
  if (reRender) updateHIITDom();
}

function skipHIITPhase() {
  if (hiitTimer.phase === 'done') return;
  const cfg = getState().settings;
  if (hiitTimer.phase === 'walk') {
    hiitTimer.phase = 'sprint';
    hiitTimer.phaseRemaining = hiitTimer.sprintSec;
    playSprintStart(cfg.soundEnabled, cfg.hapticsEnabled);
  } else if (hiitTimer.round >= hiitTimer.totalRounds) {
    hiitTimer.phase = 'done';
    hiitTimer.running = false;
    hiitTimer.phaseRemaining = 0;
    clearInterval(hiitTimer.interval);
    if (getState().activeSession) setActiveHiitDone(true);
    playRestDone(cfg.soundEnabled, cfg.hapticsEnabled);
  } else {
    hiitTimer.round += 1;
    hiitTimer.phase = 'walk';
    hiitTimer.phaseRemaining = hiitTimer.walkSec;
    playWalkStart(cfg.soundEnabled, cfg.hapticsEnabled);
  }
  updateHIITDom();
}

function buildHIITCardHtml(showMoveNote = false) {
  const doneInSession = getState().activeSession?.hiitDone;
  const totalPhaseSec = hiitTimer.phase === 'sprint' ? hiitTimer.sprintSec : hiitTimer.walkSec;
  const pct = hiitTimer.phase === 'done' ? 1 : (totalPhaseSec ? hiitTimer.phaseRemaining / totalPhaseSec : 0);
  const circ = 251.2;
  const phaseClass = hiitTimer.phase === 'sprint' ? 'phase-sprint' : (hiitTimer.phase === 'walk' ? 'phase-walk' : '');
  const label = hiitTimer.phase === 'done' ? 'DONE' : hiitTimer.phase.toUpperCase();
  const dots = Array.from({ length: hiitTimer.totalRounds }, (_, i) => {
    const r = i + 1;
    const cls = hiitTimer.phase === 'done' || r < hiitTimer.round ? 'done' : (r === hiitTimer.round ? 'active' : '');
    return `<div class="hiit-dot ${cls}"></div>`;
  }).join('');

  return `
    <div class="hiit-card ${phaseClass}" data-hiit-widget>
      <div class="hiit-head">
        <div>
          <div class="hiit-title">Walk / Sprint Intervals</div>
          <div class="history-date">${hiitTimer.totalRounds} rounds • 1m 30s walk / 30s sprint (10 min)</div>
        </div>
        ${doneInSession ? `<span class="chip success">Logged ✓</span>` : `<span class="chip purple">HIIT</span>`}
      </div>
      ${showMoveNote ? `<div class="ex-cue-box" style="margin-bottom:8px;"><strong>Placement:</strong> Keep sprints after lifting, or move 1–2 sessions to Friday/Saturday if quads feel heavy.</div>` : ''}
      <div class="hiit-display">
        <div class="hiit-ring-wrap">
          <svg viewBox="0 0 92 92">
            <circle class="hiit-ring-bg" cx="46" cy="46" r="40" />
            <circle class="hiit-ring-fg" cx="46" cy="46" r="40" stroke-dasharray="${circ}" stroke-dashoffset="${circ * (1 - pct)}" />
          </svg>
          <div class="hiit-ring-center">
            <div class="hiit-time tabular" data-hiit-time>${fmtMMSS(hiitTimer.phaseRemaining)}</div>
            <div class="hiit-phase-label" data-hiit-phase>${label}</div>
          </div>
        </div>
        <div class="hiit-info">
          <div class="hiit-round-text" data-hiit-round>
            ${hiitTimer.phase === 'done' ? 'All 5 rounds complete!' : `Round ${hiitTimer.round} of ${hiitTimer.totalRounds}`}
          </div>
          <div class="hiit-sub-text" data-hiit-sub>
            ${hiitTimer.phase === 'walk' ? 'Steady recovery walk. Next: 30s sprint.' : (hiitTimer.phase === 'sprint' ? 'Fast controlled sprint! Push pace.' : 'Great conditioning finisher.')}
          </div>
          <div class="hiit-dots" data-hiit-dots>${dots}</div>
        </div>
      </div>
      <div class="hiit-controls three">
        <button class="btn-primary" style="padding:10px 12px;font-size:13.5px;" data-hiit-action="toggle">
          ${hiitTimer.running ? 'Pause' : (hiitTimer.phase === 'done' ? 'Restart' : 'Start')}
        </button>
        <button class="btn-secondary" style="padding:10px 10px;font-size:13px;" data-hiit-action="skip">Next</button>
        <button class="btn-secondary" style="padding:10px 10px;font-size:13px;" data-hiit-action="reset">Reset</button>
      </div>
      ${showMoveNote && !doneInSession ? `
        <button class="mini-action-btn" style="margin-top:9px;width:100%;justify-content:center;" data-hiit-action="mark-done">
          Mark HIIT Done (skip timer)
        </button>` : ''}
    </div>
  `;
}

function updateHIITDom() {
  document.querySelectorAll('[data-hiit-widget]').forEach((el) => {
    const showMove = currentTab === 'workout';
    const wrapper = document.createElement('div');
    wrapper.innerHTML = buildHIITCardHtml(showMove);
    el.replaceWith(wrapper.firstElementChild);
  });
  bindHIITButtons();
}

function bindHIITButtons() {
  document.querySelectorAll('[data-hiit-action]').forEach((btn) => {
    btn.onclick = () => {
      const act = btn.dataset.hiitAction;
      if (act === 'toggle') {
        if (hiitTimer.running) pauseHIIT();
        else startOrResumeHIIT();
      } else if (act === 'skip') skipHIITPhase();
      else if (act === 'reset') resetHIIT();
      else if (act === 'mark-done') {
        setActiveHiitDone(true);
        showToast('HIIT marked complete');
        updateHIITDom();
      }
    };
  });
}

// ============================================================================
// TEMPO PACER (3s Eccentric Vacation / Controlled Lowering Trainer)
// ============================================================================
function getTempoParts(pat = tempoPacer.pattern) {
  const [l, p, u] = pat.split('-').map(Number);
  return [
    { label: 'Lower', sec: l || 3 },
    { label: 'Pause', sec: p ?? 0 },
    { label: 'Lift', sec: u || 1 }
  ];
}

function toggleTempoPacer() {
  if (tempoPacer.running) {
    stopTempoPacer();
    return;
  }
  const parts = getTempoParts();
  tempoPacer.running = true;
  tempoPacer.phaseIdx = 0;
  tempoPacer.secInPhase = parts[0].sec;
  tempoPacer.repsCompleted = 0;
  playTick(getState().settings.soundEnabled);
  clearInterval(tempoPacer.interval);
  tempoPacer.interval = setInterval(() => {
    const pList = getTempoParts();
    tempoPacer.secInPhase -= 1;
    if (tempoPacer.secInPhase <= 0) {
      let nextIdx = tempoPacer.phaseIdx + 1;
      if (nextIdx < pList.length && pList[nextIdx].sec === 0) nextIdx++;
      if (nextIdx >= pList.length) {
        tempoPacer.repsCompleted += 1;
        nextIdx = 0;
      }
      tempoPacer.phaseIdx = nextIdx;
      tempoPacer.secInPhase = pList[nextIdx].sec;
      playCountdownBeep(getState().settings.soundEnabled, false);
    } else {
      playTick(getState().settings.soundEnabled);
    }
    updateTempoDom();
  }, 1000);
  updateTempoDom();
}

function stopTempoPacer() {
  tempoPacer.running = false;
  clearInterval(tempoPacer.interval);
  updateTempoDom();
}

function buildTempoCardHtml() {
  const parts = getTempoParts();
  return `
    <div class="card" data-tempo-widget>
      <div class="hiit-head" style="margin-bottom:6px;">
        <div>
          <div class="hiit-title">Tempo Eccentric Pacer</div>
          <div class="history-date">Slow 3s lowering for maximum tension on BW & 30 lb band</div>
        </div>
        <span class="chip success tabular">${tempoPacer.repsCompleted} reps</span>
      </div>
      <div class="preset-row" style="margin-top:6px;">
        ${['3-0-1', '3-1-1', '2-2-1'].map((pat) => `
          <button class="preset-btn" data-tempo-pat="${pat}" style="${tempoPacer.pattern === pat ? 'border-color:var(--accent);background:var(--accent-soft);color:var(--accent);' : ''}">
            ${pat}
          </button>
        `).join('')}
      </div>
      <div class="tempo-bars">
        ${parts.map((pt, i) => `
          <div class="tempo-bar ${tempoPacer.running && tempoPacer.phaseIdx === i ? 'active' : ''}">
            <div class="tempo-bar-sec tabular">${tempoPacer.running && tempoPacer.phaseIdx === i ? tempoPacer.secInPhase : pt.sec}s</div>
            <div class="tempo-bar-label">${pt.label}</div>
          </div>
        `).join('')}
      </div>
      <button class="btn-primary" style="padding:10px 14px;font-size:13.5px;" data-tempo-toggle>
        ${tempoPacer.running ? 'Stop Pacer' : 'Start Tempo Pacer'}
      </button>
    </div>
  `;
}

function updateTempoDom() {
  document.querySelectorAll('[data-tempo-widget]').forEach((el) => {
    const w = document.createElement('div');
    w.innerHTML = buildTempoCardHtml();
    el.replaceWith(w.firstElementChild);
  });
  bindTempoButtons();
}

function bindTempoButtons() {
  document.querySelectorAll('[data-tempo-pat]').forEach((b) => {
    b.onclick = () => {
      tempoPacer.pattern = b.dataset.tempoPat;
      if (tempoPacer.running) {
        stopTempoPacer();
      } else {
        updateTempoDom();
      }
    };
  });
  document.querySelectorAll('[data-tempo-toggle]').forEach((b) => {
    b.onclick = () => toggleTempoPacer();
  });
}

// ============================================================================
// HOLD TIMER MODAL (for Dead Bug / Hollow Body Hold 30s)
// ============================================================================
function openHoldTimerModal(exId, setIdx, targetSec = 30, exName = 'Core Hold') {
  holdTimer.exId = exId;
  holdTimer.setIdx = setIdx;
  holdTimer.totalSec = targetSec;
  holdTimer.remainingSec = targetSec;
  holdTimer.running = false;
  clearInterval(holdTimer.interval);

  const renderInner = () => {
    const pct = holdTimer.totalSec ? holdTimer.remainingSec / holdTimer.totalSec : 0;
    const circ = 251.2;
    openModal(`
      <h2 class="modal-title">${escapeHtml(exName)}</h2>
      <p class="modal-sub">Set ${setIdx + 1} • Keep lower back flat against the floor</p>
      <div style="display:flex;justify-content:center;padding:12px 0;">
        <div class="hiit-ring-wrap" style="width:150px;height:150px;">
          <svg viewBox="0 0 92 92">
            <circle class="hiit-ring-bg" cx="46" cy="46" r="40" />
            <circle class="hiit-ring-fg" style="stroke:var(--success);" cx="46" cy="46" r="40" stroke-dasharray="${circ}" stroke-dashoffset="${circ * (1 - pct)}" />
          </svg>
          <div class="hiit-ring-center">
            <div class="tabular" style="font-size:34px;font-weight:800;">${holdTimer.remainingSec}s</div>
            <div class="hiit-phase-label">${holdTimer.running ? 'HOLD' : 'READY'}</div>
          </div>
        </div>
      </div>
      <div class="hiit-controls">
        <button class="btn-primary" id="hold-toggle-btn">${holdTimer.running ? 'Pause' : 'Start Hold'}</button>
        <button class="btn-secondary" id="hold-done-btn">Complete Set</button>
      </div>
    `);
    $('#hold-toggle-btn').onclick = () => {
      if (holdTimer.running) {
        holdTimer.running = false;
        clearInterval(holdTimer.interval);
        renderInner();
      } else {
        holdTimer.running = true;
        renderInner();
        holdTimer.interval = setInterval(() => {
          holdTimer.remainingSec -= 1;
          const cfg = getState().settings;
          if (holdTimer.remainingSec <= 3 && holdTimer.remainingSec > 0) {
            playCountdownBeep(cfg.soundEnabled, cfg.hapticsEnabled);
          }
          if (holdTimer.remainingSec <= 0) {
            stopHoldTimer();
            playRestDone(cfg.soundEnabled, cfg.hapticsEnabled);
            completeHoldSet();
            return;
          }
          renderInner();
        }, 1000);
      }
    };
    $('#hold-done-btn').onclick = () => completeHoldSet();
  };

  const completeHoldSet = () => {
    updateActiveSet(exId, setIdx, { holdSec: holdTimer.totalSec, done: true });
    closeModal();
    if (getState().settings.autoStartRest) {
      startRestTimer(60, 'Core Hold Rest');
    }
    renderWorkout();
  };

  renderInner();
}

function stopHoldTimer() {
  clearInterval(holdTimer.interval);
  holdTimer.running = false;
}

// ============================================================================
// VIEW 1: TODAY / WORKOUTS
// ============================================================================
function renderToday() {
  const st = getState();
  const mode = st.mode;
  const plans = WORKOUT_PLANS[mode];
  const next = getRecommendedNextWorkout(mode);
  const readyAll = getAllProgressionReady();
  const weekStats = getWeeklyMuscleSets();
  const totalSetsNext = next.exercises.reduce((acc, e) => acc + getPlannedSetCount(e), 0);
  const nextReadyCount = next.exercises.filter((e) => evaluateProgression(e).status === 'ready').length;

  let activeBannerHtml = '';
  if (st.activeSession) {
    const aw = getWorkoutById(st.activeSession.workoutId);
    const doneSets = st.activeSession.exercises.reduce((a, e) => a + e.sets.filter((s) => s.done).length, 0);
    const totSets = st.activeSession.exercises.reduce((a, e) => a + e.sets.length, 0);
    activeBannerHtml = `
      <div class="resume-banner">
        <div class="resume-banner-info">
          <div class="resume-badge"><span class="pulse-dot"></span> Workout in Progress</div>
          <div class="resume-title">${escapeHtml(aw?.shortName || '')} — ${escapeHtml(aw?.title || '')}</div>
          <div class="resume-sub tabular">${doneSets} / ${totSets} sets completed</div>
        </div>
        <button class="resume-cta" id="resume-session-btn">Resume</button>
      </div>
    `;
  }

  const deloadBanner = st.settings.deloadMode
    ? `<div class="notice-banner"><span>⚡</span><div><strong>Deload Mode Active:</strong> Working sets reduced by ~40% and target RIR shifted to <strong>3–4 RIR</strong> for recovery (every 6–8 weeks).</div></div>`
    : '';

  const vacBanner = mode === 'vacation'
    ? `<div class="notice-banner emerald"><span>🧳</span><div><strong>170 lb BW + 30 lb Band:</strong> Use a slow <strong>3-second lowering</strong> phase on every rep so sets finish at 1–2 RIR.</div></div>`
    : '';

  const weekStripHtml = plans.map((w) => {
    const last = getWorkoutLastCompleted(w.id);
    const daysSince = last ? Math.floor((Date.now() - new Date(last.completedAt).getTime()) / 86400000) : 99;
    const isDone = last && daysSince <= 6;
    const isNext = w.id === next.id;
    return `
      <div class="week-pill ${isDone ? 'done' : ''} ${isNext ? 'next' : ''}" data-preview-id="${w.id}">
        <div class="week-pill-day">${escapeHtml(mode === 'gym' ? w.dayLabel.slice(0, 3) : w.shortName)}</div>
        <div class="week-pill-name">${escapeHtml(mode === 'gym' ? w.shortName : (w.id === 'vac-day-a' ? 'Lower/Push' : 'Full Flow'))}</div>
        <div class="week-pill-status">${isDone ? '✓ Done' : (isNext ? 'Up next' : 'Pending')}</div>
      </div>
    `;
  }).join('');

  const dayCardsHtml = plans.map((w) => {
    const last = getWorkoutLastCompleted(w.id);
    const setSum = w.exercises.reduce((a, e) => a + getPlannedSetCount(e), 0);
    const readyCount = w.exercises.filter((e) => evaluateProgression(e).status === 'ready').length;
    const hasSwap = w.exercises.some((e) => e.tag === 'Plateau Fix' && !isExerciseTagHidden(e.id));
    const hasUni = w.exercises.some((e) => e.type === 'unilateral' || e.type === 'bw-unilateral');

    return `
      <div class="day-card" data-preview-id="${w.id}">
        <div class="day-card-top">
          <div>
            <div class="day-card-day">${escapeHtml(w.dayLabel)} ${w.hasHIIT ? '• + HIIT' : ''}</div>
            <div class="day-card-title">${escapeHtml(w.title)} — ${escapeHtml(w.focus)}</div>
            <div class="day-card-focus">${escapeHtml(w.subtitle)}</div>
          </div>
          ${last ? `<span class="chip success" style="font-size:10px;">${escapeHtml(fmtShortDate(last.completedAt))}</span>` : ''}
        </div>
        <div class="day-card-chips">
          <span class="chip">${w.exercises.length} lifts</span>
          <span class="chip">${setSum} sets</span>
          ${readyCount > 0 ? `<span class="chip success">${readyCount} ready to ↑</span>` : ''}
          ${hasUni ? `<span class="chip purple">R/L match</span>` : ''}
          ${hasSwap ? `<span class="chip warning chip-dismiss">OHP plateau fix <button type="button" class="chip-x" data-hide-tag="bb-standing-ohp" data-tag-label="Plateau Fix" aria-label="Remove Plateau Fix tag">×</button></span>` : ''}
          ${w.hasHIIT ? `<span class="chip accent">10m HIIT</span>` : ''}
        </div>
        <div class="day-card-footer">
          <span>${last ? `Last: ${fmtDuration(last.durationSec)}${last.hiitDone ? ' + HIIT' : ''}` : 'Not logged yet'}</span>
          <button class="day-card-preview-btn" data-start-id="${w.id}">Start →</button>
        </div>
      </div>
    `;
  }).join('');

  $('#view-today').innerHTML = `
    <div class="mode-switch" role="tablist" aria-label="Workout Plan Mode">
      <button class="mode-btn ${mode === 'gym' ? 'active' : ''}" data-mode-pick="gym">
        <span class="mode-dot gym"></span> Gym Split (4-Day)
      </button>
      <button class="mode-btn ${mode === 'vacation' ? 'active' : ''}" data-mode-pick="vacation">
        <span class="mode-dot vacation"></span> Vacation (Band)
      </button>
    </div>

    ${activeBannerHtml}
    ${deloadBanner}
    ${vacBanner}

    <div class="hero-card">
      <div class="hero-eyebrow">
        <span class="chip accent">Up Next • ${escapeHtml(next.dayLabel)}</span>
        ${nextReadyCount > 0 ? `<span class="chip success">${nextReadyCount} ready to bump ↑</span>` : `<span class="chip">${mode === 'gym' ? '1–2 RIR' : '3s Eccentric'}</span>`}
      </div>
      <h2 class="hero-title">${escapeHtml(next.title)} — ${escapeHtml(next.focus)}</h2>
      <p class="hero-subtitle">${escapeHtml(next.subtitle)}</p>
      <div class="hero-stats">
        <div class="hero-stat">
          <div class="hero-stat-val tabular">${next.exercises.length}</div>
          <div class="hero-stat-label">Exercises</div>
        </div>
        <div class="hero-stat">
          <div class="hero-stat-val tabular">${totalSetsNext}</div>
          <div class="hero-stat-label">${st.settings.deloadMode ? 'Deload Sets' : 'Target Sets'}</div>
        </div>
        <div class="hero-stat">
          <div class="hero-stat-val tabular">${next.hasHIIT ? '10m' : '~45m'}</div>
          <div class="hero-stat-label">${next.hasHIIT ? 'HIIT Option' : 'Est. Time'}</div>
        </div>
      </div>
      <button class="btn-primary" id="hero-start-btn">
        Start ${escapeHtml(next.shortName)} Workout
      </button>
    </div>

    <div class="section-head">
      <h3 class="section-title">${mode === 'gym' ? 'Weekly Rotation' : 'Travel Rhythm (2–3×/wk)'}</h3>
      ${mode === 'gym' ? `<span class="section-link">${readyAll.length} lifts ready ↑</span>` : `<span class="section-link">${weekStats.sessionCount} gym logs</span>`}
    </div>

    <div class="week-strip ${mode === 'vacation' ? 'two-col' : ''}">
      ${weekStripHtml}
    </div>

    <div class="section-head" style="margin-top:4px;">
      <h3 class="section-title">${mode === 'gym' ? 'All Gym Days' : 'Vacation Days'}</h3>
      <span class="history-date">Tap card to preview</span>
    </div>

    ${dayCardsHtml}
  `;

  // Bind listeners
  document.querySelectorAll('[data-mode-pick]').forEach((b) => {
    b.onclick = () => {
      setMode(b.dataset.modePick);
      renderToday();
    };
  });

  $('#resume-session-btn')?.addEventListener('click', () => switchTab('workout'));
  $('#hero-start-btn')?.addEventListener('click', () => handleStartWorkout(next.id));

  document.querySelectorAll('[data-start-id]').forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      handleStartWorkout(btn.dataset.startId);
    };
  });

  document.querySelectorAll('[data-preview-id]').forEach((card) => {
    card.onclick = () => openWorkoutPreview(card.dataset.previewId);
  });

  document.querySelectorAll('[data-hide-tag]').forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      const exId = btn.dataset.hideTag;
      const label = btn.dataset.tagLabel || 'tag';
      hideExerciseTag(exId);
      showToast(`Removed "${label}" tag`);
      renderToday();
    };
  });
}

function handleStartWorkout(workoutId) {
  const st = getState();
  if (st.activeSession && st.activeSession.workoutId !== workoutId) {
    const cur = getWorkoutById(st.activeSession.workoutId);
    const next = getWorkoutById(workoutId);
    openModal(`
      <h2 class="modal-title">Switch active workout?</h2>
      <p class="modal-sub">You already have <strong>${escapeHtml(cur?.shortName || 'a workout')}</strong> in progress.</p>
      <button class="btn-primary" id="modal-resume-cur">Resume ${escapeHtml(cur?.shortName || 'Current')}</button>
      <button class="btn-danger-soft" id="modal-discard-start">Discard & Start ${escapeHtml(next?.shortName || 'New')}</button>
    `);
    $('#modal-resume-cur').onclick = () => {
      closeModal();
      switchTab('workout');
    };
    $('#modal-discard-start').onclick = () => {
      closeModal();
      startWorkoutSession(workoutId);
      requestWakeLock(getState().settings.keepAwake);
      switchTab('workout');
    };
    return;
  }

  if (!st.activeSession) {
    startWorkoutSession(workoutId);
  }
  requestWakeLock(getState().settings.keepAwake);
  switchTab('workout');
}

function openWorkoutPreview(workoutId) {
  const w = getWorkoutById(workoutId);
  if (!w) return;
  const st = getState();
  const rows = w.exercises.map((ex) => {
    const ev = evaluateProgression(ex);
    const setCount = getPlannedSetCount(ex);
    return `
      <div class="preview-row">
        <div>
          <div class="preview-name">${escapeHtml(ex.name)} ${ev.status === 'ready' ? '<span style="color:#34d399;font-size:11px;">↑</span>' : ''}</div>
          <div class="preview-cue">${escapeHtml(ex.targetMuscle)} • ${escapeHtml(ex.loggedText || ex.cue)}</div>
        </div>
        <div class="preview-rx">
          <div>${setCount} × ${escapeHtml(ex.repLabel)}</div>
          <div class="preview-rest">${escapeHtml(ex.restLabel)}</div>
        </div>
      </div>
    `;
  }).join('');

  openModal(`
    <h2 class="modal-title">${escapeHtml(w.dayLabel)} — ${escapeHtml(w.title)}</h2>
    <p class="modal-sub">${escapeHtml(w.focus)} • ${escapeHtml(w.subtitle)}</p>
    <div class="preview-list">${rows}</div>
    ${w.hasHIIT ? `<div class="notice-banner info"><span>🏃</span><div><strong>Optional HIIT:</strong> 5 rounds (1m 30s walk / 30s sprint). ${escapeHtml(w.hiitNote || '')}</div></div>` : ''}
    <button class="btn-primary" id="preview-start-btn">Start ${escapeHtml(w.shortName)}</button>
  `);
  $('#preview-start-btn').onclick = () => {
    closeModal();
    handleStartWorkout(w.id);
  };
}

// ============================================================================
// VIEW 2: ACTIVE WORKOUT LOGGER
// ============================================================================
function renderWorkout() {
  const st = getState();
  if (!st.activeSession) {
    switchTab('today');
    return;
  }
  const workout = getWorkoutById(st.activeSession.workoutId);
  const unit = st.settings.unit;

  const cardsHtml = st.activeSession.exercises.map((ae) => {
    const ex = workout.exercises.find((e) => e.id === ae.exerciseId);
    if (!ex) return '';
    const ev = evaluateProgression(ex);
    const last = getLatestExerciseLog(ex.id);
    const isCueOpen = expandedCues.has(ex.id);
    const allDone = ae.sets.length > 0 && ae.sets.every((s) => s.done);
    const isUni = ex.type === 'unilateral';
    const isBwUni = ex.type === 'bw-unilateral';
    const isBw = ex.type === 'bw';
    const isTimed = ex.type === 'timed';

    const displayName = ae.swapped && ex.swapOption ? ex.swapOption : ex.name;

    // Previous log compact summary
    let prevText = ex.loggedText || 'No prior log';
    if (last && last.entry?.sets?.length) {
      const done = last.entry.sets.filter((s) => s.done);
      if (done.length) {
        prevText = done.map((s) => {
          if (isTimed) return `${s.holdSec || ex.holdSec}s`;
          if (isBwUni) return `R${s.repsR}/L${s.repsL}`;
          if (isBw) return `${s.reps}`;
          const wStr = s.weight > 0 ? formatWeight(s.weight, unit) : 'BW';
          if (isUni) return `${wStr}×R${s.repsR}/L${s.repsL}`;
          return `${wStr}×${s.reps}`;
        }).join(', ');
      }
    }

    // Check unilateral mismatch in current active sets
    let uniWarningHtml = '';
    if (isUni || isBwUni) {
      const mismatched = ae.sets.find((s) => Number(s.repsR) !== Number(s.repsL));
      if (mismatched) {
        const cap = Math.min(Number(mismatched.repsR) || 0, Number(mismatched.repsL) || 0);
        const weak = Number(mismatched.repsR) < Number(mismatched.repsL) ? 'Right' : 'Left';
        uniWarningHtml = `<div class="uni-warning">⚖️ <strong>Unilateral cap:</strong> ${weak} side is lower (${cap} reps). Match both sides at ${cap} reps before progressing.</div>`;
      }
    }

    // Table layout uses touch-friendly +/- steppers inside each set card
    const rirOptions = [0, 1, 2, 3, 4];
    const weightStepLb = ex.incrementLb || 5;
    const weightStepDisp = unit === 'kg'
      ? (weightStepLb <= 2.5 ? 1 : (weightStepLb >= 10 ? 5 : 2.5))
      : weightStepLb;

    const makeStepper = ({ label, field, value, step, placeholder = '0', inputMode = 'numeric', isDecimal = false, weak = false, exId, idx }) => `
      <div class="stepper-wrap">
        ${label ? `<span class="stepper-tag">${label}</span>` : ''}
        <div class="stepper ${weak ? 'uni-weak' : ''}">
          <button type="button" class="step-btn" data-step-ex="${exId}" data-step-idx="${idx}" data-step-field="${field}" data-step-dir="-1" data-step-amt="${step}" aria-label="Decrease ${field}">−</button>
          <input class="stepper-input" type="number" ${isDecimal ? 'step="0.5"' : 'step="1"'} inputmode="${inputMode}" placeholder="${placeholder}" value="${value}" data-ex="${exId}" data-idx="${idx}" data-field="${field}" aria-label="${field}" />
          <button type="button" class="step-btn" data-step-ex="${exId}" data-step-idx="${idx}" data-step-field="${field}" data-step-dir="1" data-step-amt="${step}" aria-label="Increase ${field}">+</button>
        </div>
      </div>
    `;

    const setRowsHtml = ae.sets.map((s, idx) => {
      const rirSel = `
        <div class="stepper-wrap">
          <span class="stepper-tag" style="text-align:center;">RIR</span>
          <select class="rir-select" style="height:36px;" data-ex="${ex.id}" data-idx="${idx}" data-field="rir" aria-label="RIR">
            ${rirOptions.map((v) => `<option value="${v}" ${Number(s.rir) === v ? 'selected' : ''}>${v === 4 ? '4+' : v}</option>`).join('')}
          </select>
        </div>
      `;
      const checkBtn = `
        <div class="stepper-wrap">
          <span class="stepper-tag" style="opacity:0;">✓</span>
          <button class="check-btn ${s.done ? 'checked' : ''}" style="height:36px;width:38px;" data-check="${ex.id}" data-idx="${idx}" aria-label="Complete set">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">
              <polyline points="20 6 9 17 4 12"/>
            </svg>
          </button>
        </div>
      `;

      if (isUni) {
        const wDisp = s.weight > 0 ? formatWeight(s.weight, unit) : '';
        const rWeak = Number(s.repsR) < Number(s.repsL);
        const lWeak = Number(s.repsL) < Number(s.repsR);
        return `
          <div class="set-card-row ${s.done ? 'done' : ''}">
            <div class="set-card-top">
              <div class="set-num tabular" style="padding-top:12px;">${idx + 1}</div>
              ${makeStepper({ label: `Weight (${unit}) · ±${weightStepDisp}`, field: 'weight', value: wDisp, step: weightStepDisp, placeholder: ex.weightPlaceholder || '0', inputMode: 'decimal', isDecimal: true, exId: ex.id, idx })}
              ${rirSel}
              ${checkBtn}
            </div>
            <div class="set-card-bottom">
              <div></div>
              <div class="set-card-bottom-grid">
                ${makeStepper({ label: 'Right Reps', field: 'repsR', value: s.repsR ?? '', step: 1, weak: rWeak, exId: ex.id, idx })}
                ${makeStepper({ label: 'Left Reps', field: 'repsL', value: s.repsL ?? '', step: 1, weak: lWeak, exId: ex.id, idx })}
              </div>
            </div>
          </div>
        `;
      }

      if (isBwUni) {
        const rWeak = Number(s.repsR) < Number(s.repsL);
        const lWeak = Number(s.repsL) < Number(s.repsR);
        return `
          <div class="set-card-row ${s.done ? 'done' : ''}">
            <div class="set-card-top">
              <div class="set-num tabular" style="padding-top:12px;">${idx + 1}</div>
              ${makeStepper({ label: 'Right Reps', field: 'repsR', value: s.repsR ?? '', step: 1, weak: rWeak, exId: ex.id, idx })}
              ${rirSel}
              ${checkBtn}
            </div>
            <div class="set-card-bottom">
              <div></div>
              <div class="set-card-bottom-grid single">
                ${makeStepper({ label: 'Left Reps', field: 'repsL', value: s.repsL ?? '', step: 1, weak: lWeak, exId: ex.id, idx })}
              </div>
            </div>
          </div>
        `;
      }

      if (isBw) {
        return `
          <div class="set-card-row ${s.done ? 'done' : ''}">
            <div class="set-card-top">
              <div class="set-num tabular" style="padding-top:12px;">${idx + 1}</div>
              ${makeStepper({ label: 'Reps', field: 'reps', value: s.reps ?? '', step: 1, exId: ex.id, idx })}
              ${rirSel}
              ${checkBtn}
            </div>
          </div>
        `;
      }

      if (isTimed) {
        const secVal = s.holdSec || ex.holdSec || 30;
        return `
          <div class="set-card-row ${s.done ? 'done' : ''}">
            <div class="set-card-top">
              <div class="set-num tabular" style="padding-top:12px;">${idx + 1}</div>
              <div class="hold-row-inline">
                ${makeStepper({ label: 'Hold (sec)', field: 'holdSec', value: secVal, step: 5, exId: ex.id, idx })}
                <div class="stepper-wrap">
                  <span class="stepper-tag" style="opacity:0;">Go</span>
                  <button class="hold-btn" style="height:36px;" data-hold="${ex.id}" data-idx="${idx}" data-sec="${secVal}">⏱ Go</button>
                </div>
              </div>
              ${rirSel}
              ${checkBtn}
            </div>
          </div>
        `;
      }

      const wDisp = s.weight > 0 ? formatWeight(s.weight, unit) : '';
      return `
        <div class="set-card-row ${s.done ? 'done' : ''}">
          <div class="set-card-top">
            <div class="set-num tabular" style="padding-top:12px;">${idx + 1}</div>
            ${makeStepper({ label: `Weight (${unit}) · ±${weightStepDisp}`, field: 'weight', value: wDisp, step: weightStepDisp, placeholder: ex.weightPlaceholder || '0', inputMode: 'decimal', isDecimal: true, exId: ex.id, idx })}
            ${rirSel}
            ${checkBtn}
          </div>
          <div class="set-card-bottom">
            <div></div>
            <div class="set-card-bottom-grid single">
              ${makeStepper({ label: 'Reps', field: 'reps', value: s.reps ?? '', step: 1, exId: ex.id, idx })}
            </div>
          </div>
        </div>
      `;
    }).join('');

    const tagHidden = isExerciseTagHidden(ex.id);
    const badgeChip = ex.tag && !tagHidden
      ? `<span class="chip ${ex.tagType || 'accent'} chip-dismiss">${escapeHtml(ex.tag)} <button type="button" class="chip-x" data-hide-ex-tag="${ex.id}" data-tag-label="${escapeHtml(ex.tag)}" aria-label="Remove ${escapeHtml(ex.tag)} tag">×</button></span>`
      : '';
    const progChip = ev.status === 'ready' ? `<span class="chip success">↑ ${escapeHtml(ev.badge)}</span>` : '';
    const deloadChip = st.activeSession.deload ? `<span class="chip warning">Deload 3–4 RIR</span>` : '';

    return `
      <article class="exercise-card ${allDone ? 'all-done' : ''}" id="card-${ex.id}">
        <div class="ex-head">
          <div class="ex-title-wrap">
            <h3 class="ex-name">${escapeHtml(displayName)}</h3>
            <div class="ex-meta">
              <span>${escapeHtml(ex.targetMuscle)}</span>
              <span>•</span>
              <span class="tabular">${escapeHtml(ex.repLabel)}</span>
              <span>•</span>
              <span>${st.activeSession.deload ? '3–4 RIR' : escapeHtml(ex.rirTarget)}</span>
              <span>•</span>
              <span>${escapeHtml(ex.restLabel)}</span>
            </div>
            ${(badgeChip || progChip || deloadChip) ? `<div class="ex-badges">${progChip}${badgeChip}${deloadChip}</div>` : ''}
          </div>
          <button class="ex-cue-btn" data-toggle-cue="${ex.id}" aria-label="Coaching cue">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/>
            </svg>
          </button>
        </div>

        <div class="ex-prev-line">
          <span>Last: ${escapeHtml(prevText)}</span>
          ${ev.status === 'ready' && ev.nextWeight ? `<button class="prog-hint" data-apply-prog="${ex.id}" data-weight="${ev.nextWeight}" data-reps="${ex.minReps}">Apply ↑</button>` : `<span style="color:var(--text-secondary);font-size:11px;">${escapeHtml(ev.badge)}</span>`}
        </div>

        ${isCueOpen ? `
          <div class="ex-cue-box">
            <strong>Coaching Cue:</strong> ${escapeHtml(ex.cue)}
            ${st.notes[ex.id] ? `<div style="margin-top:5px;color:#93c5fd;"><strong>My Note:</strong> ${escapeHtml(st.notes[ex.id])}</div>` : ''}
            ${ex.tag && tagHidden ? `<div style="margin-top:7px;"><button type="button" class="mini-action-btn" data-restore-ex-tag="${ex.id}">Restore "${escapeHtml(ex.tag)}" tag</button></div>` : ''}
          </div>
        ` : ''}

        <div class="set-table">
          ${setRowsHtml}
        </div>

        ${uniWarningHtml}

        <div class="trend-wrap">
          <div class="trend-row-label">
            <span>vs. Last Week</span>
            ${ae.weekTrend ? `<span style="color:var(--text-secondary);font-weight:600;text-transform:none;">Tap again to clear</span>` : ''}
          </div>
          <div class="trend-group" role="group" aria-label="Compare to last week">
            <button type="button" class="trend-btn ${ae.weekTrend === 'improved' ? 'active-improved' : ''}" data-ex-trend="${ex.id}" data-trend="improved">↑ Improved</button>
            <button type="button" class="trend-btn ${ae.weekTrend === 'static' ? 'active-static' : ''}" data-ex-trend="${ex.id}" data-trend="static">= Static</button>
            <button type="button" class="trend-btn ${ae.weekTrend === 'less' ? 'active-less' : ''}" data-ex-trend="${ex.id}" data-trend="less">↓ Less</button>
          </div>
          ${trendFeedbackHtml(ae.weekTrend, ex)}
        </div>

        <div class="ex-footer-actions">
          <button class="mini-action-btn" data-add-set="${ex.id}">+ Set</button>
          ${ae.sets.length > 1 ? `<button class="mini-action-btn" data-rem-set="${ex.id}">− Set</button>` : ''}
          ${ex.tempo ? `<button class="mini-action-btn accent" data-open-tempo="${ex.tempo}">Tempo ${ex.tempo}</button>` : ''}
          ${ex.swapOption ? `<button class="mini-action-btn accent" data-swap-ex="${ex.id}">${ae.swapped ? 'Use BB OHP' : 'Plateau Swap'}</button>` : ''}
          <button class="mini-action-btn ml-auto" data-note-ex="${ex.id}">Note</button>
        </div>
      </article>
    `;
  }).join('');

  $('#view-workout').innerHTML = `
    ${st.activeSession.deload ? `<div class="notice-banner"><span>⚡</span><div><strong>Deload Session:</strong> Stop with 3–4 reps in reserve on every set.</div></div>` : ''}
    ${cardsHtml}
    ${workout.hasHIIT ? buildHIITCardHtml(true) : ''}
    <div style="display:flex;flex-direction:column;gap:8px;margin-top:6px;">
      <button class="btn-primary" id="workout-bottom-finish">Finish & Save Workout</button>
      <button class="btn-danger-soft" id="workout-discard-btn">Discard Workout</button>
    </div>
  `;

  updateWorkoutHeaderProgress();
  bindWorkoutEvents(workout);
  bindHIITButtons();
}

function bindWorkoutEvents(workout) {
  const unit = getState().settings.unit;

  document.querySelectorAll('[data-toggle-cue]').forEach((btn) => {
    btn.onclick = () => {
      const id = btn.dataset.toggleCue;
      if (expandedCues.has(id)) expandedCues.delete(id);
      else expandedCues.add(id);
      renderWorkout();
    };
  });

  document.querySelectorAll('[data-hide-ex-tag]').forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      hideExerciseTag(btn.dataset.hideExTag);
      showToast(`Removed "${btn.dataset.tagLabel || 'tag'}" tag`);
      renderWorkout();
    };
  });

  document.querySelectorAll('[data-restore-ex-tag]').forEach((btn) => {
    btn.onclick = () => {
      restoreExerciseTag(btn.dataset.restoreExTag);
      showToast('Tag restored');
      renderWorkout();
    };
  });

  document.querySelectorAll('[data-field]').forEach((inp) => {
    const handler = () => {
      const exId = inp.dataset.ex;
      const idx = Number(inp.dataset.idx);
      const field = inp.dataset.field;
      let val;
      if (field === 'weight') {
        val = inp.value === '' ? 0 : parseInputToLb(inp.value, unit);
      } else {
        val = inp.value === '' ? 0 : Number(inp.value);
      }
      updateActiveSet(exId, idx, { [field]: val });
    };
    inp.addEventListener('change', () => {
      handler();
      if (inp.dataset.field === 'repsR' || inp.dataset.field === 'repsL' || inp.dataset.field === 'holdSec') {
        renderWorkout();
      }
    });
    inp.addEventListener('input', handler);
  });

  document.querySelectorAll('[data-step-field]').forEach((btn) => {
    btn.onclick = () => {
      const exId = btn.dataset.stepEx;
      const idx = Number(btn.dataset.stepIdx);
      const field = btn.dataset.stepField;
      const dir = Number(btn.dataset.stepDir);
      const amt = Number(btn.dataset.stepAmt);
      const ae = getState().activeSession.exercises.find((e) => e.exerciseId === exId);
      if (!ae || !ae.sets[idx]) return;

      const cur = Number(ae.sets[idx][field] ?? 0);
      let next;
      if (field === 'weight') {
        if (unit === 'kg') {
          const curKg = Number(formatWeight(cur, 'kg')) || 0;
          const nextKg = Math.max(0, Math.round((curKg + dir * amt) * 10) / 10);
          next = parseInputToLb(nextKg, 'kg');
        } else {
          next = Math.max(0, Math.round((cur + dir * amt) * 10) / 10);
        }
      } else if (field === 'holdSec') {
        next = Math.max(5, cur + dir * amt);
      } else {
        next = Math.max(0, cur + dir * amt);
      }

      updateActiveSet(exId, idx, { [field]: next });
      playCheckHaptic(getState().settings.hapticsEnabled);
      renderWorkout();
    };
  });

  document.querySelectorAll('[data-check]').forEach((btn) => {
    btn.onclick = () => {
      const exId = btn.dataset.check;
      const idx = Number(btn.dataset.idx);
      const ae = getState().activeSession.exercises.find((e) => e.exerciseId === exId);
      const exDef = workout.exercises.find((e) => e.id === exId);
      const cur = ae.sets[idx];
      const nextDone = !cur.done;
      updateActiveSet(exId, idx, { done: nextDone });
      playCheckHaptic(getState().settings.hapticsEnabled);
      if (nextDone && getState().settings.autoStartRest) {
        startRestTimer(exDef?.restSec || 90, `${exDef?.name || 'Rest'} (${exDef?.restLabel || ''})`);
      }
      renderWorkout();
    };
  });

  document.querySelectorAll('[data-apply-prog]').forEach((btn) => {
    btn.onclick = () => {
      const exId = btn.dataset.applyProg;
      const newW = Number(btn.dataset.weight);
      const newR = Number(btn.dataset.reps);
      const ae = getState().activeSession.exercises.find((e) => e.exerciseId === exId);
      if (!ae) return;
      ae.sets.forEach((s, i) => {
        if (!s.done) {
          if (s.repsR !== undefined) {
            updateActiveSet(exId, i, { weight: newW, repsR: newR, repsL: newR });
          } else {
            updateActiveSet(exId, i, { weight: newW, reps: newR });
          }
        }
      });
      showToast(`Applied ${formatWeight(newW, unit)} ${unit} × ${newR}`);
      renderWorkout();
    };
  });

  document.querySelectorAll('[data-add-set]').forEach((b) => {
    b.onclick = () => {
      const count = addSetToActive(b.dataset.addSet);
      if (count) {
        const isDeload = getState().activeSession?.deload;
        showToast(isDeload ? `${count} sets (this deload session)` : `${count} sets saved for next week`);
      }
      renderWorkout();
    };
  });

  document.querySelectorAll('[data-ex-trend]').forEach((b) => {
    b.onclick = () => {
      const exId = b.dataset.exTrend;
      const trend = b.dataset.trend;
      setActiveExerciseTrend(exId, trend);
      playCheckHaptic(getState().settings.hapticsEnabled);
      renderWorkout();
    };
  });

  document.querySelectorAll('[data-rem-set]').forEach((b) => {
    b.onclick = () => {
      const ae = getState().activeSession.exercises.find((e) => e.exerciseId === b.dataset.remSet);
      if (ae && ae.sets.length > 1) {
        const count = removeSetFromActive(b.dataset.remSet, ae.sets.length - 1);
        if (count) {
          const isDeload = getState().activeSession?.deload;
          showToast(isDeload ? `${count} sets (this deload session)` : `${count} sets saved for next week`);
        }
        renderWorkout();
      }
    };
  });

  document.querySelectorAll('[data-swap-ex]').forEach((b) => {
    b.onclick = () => {
      toggleActiveSwap(b.dataset.swapEx);
      showToast('Swapped OHP variation');
      renderWorkout();
    };
  });

  document.querySelectorAll('[data-hold]').forEach((b) => {
    b.onclick = () => {
      const ex = workout.exercises.find((e) => e.id === b.dataset.hold);
      openHoldTimerModal(b.dataset.hold, Number(b.dataset.idx), Number(b.dataset.sec), ex?.name);
    };
  });

  document.querySelectorAll('[data-open-tempo]').forEach((b) => {
    b.onclick = () => {
      tempoPacer.pattern = b.dataset.openTempo;
      openModal(`
        <h2 class="modal-title">Tempo Pacer (${escapeHtml(b.dataset.openTempo)})</h2>
        <p class="modal-sub">Use controlled lowering for high mechanical tension without heavy weights.</p>
        ${buildTempoCardHtml()}
        <button class="btn-secondary" id="close-tempo-modal">Done</button>
      `);
      bindTempoButtons();
      $('#close-tempo-modal').onclick = () => {
        stopTempoPacer();
        closeModal();
      };
    };
  });

  document.querySelectorAll('[data-note-ex]').forEach((b) => {
    b.onclick = () => {
      const exId = b.dataset.noteEx;
      const ex = workout.exercises.find((e) => e.id === exId);
      const curNote = getState().notes[exId] || '';
      openModal(`
        <h2 class="modal-title">Note — ${escapeHtml(ex?.name || '')}</h2>
        <p class="modal-sub">Save bench notch, grip width, or machine pin reminders.</p>
        <textarea id="note-textarea" class="set-input" style="height:110px;text-align:left;padding:12px;font-weight:500;" placeholder="e.g., Notch 6, pause 1s at bottom...">${escapeHtml(curNote)}</textarea>
        <button class="btn-primary" id="save-note-btn">Save Note</button>
      `);
      $('#save-note-btn').onclick = () => {
        setExerciseNote(exId, $('#note-textarea').value.trim());
        expandedCues.add(exId);
        closeModal();
        showToast('Note saved');
        renderWorkout();
      };
    };
  });

  $('#workout-bottom-finish')?.addEventListener('click', handleFinishWorkout);
  $('#workout-discard-btn')?.addEventListener('click', () => {
    openModal(`
      <h2 class="modal-title">Discard workout?</h2>
      <p class="modal-sub">Your logged sets from this session will not be saved.</p>
      <button class="btn-danger-soft" id="confirm-discard-btn">Yes, Discard</button>
      <button class="btn-secondary" id="cancel-discard-btn">Keep Lifting</button>
    `);
    $('#confirm-discard-btn').onclick = () => {
      stopRestTimer();
      releaseWakeLock();
      discardActiveSession();
      closeModal();
      switchTab('today');
    };
    $('#cancel-discard-btn').onclick = closeModal;
  });
}

function handleFinishWorkout() {
  const st = getState();
  if (!st.activeSession) return;
  const stats = computeSessionVolume(st.activeSession.exercises);
  if (stats.setsDone === 0) {
    openModal(`
      <h2 class="modal-title">No sets checked off yet</h2>
      <p class="modal-sub">Check off at least one completed set before saving, or discard this session.</p>
      <button class="btn-primary" id="keep-going-btn">Back to Workout</button>
      <button class="btn-danger-soft" id="discard-empty-btn">Discard Session</button>
    `);
    $('#keep-going-btn').onclick = closeModal;
    $('#discard-empty-btn').onclick = () => {
      stopRestTimer();
      releaseWakeLock();
      discardActiveSession();
      closeModal();
      switchTab('today');
    };
    return;
  }

  const res = finishActiveSession();
  stopRestTimer();
  releaseWakeLock();
  const unit = getState().settings.unit;
  const volDisp = unit === 'kg'
    ? Math.round(res.stats.volumeLb * 0.45359237)
    : res.stats.volumeLb;

  openModal(`
    <div class="summary-hero">
      <div class="summary-emoji">${res.prs.length ? '🏆' : '💪'}</div>
      <h2 class="modal-title">${escapeHtml(res.workout.shortName)} Complete!</h2>
      <p class="modal-sub" style="margin-top:4px;">${res.record.deload ? 'Deload session logged — recovery banked.' : 'Solid hypertrophy work logged.'}</p>
    </div>
    <div class="summary-grid">
      <div class="summary-stat">
        <div class="summary-stat-val tabular">${fmtDuration(res.record.durationSec)}</div>
        <div class="summary-stat-label">Duration</div>
      </div>
      <div class="summary-stat">
        <div class="summary-stat-val tabular">${res.stats.setsDone}</div>
        <div class="summary-stat-label">Sets Done</div>
      </div>
      <div class="summary-stat">
        <div class="summary-stat-val tabular">${volDisp.toLocaleString()}</div>
        <div class="summary-stat-label">Vol (${unit})</div>
      </div>
    </div>
    ${res.prs.length ? `
      <div class="notice-banner emerald">
        <span>🔥</span>
        <div><strong>New PRs:</strong> ${res.prs.map(escapeHtml).join(', ')}</div>
      </div>
    ` : ''}
    <div class="trend-wrap" style="padding:10px 12px;border-radius:14px;background:rgba(8,12,18,0.55);border:1px solid var(--border);">
      <div class="trend-row-label">
        <span>Overall vs. Last Week</span>
        <span style="text-transform:none;font-weight:600;">${res.trendCounts.improved}↑ · ${res.trendCounts.static}= · ${res.trendCounts.less}↓</span>
      </div>
      <div class="trend-group" id="summary-trend-group">
        <button type="button" class="trend-btn ${res.record.weekTrend === 'improved' ? 'active-improved' : ''}" data-summary-trend="improved">↑ Improved</button>
        <button type="button" class="trend-btn ${res.record.weekTrend === 'static' ? 'active-static' : ''}" data-summary-trend="static">= Static</button>
        <button type="button" class="trend-btn ${res.record.weekTrend === 'less' ? 'active-less' : ''}" data-summary-trend="less">↓ Less</button>
      </div>
    </div>
    ${res.record.hiitDone ? `<div class="notice-banner info"><span>🏃</span><div>Walk / Sprint HIIT Intervals logged!</div></div>` : ''}
    <button class="btn-primary" id="summary-done-btn">Done</button>
  `);
  document.querySelectorAll('[data-summary-trend]').forEach((btn) => {
    btn.onclick = () => {
      const t = btn.dataset.summaryTrend;
      setHistorySessionTrend(res.record.id, t);
      const updated = getState().history.find((h) => h.id === res.record.id)?.weekTrend;
      document.querySelectorAll('[data-summary-trend]').forEach((el) => {
        el.classList.remove('active-improved', 'active-static', 'active-less');
        if (updated && el.dataset.summaryTrend === updated) {
          el.classList.add(`active-${updated}`);
        }
      });
    };
  });
  $('#summary-done-btn').onclick = () => {
    closeModal();
    switchTab('progress');
  };
}

// ============================================================================
// VIEW 3: PROGRESS & ANALYTICS
// ============================================================================
function buildLineChartSvg(points, unit) {
  if (!points.length) {
    return `<div class="empty-state">Complete a workout to see your progression curve.</div>`;
  }
  const vals = points.map((p) => (p.bestWeight > 0 ? (unit === 'kg' ? p.bestE1RM * 0.45359237 : p.bestE1RM) : p.totalReps));
  const isWeighted = points.some((p) => p.bestWeight > 0);
  const w = 320;
  const h = 140;
  const padX = 24;
  const padY = 18;
  let minV = Math.min(...vals);
  let maxV = Math.max(...vals);
  if (minV === maxV) {
    minV = Math.max(0, minV - 5);
    maxV = maxV + 5;
  }

  const coords = vals.map((v, i) => {
    const x = vals.length === 1 ? w / 2 : padX + (i / (vals.length - 1)) * (w - padX * 2);
    const y = padY + (1 - (v - minV) / (maxV - minV)) * (h - padY * 2);
    return { x, y, v, date: points[i].date };
  });

  const lineD = coords.map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(' ');
  const areaD = coords.length > 1
    ? `${lineD} L ${coords[coords.length - 1].x.toFixed(1)} ${h - padY} L ${coords[0].x.toFixed(1)} ${h - padY} Z`
    : '';

  return `
    <svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">
      <defs>
        <linearGradient id="chartFill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#4f8cff" stop-opacity="0.34"/>
          <stop offset="100%" stop-color="#4f8cff" stop-opacity="0"/>
        </linearGradient>
      </defs>
      <line x1="${padX}" y1="${padY}" x2="${w - padX}" y2="${padY}" stroke="rgba(148,163,184,0.12)" stroke-dasharray="3 3"/>
      <line x1="${padX}" y1="${h - padY}" x2="${w - padX}" y2="${h - padY}" stroke="rgba(148,163,184,0.16)"/>
      ${areaD ? `<path d="${areaD}" fill="url(#chartFill)"/>` : ''}
      ${coords.length > 1 ? `<path d="${lineD}" fill="none" stroke="var(--accent)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>` : ''}
      ${coords.map((c) => `
        <circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="4.5" fill="var(--accent)" stroke="#0b1018" stroke-width="2"/>
        <text x="${c.x.toFixed(1)}" y="${(c.y - 9).toFixed(1)}" text-anchor="middle" fill="#e2e8f0" font-size="10" font-weight="700">${Math.round(c.v)}${isWeighted ? '' : 'r'}</text>
        <text x="${c.x.toFixed(1)}" y="${h - 4}" text-anchor="middle" fill="#64748b" font-size="9">${fmtShortDate(c.date)}</text>
      `).join('')}
    </svg>
  `;
}

function renderProgress() {
  const st = getState();
  const unit = st.settings.unit;
  const ready = getAllProgressionReady();
  const weekly = getWeeklyMuscleSets();
  const trendStats = getRecentTrendSummary();
  const totalSessions = st.history.filter((h) => !h.isBaseline).length;

  const muscleBarsHtml = MUSCLE_GROUPS.map((m) => {
    const val = weekly.totals[m] || 0;
    const pct = Math.min(100, (val / 20) * 100);
    const statusCls = val > 16 ? 'high' : (val >= 10 ? 'optimal' : '');
    return `
      <div class="muscle-bar-row">
        <div class="muscle-bar-head">
          <span class="muscle-bar-name">${escapeHtml(m)}</span>
          <span class="muscle-bar-val tabular" style="${val >= 10 && val <= 16 ? 'color:#34d399;' : ''}">${val} sets</span>
        </div>
        <div class="muscle-bar-track">
          <div class="muscle-bar-zone" title="Optimal 10–16 sets/week"></div>
          <div class="muscle-bar-fill ${statusCls}" style="width:${pct}%"></div>
        </div>
      </div>
    `;
  }).join('');

  const readyHtml = ready.length
    ? ready.map((item) => `
      <div class="prog-item">
        <div>
          <div class="prog-item-name">${escapeHtml(item.exercise.name)}</div>
          <div class="prog-item-sub">${escapeHtml(item.workout.shortName)} • ${escapeHtml(item.eval.targetText)}</div>
        </div>
        <span class="chip success">${escapeHtml(item.eval.badge)}</span>
      </div>
    `).join('')
    : `<div class="empty-state" style="padding:12px 0;">Hit the top of any rep range across all sets to unlock a weight bump.</div>`;

  // Exercise picker options (Gym lifts)
  const gymExercises = WORKOUT_PLANS.gym.flatMap((w) =>
    w.exercises.map((ex) => ({ id: ex.id, label: `${ex.name} (${w.shortName})` }))
  );
  if (!gymExercises.some((e) => e.id === selectedChartExId)) {
    selectedChartExId = gymExercises[0].id;
  }
  const series = getExerciseHistorySeries(selectedChartExId);

  const historySorted = [...st.history].sort((a, b) => new Date(b.completedAt) - new Date(a.completedAt));
  const historyHtml = historySorted.length
    ? historySorted.slice(0, 14).map((h) => {
      const stats = computeSessionVolume(h.exercises);
      const volDisp = unit === 'kg' ? Math.round(stats.volumeLb * 0.45359237) : stats.volumeLb;
      const isExp = expandedHistory.has(h.id);
      return `
        <div class="history-card">
          <div class="history-head" data-toggle-hist="${h.id}" style="cursor:pointer;">
            <div>
              <div class="history-title">
                ${escapeHtml(h.workoutTitle)}
                ${h.isBaseline ? `<span class="chip" style="margin-left:4px;font-size:9.5px;padding:2px 6px;">PDF Baseline</span>` : ''}
                ${h.deload ? `<span class="chip warning" style="margin-left:4px;font-size:9.5px;padding:2px 6px;">Deload</span>` : ''}
                ${trendChipHtml(h.weekTrend, true)}
              </div>
              <div class="history-date">${fmtShortDate(h.completedAt)} • ${new Date(h.completedAt).toLocaleDateString()}</div>
            </div>
            <span class="chip ${h.mode === 'vacation' ? 'success' : 'accent'}">${stats.setsDone} sets</span>
          </div>
          <div class="history-meta tabular">
            <span>⏱ ${fmtDuration(h.durationSec)}</span>
            ${volDisp > 0 ? `<span>🏋️ ${volDisp.toLocaleString()} ${unit}</span>` : ''}
            ${h.hiitDone ? `<span>🏃 +HIIT</span>` : ''}
          </div>
          ${isExp ? `
            <div style="margin-top:10px;padding-top:9px;border-top:1px solid var(--border);display:flex;flex-direction:column;gap:5px;font-size:12px;color:var(--text-secondary);">
              ${h.exercises.map((e) => {
                const done = e.sets.filter((s) => s.done);
                if (!done.length) return '';
                const summary = done.map((s) => {
                  if (s.holdSec) return `${s.holdSec}s`;
                  if (s.repsR !== undefined) {
                    const w = s.weight > 0 ? formatWeight(s.weight, unit) + '×' : '';
                    return `${w}R${s.repsR}/L${s.repsL}`;
                  }
                  const w = s.weight > 0 ? formatWeight(s.weight, unit) + '×' : '';
                  return `${w}${s.reps}`;
                }).join(', ');
                return `<div><strong style="color:var(--text);">${escapeHtml(e.name)}:</strong> ${escapeHtml(summary)}${trendChipHtml(e.weekTrend, true)}</div>`;
              }).join('')}
              <button class="btn-danger-soft" style="margin-top:8px;padding:8px 12px;font-size:12px;" data-del-hist="${h.id}">Delete Log</button>
            </div>
          ` : ''}
        </div>
      `;
    }).join('')
    : `<div class="empty-state">No workout logs yet.</div>`;

  $('#view-progress').innerHTML = `
    <div class="stat-grid-2">
      <div class="stat-card">
        <div class="stat-card-val tabular" style="color:var(--success);">${ready.length}</div>
        <div class="stat-card-label">Lifts Ready to Progress ↑</div>
      </div>
      <div class="stat-card">
        <div class="stat-card-val tabular">${totalSessions} <span style="font-size:12px;color:var(--text-muted);font-weight:600;">+ ${st.history.filter((h) => h.isBaseline).length} seed</span></div>
        <div class="stat-card-label">Sessions Logged</div>
      </div>
    </div>

    <div class="card">
      <div class="section-head" style="margin-bottom:2px;padding:0;">
        <h3 class="section-title">Weekly Check-In (vs. Last Week)</h3>
        <span class="history-date">${trendStats.total} lifts tagged</span>
      </div>
      <div class="trend-summary-grid">
        <div class="trend-summary-pill improved">
          <div class="trend-summary-num tabular">${trendStats.improved}</div>
          <div class="trend-summary-label">↑ Improved</div>
        </div>
        <div class="trend-summary-pill static">
          <div class="trend-summary-num tabular">${trendStats.staticCount}</div>
          <div class="trend-summary-label">= Static</div>
        </div>
        <div class="trend-summary-pill less">
          <div class="trend-summary-num tabular">${trendStats.less}</div>
          <div class="trend-summary-label">↓ Less</div>
        </div>
      </div>
      ${trendStats.fatigueAlert ? `
        <div class="notice-banner" style="margin-top:10px;">
          <span>⚠️</span>
          <div><strong>Fatigue Guardrail:</strong> ${trendStats.flaggedLifts.length ? `<em>${trendStats.flaggedLifts.map(escapeHtml).join(', ')}</em> dropped across 2+ sessions.` : 'Last 2 sessions were marked lower than prior week.'} Hold load constant and trim 1 set per lift, or toggle <strong>Deload Mode</strong>.</div>
        </div>
      ` : (trendStats.total === 0 ? `<div class="history-date" style="margin-top:8px;">During your workout, tap <strong>↑ Improved</strong>, <strong>= Static</strong>, or <strong>↓ Less</strong> on each exercise to track weekly trends.</div>` : '')}
    </div>

    <div class="card">
      <div class="section-head" style="margin-bottom:6px;padding:0;">
        <h3 class="section-title">Double Progression Ready</h3>
        <span class="chip success">All sets @ top rep</span>
      </div>
      ${readyHtml}
    </div>

    <div class="card">
      <div class="section-head" style="margin-bottom:4px;padding:0;">
        <h3 class="section-title">Weekly Muscle Sets</h3>
        <span class="chip" style="font-size:10px;">Target: 10–16</span>
      </div>
      <div class="history-date" style="margin-bottom:11px;">
        ${weekly.usingFallback ? 'Based on last 4 gym sessions (shaded zone = 10–16 sets).' : `Last 7 days (${weekly.sessionCount} gym sessions) • Shaded zone = 10–16 sets.`}
      </div>
      <div class="muscle-bar-list">${muscleBarsHtml}</div>
    </div>

    <div class="card">
      <div class="section-head" style="margin-bottom:8px;padding:0;">
        <h3 class="section-title">Strength Curve (Est. 1RM)</h3>
        <span class="history-date">${unit}</span>
      </div>
      <select class="chart-select" id="chart-ex-select">
        ${gymExercises.map((e) => `<option value="${e.id}" ${e.id === selectedChartExId ? 'selected' : ''}>${escapeHtml(e.label)}</option>`).join('')}
      </select>
      <div class="chart-wrap">${buildLineChartSvg(series, unit)}</div>
    </div>

    <div class="section-head">
      <h3 class="section-title">Workout History</h3>
      <span class="history-date">Tap to expand</span>
    </div>
    ${historyHtml}
  `;

  $('#chart-ex-select')?.addEventListener('change', (e) => {
    selectedChartExId = e.target.value;
    renderProgress();
  });

  document.querySelectorAll('[data-toggle-hist]').forEach((el) => {
    el.onclick = () => {
      const id = el.dataset.toggleHist;
      if (expandedHistory.has(id)) expandedHistory.delete(id);
      else expandedHistory.add(id);
      renderProgress();
    };
  });

  document.querySelectorAll('[data-del-hist]').forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      deleteHistoryItem(btn.dataset.delHist);
      showToast('Session deleted');
      renderProgress();
    };
  });
}

// ============================================================================
// VIEW 4: TIMERS, GUIDE & SETTINGS
// ============================================================================
function renderGuide() {
  const st = getState();
  const s = st.settings;

  $('#view-guide').innerHTML = `
    ${buildHIITCardHtml(false)}

    <div class="card">
      <div class="hiit-title">Quick Rest Timer Presets</div>
      <div class="history-date">Heavy compounds: 2.5–3 min • Isolations: 60–90 s</div>
      <div class="preset-row">
        <button class="preset-btn" data-preset-rest="60">60s</button>
        <button class="preset-btn" data-preset-rest="90">90s</button>
        <button class="preset-btn" data-preset-rest="120">2m</button>
        <button class="preset-btn" data-preset-rest="150">2.5m</button>
        <button class="preset-btn" data-preset-rest="180">3m</button>
      </div>
    </div>

    ${buildTempoCardHtml()}

    <div class="card">
      <h3 class="section-title" style="margin-bottom:6px;">Double Progression Rule</h3>
      <p class="guide-item-body" style="margin:0;">${escapeHtml(GUIDE_DATA.doubleProgression.body)}</p>
    </div>

    <div class="card">
      <h3 class="section-title" style="margin-bottom:4px;">Autoregulation, Deload & Recovery</h3>
      ${GUIDE_DATA.autoregulation.map((item) => `
        <div class="guide-item">
          <div class="guide-item-title">${escapeHtml(item.title)}</div>
          <div class="guide-item-body">${escapeHtml(item.body)}</div>
        </div>
      `).join('')}
    </div>

    <div class="card">
      <h3 class="section-title" style="margin-bottom:8px;">Vacation Weekly Rhythm</h3>
      <div class="rhythm-table">
        ${GUIDE_DATA.vacationRhythm.map((r) => `
          <div class="rhythm-row">
            <div class="rhythm-row-head">
              <span>${escapeHtml(r.option)}</span>
              <span style="color:var(--success);font-size:12px;">${escapeHtml(r.days)}</span>
            </div>
            <div class="rhythm-row-desc">${escapeHtml(r.useCase)}</div>
          </div>
        `).join('')}
      </div>
      <div style="margin-top:10px;">
        ${GUIDE_DATA.travelTips.map((t) => `
          <div class="guide-item">
            <div class="guide-item-title">${escapeHtml(t.title)}</div>
            <div class="guide-item-body">${escapeHtml(t.body)}</div>
          </div>
        `).join('')}
      </div>
    </div>

    <div class="card">
      <h3 class="section-title" style="margin-bottom:4px;">App Settings</h3>
      <div class="setting-row">
        <div>
          <div class="setting-title">Weight Unit</div>
          <div class="setting-sub">Displays weights in pounds (lb) or kilograms (kg)</div>
        </div>
        <button class="pill-toggle-mini" id="setting-unit-btn" style="font-size:12px;padding:7px 14px;">${s.unit.toUpperCase()}</button>
      </div>
      <div class="setting-row">
        <div>
          <div class="setting-title">Deload Week Mode</div>
          <div class="setting-sub">−40% working sets & 3–4 RIR target</div>
        </div>
        <button class="switch ${s.deloadMode ? 'on' : ''}" data-toggle-setting="deloadMode" aria-label="Deload Mode"></button>
      </div>
      <div class="setting-row">
        <div>
          <div class="setting-title">Auto-Start Rest Timer</div>
          <div class="setting-sub">Launch countdown when checking off a set</div>
        </div>
        <button class="switch ${s.autoStartRest ? 'on' : ''}" data-toggle-setting="autoStartRest" aria-label="Auto Rest Timer"></button>
      </div>
      <div class="setting-row">
        <div>
          <div class="setting-title">Timer Audio Chimes</div>
          <div class="setting-sub">Countdown beeps, rest done & HIIT cues</div>
        </div>
        <button class="switch ${s.soundEnabled ? 'on' : ''}" data-toggle-setting="soundEnabled" aria-label="Sound"></button>
      </div>
      <div class="setting-row">
        <div>
          <div class="setting-title">Vibration Haptics</div>
          <div class="setting-sub">Supported mobile devices only</div>
        </div>
        <button class="switch ${s.hapticsEnabled ? 'on' : ''}" data-toggle-setting="hapticsEnabled" aria-label="Haptics"></button>
      </div>
      <div class="setting-row">
        <div>
          <div class="setting-title">Keep Screen Awake</div>
          <div class="setting-sub">Prevents sleep while logging workouts</div>
        </div>
        <button class="switch ${s.keepAwake ? 'on' : ''}" data-toggle-setting="keepAwake" aria-label="Keep Awake"></button>
      </div>
      ${getHiddenTagCount() > 0 ? `
      <div class="setting-row">
        <div>
          <div class="setting-title">Hidden Exercise Tags (${getHiddenTagCount()})</div>
          <div class="setting-sub">Bring back removed tags like Plateau Fix</div>
        </div>
        <button class="pill-toggle-mini" id="restore-tags-btn" style="font-size:11.5px;padding:7px 11px;">Restore All</button>
      </div>
      ` : ''}
    </div>

    <div class="card">
      <h3 class="section-title" style="margin-bottom:8px;">Backup & Data</h3>
      <div style="display:flex;flex-direction:column;gap:8px;">
        <button class="btn-secondary" id="export-backup-btn">Export Workout Log (JSON)</button>
        <button class="btn-secondary" id="import-backup-btn">Import Workout Log (JSON)</button>
        <button class="btn-danger-soft" id="reset-data-btn">Reset to PDF Baseline</button>
      </div>
    </div>

    <div class="notice-banner info">
      <span>📱</span>
      <div><strong>Install on Phone:</strong> On iPhone Safari tap <em>Share → Add to Home Screen</em>. On Android Chrome tap <em>Menu → Install App</em>. Works 100% offline!</div>
    </div>
    <div class="history-date" style="text-align:center;padding:6px 0 4px;">GymPulse v7 • Auto-saves sets &amp; reps</div>
  `;

  bindHIITButtons();
  bindTempoButtons();

  document.querySelectorAll('[data-preset-rest]').forEach((b) => {
    b.onclick = () => {
      const sec = Number(b.dataset.presetRest);
      startRestTimer(sec, `Rest (${b.textContent})`);
      showToast(`Started ${b.textContent} rest timer`);
    };
  });

  $('#setting-unit-btn')?.addEventListener('click', () => {
    const next = getState().settings.unit === 'lb' ? 'kg' : 'lb';
    updateSettings({ unit: next });
    showToast(`Switched unit to ${next.toUpperCase()}`);
    renderGuide();
  });

  $('#restore-tags-btn')?.addEventListener('click', () => {
    restoreAllHiddenTags();
    showToast('All tags restored');
    renderGuide();
  });

  document.querySelectorAll('[data-toggle-setting]').forEach((sw) => {
    sw.onclick = () => {
      const key = sw.dataset.toggleSetting;
      const cur = getState().settings[key];
      updateSettings({ [key]: !cur });
      renderGuide();
    };
  });

  $('#export-backup-btn')?.addEventListener('click', () => {
    const blob = new Blob([exportBackupJson()], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `gympulse-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Backup exported');
  });

  $('#import-backup-btn')?.addEventListener('click', () => {
    $('#import-file-input').click();
  });

  $('#reset-data-btn')?.addEventListener('click', () => {
    openModal(`
      <h2 class="modal-title">Reset all data?</h2>
      <p class="modal-sub">This restores the original PDF baseline numbers and clears custom sessions.</p>
      <button class="btn-danger-soft" id="confirm-reset-btn">Yes, Reset to Baseline</button>
      <button class="btn-secondary" id="cancel-reset-btn">Cancel</button>
    `);
    $('#confirm-reset-btn').onclick = () => {
      resetAllData();
      stopRestTimer();
      closeModal();
      showToast('Reset to PDF baseline');
      renderGuide();
    };
    $('#cancel-reset-btn').onclick = closeModal;
  });
}

// ============================================================================
// BOOTSTRAP
// ============================================================================
function init() {
  // Navigation tabs
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  // Workout header controls
  $('#workout-back-btn')?.addEventListener('click', () => switchTab('today'));
  $('#workout-finish-btn')?.addEventListener('click', handleFinishWorkout);

  // Modal backdrop close
  $('#modal-backdrop')?.addEventListener('click', closeModal);

  // Floating Rest Timer bar controls
  document.querySelectorAll('[data-rest-delta]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const delta = Number(btn.dataset.restDelta);
      restTimer.remainingSec = Math.max(1, restTimer.remainingSec + delta);
      if (restTimer.remainingSec > restTimer.totalSec) {
        restTimer.totalSec = restTimer.remainingSec;
      }
      renderRestBar();
    });
  });

  $('#rest-toggle-pause')?.addEventListener('click', () => {
    restTimer.paused = !restTimer.paused;
    renderRestBar();
  });

  $('#rest-skip-btn')?.addEventListener('click', stopRestTimer);

  // JSON Import handler
  $('#import-file-input')?.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        importBackupJson(String(reader.result));
        showToast('Backup restored!');
        renderCurrent();
      } catch {
        showToast('Invalid JSON backup file');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  });

  // Register offline Service Worker & check for updates immediately
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    navigator.serviceWorker.register('./sw.js?v=7').then((reg) => {
      reg.update().catch(() => {});
    }).catch(() => {});
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!sessionStorage.getItem('gympulse_reloaded_v7')) {
        sessionStorage.setItem('gympulse_reloaded_v7', '1');
        location.reload();
      }
    });
  }

  startElapsedTicker();
  renderCurrent();
}

document.addEventListener('DOMContentLoaded', init);
