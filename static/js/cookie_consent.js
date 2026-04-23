(function () {
    'use strict';

    var STORAGE_KEY = 'ff_cookie_consent_v1';
    var COOKIE_NAME = 'ff_cookie_consent';
    var COOKIE_TTL_DAYS = 365;

    function setCookie(name, value, days) {
        var expires = '';
        if (days && days > 0) {
            var d = new Date();
            d.setTime(d.getTime() + (days * 24 * 60 * 60 * 1000));
            expires = '; expires=' + d.toUTCString();
        }
        document.cookie = name + '=' + encodeURIComponent(value) + expires + '; path=/; SameSite=Lax';
    }

    function getCookie(name) {
        var match = document.cookie.match(new RegExp('(?:^|; )' + name + '=([^;]*)'));
        return match ? decodeURIComponent(match[1]) : '';
    }

    function getStoredConsent() {
        try {
            var ls = window.localStorage.getItem(STORAGE_KEY);
            if (ls === 'accepted') {
                return 'accepted';
            }
        } catch (e) {
            // ignore storage errors
        }
        var cookieValue = getCookie(COOKIE_NAME);
        return cookieValue === 'accepted' ? 'accepted' : '';
    }

    function storeConsent(value) {
        try {
            window.localStorage.setItem(STORAGE_KEY, value);
        } catch (e) {
            // ignore storage errors
        }
        setCookie(COOKIE_NAME, value, COOKIE_TTL_DAYS);
    }

    function createBanner() {
        var banner = document.createElement('div');
        banner.className = 'cookie-consent-banner';
        banner.setAttribute('role', 'dialog');
        banner.setAttribute('aria-live', 'polite');

        var text = document.createElement('p');
        text.className = 'cookie-consent-text';
        text.innerHTML = 'Мы используем cookies для работы сайта. Продолжая пользоваться сайтом, вы соглашаетесь с <a href="/privacy-policy" target="_blank" rel="noopener noreferrer">Политикой обработки персональных данных</a>.';

        var actions = document.createElement('div');
        actions.className = 'cookie-consent-actions';

        var accept = document.createElement('button');
        accept.type = 'button';
        accept.className = 'cookie-consent-btn';
        accept.textContent = 'Принять';

        accept.addEventListener('click', function () {
            storeConsent('accepted');
            banner.hidden = true;
        });

        actions.appendChild(accept);
        banner.appendChild(text);
        banner.appendChild(actions);
        return banner;
    }

    function init() {
        if (getStoredConsent() === 'accepted') {
            return;
        }
        var banner = createBanner();
        document.body.appendChild(banner);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
