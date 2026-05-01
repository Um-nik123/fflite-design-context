/*
 * FFNetChip — маленький «светофор» соединения для кладовщика.
 *
 * Принципы (важно при доработках):
 *  - Зелёное базовое состояние видно ВСЕГДА, пока не доказано обратное.
 *  - Ухудшает только значимое действие (скан/сохранение), которое владелец
 *    страницы явно оборачивает через FFNetChip.observe(...).
 *  - Фоновые запросы (presence и т.п.) могут подтверждать «жив» через
 *    FFNetChip.heartbeat(), но не портят цвет скоростью.
 *  - Страхующий таймер тишины: если от сервера давно не было ни одного
 *    ответа, плашка сама уходит в 🟡 «Давно не было ответа».
 *  - Никаких накопителей/порогов сверх двух чисел — simple by design.
 */
(function () {
    'use strict';

    var SLOW_MS = 2500;         // значимый ответ дольше этого — slow
    var IDLE_TIMEOUT_MS = 60000; // тишины дольше этого — slow (idle)
    var IDLE_TICK_MS = 5000;

    var TEXTS = {
        ok:   'Связь норм, можно работать',
        slow: 'Может быть чуть медленнее обычного',
        idle: 'Давно не было ответа, может быть медленнее',
        down: 'Если не сработало — подождите секунду и повторите',
    };

    var chip = null;
    var state = 'ok';
    var lastAnyResponseAt = Date.now();
    var idleTimerId = null;

    function applyState(nextState, textKey) {
        state = nextState;
        if (!chip) return;
        chip.classList.remove('ff-net-chip--ok', 'ff-net-chip--slow', 'ff-net-chip--down');
        chip.classList.add('ff-net-chip--' + nextState);
        chip.textContent = TEXTS[textKey || nextState] || TEXTS.ok;
    }

    function markOk() {
        lastAnyResponseAt = Date.now();
        applyState('ok', 'ok');
    }

    function markSlow(reason) {
        lastAnyResponseAt = Date.now();
        applyState('slow', reason === 'idle' ? 'idle' : 'slow');
    }

    function markSlowIdle() {
        // Не обновляем lastAnyResponseAt — тишина продолжается.
        applyState('slow', 'idle');
    }

    function markDown() {
        applyState('down', 'down');
    }

    function heartbeat() {
        // Фоновый запрос подтвердил: сервер отвечает. Сбрасываем таймер тишины,
        // но состояние не трогаем: если пользователь видит slow/down из-за
        // реального скана — фоновый heartbeat не должен это «замазать».
        lastAnyResponseAt = Date.now();
        if (state === 'slow' && chip && chip.textContent === TEXTS.idle) {
            // Единственное исключение: если slow был именно idle-тишиной,
            // а сервер опять отвечает — можно мягко вернуться к ok.
            applyState('ok', 'ok');
        }
    }

    function checkIdle() {
        if (Date.now() - lastAnyResponseAt > IDLE_TIMEOUT_MS) {
            if (state === 'ok') {
                markSlowIdle();
            }
        }
    }

    /**
     * Обёртка для значимого fetch. Возвращает ТОТ ЖЕ промис — логика вызова
     * не меняется, ошибка пробрасывается наверх без изменений.
     * @param {Promise} promise — результат fetch(...)
     * @param {object}  [opts]  — { slowMs?: number }
     */
    function observe(promise, opts) {
        var slowMs = (opts && typeof opts.slowMs === 'number') ? opts.slowMs : SLOW_MS;
        var t0 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
        return promise.then(function (resp) {
            var dt = ((typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now()) - t0;
            if (dt > slowMs) {
                markSlow('slow');
            } else {
                markOk();
            }
            return resp;
        }, function (err) {
            markDown();
            throw err;
        });
    }

    function init() {
        chip = document.querySelector('[data-net-chip]');
        if (!chip) return;
        if (!chip.classList.contains('ff-net-chip')) {
            chip.classList.add('ff-net-chip');
        }
        applyState('ok', 'ok');
        lastAnyResponseAt = Date.now();
        if (idleTimerId) window.clearInterval(idleTimerId);
        idleTimerId = window.setInterval(checkIdle, IDLE_TICK_MS);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }

    window.FFNetChip = {
        observe: observe,
        markOk: markOk,
        markSlow: markSlow,
        markDown: markDown,
        heartbeat: heartbeat,
    };
})();
