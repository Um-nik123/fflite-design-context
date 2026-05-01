/**
 * FFUISound - Global UI Sound Manager
 *
 * Provides admin-managed audio events for FF interface.
 * Loads sound mappings from server and plays audio on demand.
 *
 * Usage:
 *   FFUISound.init();  // Load mappings from server
 *   FFUISound.play('scanner.scan_ok');  // Play sound for event
 *   FFUISound.setEnabled(false);  // Mute
 *   FFUISound.isEnabled();  // Check mute state
 */
(function(global) {
    'use strict';

    var STORAGE_KEY = 'ff_ui_sound_enabled';
    var DEDUP_MS = 150;  // Ignore duplicate events within this window
    var MAP_ENDPOINT = '/admin/ff/api/sounds/map';

    var soundMap = {};  // {eventKey: {url, volume}}
    var audioCache = {};  // {eventKey: Audio}
    var lastPlayedAt = {};  // {eventKey: timestamp}
    var currentAudio = null;  // Currently playing audio
    var enabled = true;
    var initialized = false;

    function loadEnabledState() {
        try {
            var stored = localStorage.getItem(STORAGE_KEY);
            if (stored === '0') {
                enabled = false;
            } else {
                enabled = true;
            }
        } catch (e) {
            enabled = true;
        }
    }

    function saveEnabledState() {
        try {
            localStorage.setItem(STORAGE_KEY, enabled ? '1' : '0');
        } catch (e) {
            // Ignore storage errors
        }
    }

    function init(callback) {
        loadEnabledState();

        fetch(MAP_ENDPOINT, {
            method: 'GET',
            credentials: 'same-origin',
            headers: { 'Accept': 'application/json' }
        })
        .then(function(response) {
            if (!response.ok) {
                throw new Error('HTTP ' + response.status);
            }
            return response.json();
        })
        .then(function(data) {
            soundMap = data || {};
            initialized = true;
            // Preload audio files
            Object.keys(soundMap).forEach(function(key) {
                preloadAudio(key);
            });
            if (typeof callback === 'function') {
                callback(null, soundMap);
            }
        })
        .catch(function(err) {
            console.warn('[FFUISound] Failed to load sound map:', err);
            soundMap = {};
            initialized = true;
            if (typeof callback === 'function') {
                callback(err, null);
            }
        });
    }

    function preloadAudio(eventKey) {
        var entry = soundMap[eventKey];
        if (!entry || !entry.url) return;

        try {
            var audio = new Audio();
            audio.preload = 'auto';
            audio.src = entry.url;
            audioCache[eventKey] = audio;
        } catch (e) {
            console.warn('[FFUISound] Failed to preload:', eventKey, e);
        }
    }

    function play(eventKey) {
        if (!enabled) return false;
        if (!initialized) {
            console.warn('[FFUISound] Not initialized. Call FFUISound.init() first.');
            return false;
        }

        var entry = soundMap[eventKey];
        if (!entry || !entry.url) {
            // No sound bound to this event - silent
            return false;
        }

        // Deduplication: ignore if same event played recently
        var now = Date.now();
        var lastPlayed = lastPlayedAt[eventKey] || 0;
        if (now - lastPlayed < DEDUP_MS) {
            return false;
        }
        lastPlayedAt[eventKey] = now;

        // Stop current audio if playing
        if (currentAudio) {
            try {
                currentAudio.pause();
                currentAudio.currentTime = 0;
            } catch (e) {
                // Ignore errors
            }
        }

        try {
            var audio = audioCache[eventKey];
            if (!audio) {
                audio = new Audio(entry.url);
                audioCache[eventKey] = audio;
            }

            audio.volume = Math.min(1, Math.max(0, entry.volume || 1));
            audio.currentTime = 0;
            currentAudio = audio;

            var playPromise = audio.play();
            if (playPromise && playPromise.catch) {
                playPromise.catch(function(e) {
                    console.warn('[FFUISound] Playback failed:', eventKey, e);
                });
            }
            return true;
        } catch (e) {
            console.warn('[FFUISound] Error playing sound:', eventKey, e);
            return false;
        }
    }

    function setEnabled(value) {
        enabled = !!value;
        saveEnabledState();
        if (!enabled && currentAudio) {
            try {
                currentAudio.pause();
                currentAudio.currentTime = 0;
            } catch (e) {
                // Ignore errors
            }
        }
    }

    function isEnabled() {
        return enabled;
    }

    function toggle() {
        setEnabled(!enabled);
        return enabled;
    }

    function reload(callback) {
        initialized = false;
        audioCache = {};
        init(callback);
    }

    // Export public API
    global.FFUISound = {
        init: init,
        play: play,
        setEnabled: setEnabled,
        isEnabled: isEnabled,
        toggle: toggle,
        reload: reload
    };

})(typeof window !== 'undefined' ? window : this);
