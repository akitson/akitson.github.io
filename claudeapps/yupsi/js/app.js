/**
 * y u psi - main menu, listening session, and the hand-off between the
 * detector and the mindfulness moments.
 */

import { SighDetector, SENSITIVITY } from './sigh-detector.js';
import { WaveField } from './waves.js';
import { MomentPlayer } from './moments.js';

const $ = (sel) => document.querySelector(sel);

const el = {
  menu: $('#screen-menu'),
  session: $('#screen-session'),
  start: $('#start-session'),
  end: $('#end-session'),
  status: $('#status'),
  count: $('#sigh-count'),
  error: $('#error'),
  errorText: $('#error-text'),
  retry: $('#retry'),
  moment: $('#moment'),
  momentDone: $('#moment-done'),
  sensitivity: $('#sensitivity'),
  preview: $('#preview-moment'),
};

const waves = new WaveField($('#waves'));
const moments = new MomentPlayer(el.moment);

const SENSITIVITY_KEY = 'yupsi.sensitivity';
let sighCount = 0;
let wakeLock = null;

// ?debug logs the score of every candidate the detector considers, which is
// how you work out whether a room needs a different sensitivity.
const DEBUG = new URLSearchParams(location.search).has('debug');

const detector = new SighDetector({
  sensitivity: loadSensitivity(),
  onLevel: (level) => waves.setLevel(level),
  onSigh: () => onSigh(),
  onEvaluate: DEBUG
    ? (r) => console.log('[y u psi] candidate', {
        sigh: r.isSigh,
        score: r.score && r.score.toFixed(2),
        ms: Math.round(r.duration),
        flatness: r.meanFlatness && r.meanFlatness.toFixed(2),
        centroidHz: r.meanCentroid && Math.round(r.meanCentroid),
        lowRatio: r.meanLowRatio && r.meanLowRatio.toFixed(2),
        decay: r.decayRatio && r.decayRatio.toFixed(2),
        reason: r.reason,
      })
    : undefined,
});

// --- session -------------------------------------------------------------

async function startSession() {
  hideError();
  el.start.disabled = true;
  el.start.textContent = 'starting…';

  try {
    // Priming audio inside the button press is what lets a moment make sound
    // later, when nobody is touching the screen.
    await moments.prime();
    await detector.start();
  } catch (err) {
    el.start.disabled = false;
    el.start.textContent = 'start session';
    showError(describeMicError(err));
    return;
  }

  el.start.disabled = false;
  el.start.textContent = 'start session';
  sighCount = 0;
  renderCount();
  showScreen('session');
  waves.setEnergy(1);
  setStatus('listening…');
  requestWakeLock();
}

function endSession() {
  moments.stop();
  detector.stop();
  releaseWakeLock();
  waves.setLevel(0);
  waves.setEnergy(0.18);
  if (DEBUG) window.yupsi = { detector, waves, moments, runMoment };

showScreen('menu');
}

async function onSigh() {
  sighCount += 1;
  renderCount();
  setStatus('a sigh — here, take this moment');
  waves.ping();
  if (navigator.vibrate) navigator.vibrate([18, 60, 18]);
  await runMoment();
}

async function runMoment(kind) {
  // Safe to call repeatedly; needed here for the menu preview, which is the
  // first gesture in that path.
  await moments.prime().catch(() => {});
  detector.pause();
  waves.setEnergy(0.45);
  await moments.play(kind);
  waves.setEnergy(detector.isRunning ? 1 : 0.18);
  if (detector.isRunning) {
    detector.resume();
    setStatus('listening…');
  }
}

function renderCount() {
  el.count.textContent = sighCount === 0
    ? 'no sighs yet'
    : `${sighCount} sigh${sighCount === 1 ? '' : 's'} met with a breath`;
}

function setStatus(text) {
  el.status.textContent = text;
}

// --- screens -------------------------------------------------------------

function showScreen(name) {
  el.menu.classList.toggle('is-active', name === 'menu');
  el.session.classList.toggle('is-active', name === 'session');
  document.body.dataset.screen = name;
}

function showError(message) {
  el.errorText.textContent = message;
  el.error.hidden = false;
}

function hideError() {
  el.error.hidden = true;
}

function describeMicError(err) {
  const name = err && err.name;
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'The microphone is blocked. Allow microphone access for this page in your browser settings, then try again.';
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return 'No microphone was found on this device.';
  }
  if (name === 'NotReadableError') {
    return 'Another app is using the microphone. Close it and try again.';
  }
  if (!window.isSecureContext) {
    return 'Microphone access needs a secure (https) connection.';
  }
  return 'Could not start listening. Please try again.';
}

// --- keep the screen awake ----------------------------------------------

async function requestWakeLock() {
  if (!('wakeLock' in navigator)) return;
  try {
    wakeLock = await navigator.wakeLock.request('screen');
    wakeLock.addEventListener('release', () => { wakeLock = null; });
  } catch (_) {
    // Not fatal: the session still works, the screen just may dim.
  }
}

function releaseWakeLock() {
  if (wakeLock) {
    wakeLock.release().catch(() => {});
    wakeLock = null;
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    if (detector.isRunning) {
      requestWakeLock();
      setStatus(moments.isPlaying ? 'breathe with it' : 'listening…');
    }
    waves.start();
  } else {
    waves.stop();
  }
});

// --- sensitivity ---------------------------------------------------------

function loadSensitivity() {
  let saved = null;
  try {
    saved = localStorage.getItem(SENSITIVITY_KEY);
  } catch (_) { /* private mode */ }
  return SENSITIVITY[saved] ? saved : 'medium';
}

function saveSensitivity(value) {
  try {
    localStorage.setItem(SENSITIVITY_KEY, value);
  } catch (_) { /* private mode */ }
}

el.sensitivity.value = detector.sensitivityKey;
el.sensitivity.addEventListener('change', () => {
  detector.setSensitivity(el.sensitivity.value);
  saveSensitivity(el.sensitivity.value);
});

// --- wiring --------------------------------------------------------------

el.start.addEventListener('click', startSession);
el.end.addEventListener('click', endSession);
el.retry.addEventListener('click', startSession);
el.momentDone.addEventListener('click', () => moments.stop());
el.preview.addEventListener('click', () => runMoment());

if (DEBUG) window.yupsi = { detector, waves, moments, runMoment };

showScreen('menu');
waves.setEnergy(0.18);
waves.start();

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  });
}
