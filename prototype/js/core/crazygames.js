/* Brainflip — CrazyGames SDK v3 integration (active only when window.BF_CRAZYGAMES === true). */
(function (BF) {
  'use strict';

  const U = BF.U;
  const PREFIX = 'cg_';

  let ready = false;
  let playing = false;
  let adActive = false;
  let completedSinceAd = 0;
  let lastAdAt = 0;
  const MIN_AD_GAP_MS = 75000;

  const isEnabled = () => Boolean(window.BF_CRAZYGAMES);
  const adsEnabled = () => Boolean(window.BF_CG_ADS);
  const getSDK = () => (window.CrazyGames && window.CrazyGames.SDK ? window.CrazyGames.SDK : null);

  function setAdPause(paused) {
    adActive = Boolean(paused);
    if (BF.audio && BF.audio.setExternalPause) BF.audio.setExternalPause(adActive);
    if (BF.game && BF.game.setBoilPaused) BF.game.setBoilPaused(adActive);
  }

  function installCrazyDataStore(sdk) {
    if (!sdk || !sdk.data) return;
    const d = sdk.data;
    const mem = {};
    U.store = {
      get(k, fallback) {
        if (Object.prototype.hasOwnProperty.call(mem, k)) return mem[k];
        try {
          const raw = d.getItem(PREFIX + k);
          if (raw == null) return fallback;
          const parsed = JSON.parse(raw);
          mem[k] = parsed;
          return parsed;
        } catch (e) { return fallback; }
      },
      set(k, v) {
        mem[k] = v;
        try { d.setItem(PREFIX + k, JSON.stringify(v)); } catch (e) { /* ignore */ }
      },
      clear(prefix) {
        Object.keys(mem).filter((k) => k.startsWith(prefix)).forEach((k) => {
          delete mem[k];
          try { d.removeItem(PREFIX + k); } catch (e) { /* ignore */ }
        });
        // Also clear common known keys even if not yet cached in mem
        ['bf.level', 'bf.unlocked', 'bf.hints', 'bf.muted', 'bf.reviewAsked6', 'bf.ratedClick'].forEach((k) => {
          if (k.startsWith(prefix)) { try { d.removeItem(PREFIX + k); } catch (e) { /* ignore */ } }
        });
        for (let i = 1; i <= 15; i++) {
          const k = `bf.l${i}.found`;
          if (k.startsWith(prefix)) { try { d.removeItem(PREFIX + k); } catch (e) { /* ignore */ } }
        }
      },
    };
  }

  async function boot() {
    if (!isEnabled()) return;
    const sdk = getSDK();
    if (!sdk || typeof sdk.init !== 'function') return;

    try {
      await Promise.race([sdk.init(), U.wait(4500)]);
      ready = true;
      try { if (sdk.game && sdk.game.loadingStart) sdk.game.loadingStart(); } catch (e) { /* ignore */ }
      installCrazyDataStore(sdk);

      // Sync initial CrazyGames muteAudio setting & subscribe to live changes.
      if (sdk.game) {
        try {
          if (sdk.game.settings && sdk.game.settings.muteAudio && BF.audio) {
            BF.audio.setMuted(true);
          }
          if (typeof sdk.game.addSettingsChangeListener === 'function') {
            sdk.game.addSettingsChangeListener((settings) => {
              if (settings && typeof settings.muteAudio === 'boolean' && BF.audio) {
                BF.audio.setMuted(settings.muteAudio);
              }
            });
          }
        } catch (e) { /* ignore */ }
      }
    } catch (e) {
      // Never block boot if SDK fails locally.
    }
  }

  function gameplayStart() {
    if (!isEnabled() || !ready || playing || adActive) return;
    const sdk = getSDK();
    playing = true;
    try { if (sdk && sdk.game && sdk.game.gameplayStart) sdk.game.gameplayStart(); } catch (e) { /* ignore */ }
  }

  function gameplayStop() {
    if (!isEnabled() || !ready || !playing) return;
    const sdk = getSDK();
    playing = false;
    try { if (sdk && sdk.game && sdk.game.gameplayStop) sdk.game.gameplayStop(); } catch (e) { /* ignore */ }
  }

  BF.crazygames = {
    isEnabled,
    boot,
    ready() {
      if (!isEnabled() || !ready) return;
      const sdk = getSDK();
      try { if (sdk && sdk.game && sdk.game.loadingStop) sdk.game.loadingStop(); } catch (e) { /* ignore */ }
    },
    gameplayStart,
    gameplayStop,
    happytime() {
      if (!isEnabled() || !ready) return;
      const sdk = getSDK();
      try { if (sdk && sdk.game && sdk.game.happytime) sdk.game.happytime(); } catch (e) { /* ignore */ }
    },
    levelCompleted() {
      completedSinceAd++;
    },
    maybeShowMidgame(levelId) {
      if (!isEnabled() || !adsEnabled() || !ready || adActive) return;
      const now = Date.now();
      if (levelId < 4 || completedSinceAd < 2 || (now - lastAdAt) < MIN_AD_GAP_MS) return;
      const sdk = getSDK();
      if (!sdk || !sdk.ad || typeof sdk.ad.requestAd !== 'function') return;
      completedSinceAd = 0;
      lastAdAt = now;
      try {
        sdk.ad.requestAd('midgame', {
          adStarted() { gameplayStop(); setAdPause(true); },
          adFinished() { setAdPause(false); },
          adError() { setAdPause(false); },
        });
      } catch (e) { setAdPause(false); }
    },
    showRewardedForHints(onReward, onEnd) {
      if (!isEnabled() || !ready) {
        if (onEnd) onEnd('unavailable');
        return false;
      }
      const sdk = getSDK();
      if (!sdk || !sdk.ad || typeof sdk.ad.requestAd !== 'function') {
        if (onEnd) onEnd('unavailable');
        return false;
      }
      try {
        sdk.ad.requestAd('rewarded', {
          adStarted() { gameplayStop(); setAdPause(true); },
          adFinished() {
            setAdPause(false);
            lastAdAt = Date.now();
            if (onReward) onReward();
            gameplayStart();
          },
          adError() {
            setAdPause(false);
            if (onEnd) onEnd('failed');
            gameplayStart();
          },
        });
        return true;
      } catch (e) {
        setAdPause(false);
        if (onEnd) onEnd('failed');
        return false;
      }
    },
  };
})(window.BF);
