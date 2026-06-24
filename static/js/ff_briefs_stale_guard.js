/*
 * ff_briefs_stale_guard.js — L1 UX-опора для селлерской формы брифа.
 *
 * Что делает:
 *  - Раз в ~15 сек опрашивает /ff/briefs/<id>/status-lite.
 *  - Если status сервера отличается от исходного — показывает мягкий баннер
 *    «Заявка обновлена ФФ», блокирует форму (body.ff-brief-is-stale) и
 *    оставляет только кнопку «Обновить страницу».
 *  - Перехватывает ответы POST к /ff/briefs/<id>/items и /submit: если сервер
 *    вернул 4xx с маркером «Редактирование доступно только…» — трактует как
 *    «данные устарели», поднимает ту же опору (без слов «ошибка»).
 *  - При выключенном флаге сервер отвечает 404 на /status-lite и гвард
 *    просто молча останавливается.
 *
 * Самодостаточный модуль: не меняет ff_brief_form_v2.js. Для отката достаточно
 * выключить FF_BRIEFS_STALE_GUARD — шаблон перестанет его подключать.
 */
(function () {
    'use strict';

    var cfg = window.ffBriefsStaleGuardConfig;
    if (!cfg || !cfg.statusUrl || typeof cfg.initialStatus !== 'string') return;

    var pollMs = (typeof cfg.pollIntervalMs === 'number' && cfg.pollIntervalMs > 0)
        ? cfg.pollIntervalMs
        : 15000;

    var banner = null;
    var textEl = null;
    var noticeEl = null;
    var reloadBtn = null;
    var reloadBtnDefaultText = '';
    var textElDefaultText = '';
    var stale = false;
    var reworkBannerShown = false;
    var reworkMode = false;
    var pollTimerId = null;

    var STALE_HINT_RE = /Редактирование\s+доступно\s+только|данные\s+устарели/i;

    function findBanner() {
        banner = document.querySelector('[data-ff-brief-stale-banner]');
        if (!banner) return false;
        textEl = banner.querySelector('[data-ff-brief-stale-text]');
        noticeEl = banner.querySelector('[data-ff-brief-stale-notice]');
        reloadBtn = banner.querySelector('[data-ff-brief-stale-reload]');
        if (textEl) {
            textElDefaultText = textEl.textContent || '';
        }
        if (reloadBtn) {
            reloadBtnDefaultText = reloadBtn.textContent || 'Обновить страницу';
            // Единственный listener на всё время жизни. Ветвление по reworkMode —
            // чтобы переключение rework↔stale не плодило дубли обработчиков.
            reloadBtn.addEventListener('click', function () {
                if (reworkMode && cfg.briefId) {
                    window.location.href = '/ff/briefs/' + cfg.briefId + '/actual-distribution';
                    return;
                }
                window.location.reload();
            });
        }
        return true;
    }

    function showStale(opts) {
        if (stale) {
            // Баннер уже поднят — просто обновим текст/notice, если что-то пришло.
            if (opts && opts.notice && noticeEl) {
                noticeEl.textContent = opts.notice;
                noticeEl.hidden = false;
            }
            return;
        }
        stale = true;
        if (!banner) return;
        if (opts && opts.reason === 'error' && textEl) {
            textEl.textContent = 'Данные устарели, обновите страницу, чтобы продолжить работу.';
        }
        if (opts && opts.notice && noticeEl) {
            noticeEl.textContent = opts.notice;
            noticeEl.hidden = false;
        }
        banner.setAttribute('data-visible', 'true');
        document.body.classList.add('ff-brief-is-stale');
        // Дополнительная страховка: явно отключаем submit-кнопки и поля ввода.
        // CSS pointer-events уже блокирует клики, но disabled защищает от
        // enter-submit и прочих невизуальных путей.
        document.querySelectorAll(
            'form button, form input, form select, form textarea, ' +
            'button[type="submit"], [data-action]'
        ).forEach(function (el) {
            if (el === reloadBtn) return;
            try { el.disabled = true; } catch (e) { /* noop */ }
        });
        stopPolling();
    }

    // Шаг 2: распределение вернули на доработку. Информационный баннер —
    // НЕ блокирует UI (кнопки уже disabled на сервер-рендере через Шаг 1).
    // Словарь текстов — docs/ui_glossary.md; должен совпадать с SELLER_BLOCK_TEXT
    // (server-side). Ссылка ведёт на страницу распределения.
    function showReworkBanner(versionNo) {
        if (stale) return;
        if (!banner || !textEl) return;
        var verLabel = (versionNo === null || versionNo === undefined) ? '?' : String(versionNo);
        var nextText =
            'ФФ вернул распределение на доработку (версия №' + verLabel + '). ' +
            'Поправьте распределение и отправьте новую версию — после этого ' +
            'можно будет отправить заявку.';
        // Идемпотентно: если уже показан — обновляем только версию в тексте.
        if (reworkBannerShown) {
            if (textEl.textContent !== nextText) textEl.textContent = nextText;
            return;
        }
        reworkBannerShown = true;
        reworkMode = true;
        textEl.textContent = nextText;
        if (reloadBtn && cfg.briefId) {
            reloadBtn.textContent = 'Открыть распределение';
        }
        banner.setAttribute('data-visible', 'true');
        banner.setAttribute('data-ff-brief-banner-mode', 'rework');
        // body.ff-brief-is-stale НЕ ставим — это информационный, не блокирующий.
    }

    // Симметрично showReworkBanner: если сервер сказал rework закрыт
    // (ФФ approve новой версии), прячем плашку и восстанавливаем исходное
    // состояние: текст, notice, кнопку, data-атрибуты. Не трогаем stale —
    // это терминальное состояние, из него только reload.
    function hideReworkBanner() {
        if (!reworkBannerShown || stale) return;
        reworkBannerShown = false;
        reworkMode = false;
        if (banner) {
            banner.setAttribute('data-visible', 'false');
            banner.removeAttribute('data-ff-brief-banner-mode');
        }
        if (textEl) {
            textEl.textContent = textElDefaultText;
        }
        if (noticeEl) {
            noticeEl.textContent = '';
            noticeEl.hidden = true;
        }
        if (reloadBtn && reloadBtnDefaultText) {
            reloadBtn.textContent = reloadBtnDefaultText;
        }
    }

    function compareStatus(data) {
        if (!data || typeof data.status !== 'string') return;

        // Приоритет 0 (ВЫШЕ stale): rework был показан и сервер подтверждает,
        // что его больше нет → снимаем баннер и выходим. Stale в этом же тике
        // не срабатывает — даём пользователю чисто увидеть «rework исчез».
        // Следующий polling (через 15 с) проверит status-skew заново.
        if (reworkBannerShown && data.has_pending_rework_version === false) {
            hideReworkBanner();
            return;
        }

        // Приоритет 1: бриф уехал в другой статус (stale) — жёсткая блокировка.
        if (data.status !== cfg.initialStatus) {
            showStale({
                reason: 'poll',
                notice: data.seller_notice || null,
            });
            return;
        }

        // Приоритет 2: distribution_version.status == 'rework'. Серверные
        // гварды уже блокируют submit/items (Шаг 1). Здесь только информируем.
        if (data.has_pending_rework_version) {
            showReworkBanner(data.rework_version_no);
        }
    }

    function pollOnce() {
        if (stale) return;
        try {
            fetch(cfg.statusUrl, {
                method: 'GET',
                credentials: 'same-origin',
                headers: { 'Accept': 'application/json' },
                cache: 'no-store',
            }).then(function (resp) {
                if (!resp.ok) {
                    // 404 — флаг выключен на сервере; 401/403 — сессия слетела.
                    // В обоих случаях молча останавливаемся.
                    stopPolling();
                    return null;
                }
                return resp.json();
            }).then(function (data) {
                if (data) compareStatus(data);
            }).catch(function () {
                // Сеть моргнула — не раздуваем. Попробуем на следующем тике.
            });
        } catch (e) {
            // noop
        }
    }

    function startPolling() {
        if (pollTimerId) return;
        pollTimerId = window.setInterval(pollOnce, pollMs);
    }

    function stopPolling() {
        if (pollTimerId) {
            window.clearInterval(pollTimerId);
            pollTimerId = null;
        }
    }

    // Перехватываем только запросы, которые реально меняют данные брифа,
    // и только 4xx-ответы с маркером статуса. Ошибки сети, 5xx, другие пути
    // не трогаем — это не стейл.
    function wrapFetch() {
        if (typeof window.fetch !== 'function') return;
        var originalFetch = window.fetch;
        var briefId = String(cfg.briefId || '');
        var matchPaths = [
            '/ff/briefs/' + briefId + '/items',
            '/ff/briefs/' + briefId + '/submit',
        ];

        window.fetch = function (input, init) {
            var url = '';
            try {
                url = (typeof input === 'string') ? input : (input && input.url) || '';
            } catch (e) { url = ''; }

            var method = ((init && init.method) || (input && input.method) || 'GET').toUpperCase();
            var isTrackedWrite = (method === 'POST') && matchPaths.some(function (p) {
                return url.indexOf(p) !== -1;
            });

            var promise = originalFetch.apply(this, arguments);
            if (!isTrackedWrite) return promise;

            return promise.then(function (resp) {
                if (!resp || resp.status < 400 || resp.status >= 500) return resp;
                // Смотрим тело только при подозрительном статусе.
                var cloned;
                try { cloned = resp.clone(); } catch (e) { return resp; }
                cloned.text().then(function (text) {
                    if (!text) return;
                    if (STALE_HINT_RE.test(text) || resp.status === 409) {
                        showStale({ reason: 'error' });
                    }
                }).catch(function () { /* noop */ });
                return resp;
            });
        };
    }

    // Pause/resume polling при смене видимости вкладки. Скрытая вкладка
    // не должна долбить сервер; при возвращении — один немедленный опрос,
    // чтобы не ждать 15 секунд. stale — терминальное состояние, не трогаем.
    function onVisibilityChange() {
        if (stale) return;
        if (document.hidden) {
            stopPolling();
        } else {
            startPolling();
            pollOnce();
        }
    }

    function init() {
        if (!findBanner()) return;
        wrapFetch();
        // Первый опрос — не сразу, а через интервал, чтобы не дать лишнюю нагрузку
        // на старте страницы. Если нужна мгновенная защита — достаточно одного
        // цикла, это про UX, не про безопасность (данные защитит L2).
        startPolling();
        // Ранний одиночный опрос через 2 секунды — чтобы на только что открытой
        // вкладке, где уже успели поменять статус, баннер поднялся быстрее.
        window.setTimeout(pollOnce, 2000);
        document.addEventListener('visibilitychange', onVisibilityChange);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
