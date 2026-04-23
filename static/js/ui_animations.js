/**
 * ui_animations.js — единый центр для UI-анимаций
 *
 * Использование:
 *   window.UiAnimations.showEmojiCelebration('🤝');
 *   window.UiAnimations.showEmojiCelebration('🎉', { duration: 2000 });
 *
 * Анимации автоматически удаляются после показа.
 * Не блокируют интерфейс (pointer-events: none).
 */
(function() {
    'use strict';

    var UiAnimations = {};

    /**
     * Показать эмодзи-анимацию в стиле Telegram поверх страницы.
     * @param {string} emoji - Эмодзи для показа (например '🤝')
     * @param {Object} options - Опции
     * @param {number} options.duration - Длительность в мс (по умолчанию 1400)
     */
    UiAnimations.showEmojiCelebration = function(emoji, options) {
        options = options || {};
        var duration = options.duration || 1400;

        var overlay = document.createElement('div');
        overlay.className = 'ui-anim-emoji-overlay';
        overlay.setAttribute('aria-hidden', 'true');

        var emojiEl = document.createElement('div');
        emojiEl.className = 'ui-anim-emoji';
        emojiEl.textContent = emoji;

        overlay.appendChild(emojiEl);
        document.body.appendChild(overlay);

        // Запуск анимации
        requestAnimationFrame(function() {
            overlay.classList.add('ui-anim-emoji-overlay--active');
        });

        // Удаление после анимации
        setTimeout(function() {
            overlay.classList.remove('ui-anim-emoji-overlay--active');
            overlay.classList.add('ui-anim-emoji-overlay--out');
            setTimeout(function() {
                if (overlay.parentNode) {
                    overlay.parentNode.removeChild(overlay);
                }
            }, 300);
        }, duration);
    };

    // Инжектируем стили (один раз)
    function injectStyles() {
        if (document.getElementById('ui-animations-styles')) {
            return;
        }
        var style = document.createElement('style');
        style.id = 'ui-animations-styles';
        style.textContent = [
            '.ui-anim-emoji-overlay {',
            '  position: fixed;',
            '  inset: 0;',
            '  display: flex;',
            '  align-items: center;',
            '  justify-content: center;',
            '  pointer-events: none;',
            '  z-index: 9999;',
            '  opacity: 0;',
            '  transition: opacity 0.25s ease;',
            '}',
            '.ui-anim-emoji-overlay--active {',
            '  opacity: 1;',
            '}',
            '.ui-anim-emoji-overlay--out {',
            '  opacity: 0;',
            '}',
            '.ui-anim-emoji {',
            '  font-size: 120px;',
            '  line-height: 1;',
            '  animation: ui-anim-emoji-pop 0.5s cubic-bezier(0.34, 1.56, 0.64, 1);',
            '  filter: drop-shadow(0 4px 12px rgba(0, 0, 0, 0.25));',
            '}',
            '@keyframes ui-anim-emoji-pop {',
            '  0% {',
            '    transform: scale(0.3) rotate(-10deg);',
            '    opacity: 0;',
            '  }',
            '  50% {',
            '    transform: scale(1.15) rotate(5deg);',
            '    opacity: 1;',
            '  }',
            '  100% {',
            '    transform: scale(1) rotate(0deg);',
            '    opacity: 1;',
            '  }',
            '}'
        ].join('\n');
        document.head.appendChild(style);
    }

    // Инжектируем стили при загрузке
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', injectStyles);
    } else {
        injectStyles();
    }

    // Экспортируем в глобальную область
    window.UiAnimations = UiAnimations;
})();
