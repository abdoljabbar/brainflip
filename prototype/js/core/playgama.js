/* Brainflip — Playgama Bridge SDK v2 integration (active only when window.BF_PLAYGAMA === true). */
(function (BF) {
  'use strict';

  const U = BF.U;
  const SAVE_KEY = 'bf_save_v1';

  let ready = false;
  let gameReadySent = false;
  let memStore = {};
  let saveTimer = 0;
  let completedSinceAd = 0;
  let adActive = false;
  let rewardPending = null;
  let rewardGranted = false;

  const isEnabled = () => Boolean(window.BF_PLAYGAMA);
  const getBridge = () => (typeof window.bridge !== 'undefined' ? window.bridge : null);

  function flushStorage() {
    const b = getBridge();
    if (!b || !b.storage) return;
    try {
      const payload = JSON.stringify(memStore);
      const p = b.storage.set(SAVE_KEY, payload);
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch (e) { /* ignore */ }
  }

  function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flushStorage, 220);
  }

  function installBridgeStorage() {
    // Route all persistence exclusively through Playgama Bridge storage (never raw localStorage).
    U.store = {
      get(k, d) {
        return Object.prototype.hasOwnProperty.call(memStore, k) ? memStore[k] : d;
      },
      set(k, v) {
        memStore[k] = v;
        scheduleSave();
      },
      clear(prefix) {
        Object.keys(memStore).filter((k) => k.startsWith(prefix)).forEach((k) => { delete memStore[k]; });
        scheduleSave();
      },
    };
  }

  function setAdPause(paused) {
    adActive = Boolean(paused);
    if (BF.audio && BF.audio.setExternalPause) BF.audio.setExternalPause(adActive);
    if (BF.game && BF.game.setBoilPaused) BF.game.setBoilPaused(adActive);
  }

  function wireEvents(b) {
    const E = b.EVENT_NAME || {};

    if (b.platform && typeof b.platform.on === 'function') {
      if (E.AUDIO_STATE_CHANGED) {
        b.platform.on(E.AUDIO_STATE_CHANGED, (isAudioEnabled) => {
          if (BF.audio) BF.audio.setMuted(!isAudioEnabled);
        });
      }
      if (E.PAUSE_STATE_CHANGED) {
        b.platform.on(E.PAUSE_STATE_CHANGED, (isPaused) => {
          setAdPause(Boolean(isPaused));
        });
      }
    }

    if (b.game && typeof b.game.on === 'function' && E.VISIBILITY_STATE_CHANGED) {
      b.game.on(E.VISIBILITY_STATE_CHANGED, (state) => {
        setAdPause(state === 'hidden');
      });
    }

    if (b.advertisement && typeof b.advertisement.on === 'function') {
      if (E.INTERSTITIAL_STATE_CHANGED) {
        b.advertisement.on(E.INTERSTITIAL_STATE_CHANGED, (state) => {
          if (state === 'loading' || state === 'opened') setAdPause(true);
          if (state === 'closed' || state === 'failed') setAdPause(false);
        });
      }
      if (E.REWARDED_STATE_CHANGED) {
        b.advertisement.on(E.REWARDED_STATE_CHANGED, (state) => {
          if (state === 'loading' || state === 'opened') {
            setAdPause(true);
          } else if (state === 'rewarded') {
            rewardGranted = true;
            if (rewardPending && rewardPending.onReward) {
              const fn = rewardPending.onReward;
              rewardPending.onReward = null;
              fn();
            }
          } else if (state === 'closed' || state === 'failed') {
            setAdPause(false);
            if (rewardPending) {
              const pending = rewardPending;
              rewardPending = null;
              if (!rewardGranted && pending.onEnd) pending.onEnd(state);
            }
            rewardGranted = false;
          }
        });
      }
    }
  }

  async function boot() {
    if (!isEnabled()) return;
    installBridgeStorage();
    const b = getBridge();
    if (!b || typeof b.initialize !== 'function') return;

    try {
      await Promise.race([
        b.initialize(),
        U.wait(4500),
      ]);
      ready = true;
      wireEvents(b);

      // Sync initial platform audio requirement before any sound plays.
      if (b.platform && b.platform.isAudioEnabled === false && BF.audio) {
        BF.audio.setMuted(true);
      }

      // Load saved progress from Playgama Bridge cloud/platform storage.
      if (b.storage && typeof b.storage.get === 'function') {
        try {
          const res = await Promise.race([b.storage.get([SAVE_KEY]), U.wait(2500)]);
          const raw = Array.isArray(res) ? res[0] : (res && res[SAVE_KEY]);
          if (typeof raw === 'string' && raw.length > 0) {
            const parsed = JSON.parse(raw);
            if (parsed && typeof parsed === 'object') memStore = parsed;
          } else if (raw && typeof raw === 'object') {
            memStore = raw;
          }
        } catch (e) { /* start with clean defaults */ }
      }
    } catch (e) {
      // Never block game boot if SDK init fails in local preview.
    }
  }

  function sendMsg(msg) {
    if (!isEnabled() || !ready) return;
    const b = getBridge();
    try {
      if (b && b.platform && typeof b.platform.sendMessage === 'function') {
        const p = b.platform.sendMessage(msg);
        if (p && typeof p.catch === 'function') p.catch(() => {});
      }
    } catch (e) { /* ignore */ }
  }

  BF.playgama = {
    isEnabled,
    boot,
    gameReady() {
      if (gameReadySent) return;
      gameReadySent = true;
      sendMsg('game_ready');
    },
    levelStarted() {
      sendMsg('level_started');
    },
    levelCompleted() {
      sendMsg('level_completed');
      completedSinceAd++;
    },
    maybeShowInterstitial(levelId) {
      if (!isEnabled() || !ready || adActive) return;
      // Gentle cadence: zero forced ads on Levels 1–3; from Level 4+ every 2 level completions.
      if (levelId < 4 || completedSinceAd < 2) return;
      const b = getBridge();
      if (!b || !b.advertisement || typeof b.advertisement.showInterstitial !== 'function') return;
      completedSinceAd = 0;
      try {
        b.advertisement.showInterstitial('level_completed');
      } catch (e) { /* ignore */ }
    },
    showRewardedForHints(onReward, onEnd) {
      if (!isEnabled() || !ready) {
        if (onEnd) onEnd('unavailable');
        return false;
      }
      const b = getBridge();
      if (!b || !b.advertisement || typeof b.advertisement.showRewarded !== 'function') {
        if (onEnd) onEnd('unavailable');
        return false;
      }
      rewardGranted = false;
      rewardPending = { onReward, onEnd };
      try {
        b.advertisement.showRewarded('hint_refill');
        return true;
      } catch (e) {
        rewardPending = null;
        if (onEnd) onEnd('failed');
        return false;
      }
    },
  };
})(window.BF);
