/**
 * ff_brief_form_v2.js
 *
 * Фронтенд для новой страницы заявки v2.
 * Реализует:
 * - State-based рендер таблицы
 * - Inline-редактирование ячеек
 * - Фронтовая загрузка/просмотр фото (без сервера)
 * - Excel-подобные фильтры по колонкам
 *
 * ВАЖНО: Никаких сетевых запросов (fetch, XMLHttpRequest).
 * Всё состояние живёт только в памяти браузера.
 *
 * === BRIEF_FORM_V2 JS ===
 */

(function() {
    'use strict';

    // ========================================
    // ГЛОБАЛЬНОЕ СОСТОЯНИЕ
    // ========================================

    /**
     * ff2State - центральное хранилище данных
     *
     * Структура item:
     * {
     *   id: number,           // уникальный ID строки (генерируется на фронте)
     *   photo: { name, size, url } | null,  // объект фото или null
     *   name: string,         // наименование
     *   ean: string,          // баркод EAN
     *   article: string,      // артикул
     *   brand: string,        // бренд
     *   country: string,      // страна
     *   color: string,        // цвет
     *   size: string,         // размер
     *   volume_l: string,     // объём в литрах
     *   qty: string,          // количество
     *   distribution: object, // данные распределения (для модалки)
     *   kiz: boolean,         // флаг КИЗ
     *   notes: string,        // примечания
     * }
     */
    var ff2State = {
        wbItems: [],      // массив товаров для вкладки WB
        ozonItems: [],    // массив товаров для вкладки Ozon
        wbFilters: {},    // фильтры WB: { field: Set([values]) }
        ozonFilters: {},  // фильтры Ozon
        wbSelected: new Set(),    // выбранные ID (WB)
        ozonSelected: new Set(),  // выбранные ID (Ozon)
        nextId: 1,        // счётчик для генерации ID
        pendingPhotoScope: null,  // 'wb' | 'ozon' | null
        pendingPhotoRowIndex: null, // индекс строки для загрузки фото
        activeTab: 'wb',  // текущая активная вкладка
        lastFocusedCell: null,    // { scope, rowIndex, fieldName } — для filldown
        warehouses: (typeof ff2DefaultWarehouses !== 'undefined' && Array.isArray(ff2DefaultWarehouses))
            ? ff2DefaultWarehouses.slice()
            : [],   // каталог всех использованных складов (из backend + добавленные)
    };

    /**
     * ff2DistributionState — состояние модалки распределения по складам
     * Аналог distributionState из v1
     */
var ff2DistributionState = {
    scope: null,        // 'wb' | 'ozon' — источник строки
    index: null,        // индекс строки в массиве
    working: {},        // текущее распределение: { warehouseName: qty }
    warehouses: [],     // список складов в модалке
    focusName: null,    // имя склада для фокуса после добавления
};

    /**
     * ff2HeaderStateByTab — состояние полей шапки заявки по табам
     * Синхронизируется с DOM-полями, хранится только в памяти браузера.
     */
    var ff2HeaderStateByTab = {
        wb: {
            marketplace: 'WB',
            sellerAccount: '',
            supplyNumber: '',
            shipDate: '',
            comment: ''
        },
        ozon: {
            marketplace: 'OZON',
            sellerAccount: '',
            supplyNumber: '',
            shipDate: '',
            comment: ''
        }
    };

    // brief_id по табам
    var ff2BriefIdByTab = { wb: null, ozon: null };

    // Последние отправленные пачки items по табам (для сопоставления ответов)
    var ff2LastSentItemsMetaByTab = { wb: [], ozon: [] };

    // Сохранённые ID строк по табам (для delete_ids)
    var ff2PersistedItemIdsByTab = { wb: new Set(), ozon: new Set() };

    /**
     * Указатели на DOM-элементы шапки
     */
    var ff2HeaderElements = {
        marketplace: null,
        sellerAccount: null,
        supplyNumber: null,
        shipDate: null,
        comment: null,
    };

    function ff2GetActiveScope() {
        return ff2State.activeTab || 'wb';
    }

    function ff2GetHeaderState(scope) {
        var resolved = ff2HeaderStateByTab[scope || ff2GetActiveScope()];
        return resolved || ff2HeaderStateByTab.wb;
    }

    function ff2SetBriefIdForScope(scope, briefId) {
        var targetScope = scope || ff2GetActiveScope();
        if (typeof briefId === 'undefined' || briefId === null) return;
        var numeric = Number(briefId);
        if (!Number.isFinite(numeric)) return;
        ff2BriefIdByTab[targetScope] = numeric;
    }

    function ff2GetBriefIdForScope(scope) {
        var targetScope = scope || ff2GetActiveScope();
        var val = ff2BriefIdByTab[targetScope];
        return (val === undefined || val === null) ? null : Number(val);
    }

    function ff2CaptureHeaderInputs(scope) {
        var currentScope = scope || ff2GetActiveScope();
        var state = ff2GetHeaderState(currentScope);
        if (ff2HeaderElements.marketplace) {
            state.marketplace = ff2HeaderElements.marketplace.value || state.marketplace;
        }
        if (ff2HeaderElements.sellerAccount) {
            state.sellerAccount = ff2HeaderElements.sellerAccount.value || '';
        }
        if (ff2HeaderElements.supplyNumber) {
            state.supplyNumber = ff2HeaderElements.supplyNumber.value || '';
        }
        if (ff2HeaderElements.shipDate) {
            state.shipDate = ff2HeaderElements.shipDate.value || '';
        }
        if (ff2HeaderElements.comment) {
            state.comment = ff2HeaderElements.comment.value || '';
        }
    }

    function ff2RenderHeaderState(scope) {
        var currentScope = scope || ff2GetActiveScope();
        var state = ff2GetHeaderState(currentScope);
        if (ff2HeaderElements.marketplace) {
            var desired = state.marketplace || (currentScope === 'ozon' ? 'OZON' : 'WB');
            ff2HeaderElements.marketplace.value = desired;
        }
        if (ff2HeaderElements.sellerAccount) {
            ff2HeaderElements.sellerAccount.value = state.sellerAccount || '';
        }
        if (ff2HeaderElements.supplyNumber) {
            ff2HeaderElements.supplyNumber.value = state.supplyNumber || '';
        }
        if (ff2HeaderElements.shipDate) {
            ff2HeaderElements.shipDate.value = state.shipDate || '';
        }
        if (ff2HeaderElements.comment) {
            ff2HeaderElements.comment.value = state.comment || '';
        }
    }

    /**
     * ff2ImportState — состояние импорта Excel WB/OZON
     * Используется для модалки импорта номенклатуры из Excel.
     */
    var ff2ImportState = {
        source: 'wb',       // 'wb' или 'ozon' — источник импорта
        rows: [],           // полный массив строк для импорта (от backend)
        previewRows: [],    // первые N строк для превью
        warnings: [],       // предупреждения
        duplicates: [],     // найденные дубликаты
        missingColumns: [], // пропущенные колонки
        distributionColumns: [], // найденные колонки распределения по складам
        totalRows: 0,       // общее количество строк
        clearBeforeImport: false, // флаг "очистить перед импортом"
        loading: false      // флаг загрузки
    };

    var ff2RootEl = document.querySelector('[data-ff2-mock]');
    var ff2IsMock = ff2RootEl && ff2RootEl.getAttribute('data-ff2-mock') === '1';
    var ff2InitialBriefId = ff2RootEl
        ? (Number(ff2RootEl.getAttribute('data-ff2-brief-id') || '') || null)
        : null;

    // Если бекенд передал исходные значения — инициализируем ими шапку и id по соответствующему табу
    if (typeof window !== 'undefined' && window.ff2InitialHeaderState) {
        try {
            var initState = window.ff2InitialHeaderState || {};
            var scopeFromMarketplace = (initState.marketplace || '').toUpperCase() === 'OZON' ? 'ozon' : 'wb';
            var stateRef = ff2GetHeaderState(scopeFromMarketplace);
            if (initState.marketplace) stateRef.marketplace = initState.marketplace;
            if (initState.title) stateRef.supplyNumber = initState.title;
            if (initState.planned_ship_date) stateRef.shipDate = initState.planned_ship_date;
            if (initState.comment) stateRef.comment = initState.comment;
            if (initState.extras && typeof initState.extras === 'object' && initState.extras.seller_account) {
                stateRef.sellerAccount = initState.extras.seller_account;
            }
            // Инициализируем brief_id в нужный таб (если страница редактирования)
            if (ff2InitialBriefId) {
                ff2SetBriefIdForScope(scopeFromMarketplace, ff2InitialBriefId);
                ff2State.activeTab = scopeFromMarketplace;
            }
        } catch (e) {
            console.warn('ff2: failed to hydrate header state', e);
        }
    }

    // Экспорт для отладки в консоли
    window.ff2State = ff2State;
    window.ff2HeaderStateByTab = ff2HeaderStateByTab;
    window.ff2ImportState = ff2ImportState;
    window.ff2DistributionState = ff2DistributionState;
    window.ff2BriefIdByTab = ff2BriefIdByTab;

    // Список редактируемых полей
    var EDITABLE_FIELDS = ['name', 'ean', 'article', 'brand', 'supplier', 'country', 'color', 'size', 'volume_l', 'qty', 'notes'];

    // Список полей для фильтров
    var FILTERABLE_FIELDS = ['name', 'ean', 'article', 'brand', 'country', 'color', 'size'];

    // Метки колонок для фильтров
    var FIELD_LABELS = {
        name: 'Наименование',
        title: 'Название / Артикул',
        ean: 'Баркод (EAN)',
        article: 'Артикул',
        brand: 'Бренд',
        supplier: 'Поставщик',
        country: 'Страна',
        color: 'Цвет',
        size: 'Размер',
        volume_l: 'Объем, л.',
        qty: 'Кол-во',
        notes: 'Что делать с товаром',
        supply_label: 'Поставка',
        warehouse_name: 'Склад',
        accepted_good: 'Принято',
        packed_qty: 'Упаковано',
        available: 'Доступно'
    };

    // ========================================
    // ВСПОМОГАТЕЛЬНЫЕ ФУНКЦИИ
    // ========================================

    var ff2ActionsContainer = null;

    function escapeHtml(str) {
        if (str == null) return '';
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    function generateId() {
        return ff2State.nextId++;
    }

    function getItems(scope) {
        if (scope === 'ozon') return ff2State.ozonItems;
        if (scope === 'stock') return ff2StockState.items;
        return ff2State.wbItems;
    }

    function setItems(scope, items) {
        if (scope === 'ozon') {
            ff2State.ozonItems = items;
        } else {
            ff2State.wbItems = items;
        }
    }

    function ff2ValidateItemLocal(item) {
        var summary = {
            photo: false,
            ean: false,
            name: false,
            supplier: false,
            color: false,
            distribution: false,
            action: false
        };
        var trim = function(v) { return (v || '').toString().trim(); };

        var hasPhoto = Boolean(
            (item.photo && item.photo.url) ||
            item.photo_path ||
            item.external_photo_url ||
            item.no_photo
        );
        if (!hasPhoto) {
            summary.photo = true;
        }

        var name = trim(item.name);
        if (!name) summary.name = true;

        var ean = trim(item.ean);
        if (!ean || !/^\d{12,14}$/.test(ean)) {
            summary.ean = true;
        }

        var supplier = trim(item.supplier);
        if (!supplier) summary.supplier = true;

        var color = trim(item.color);
        if (!color) summary.color = true;

        var notes = trim(item.notes || item.work_notes);
        if (!notes) summary.action = true;

        var qtyVal = parseInt(item.qty, 10);
        if (!Number.isFinite(qtyVal) || qtyVal <= 0) {
            qtyVal = null;
        }
        var distribution = item.distribution || {};
        var total = 0;
        if (distribution && typeof distribution === 'object') {
            Object.keys(distribution).forEach(function(key) {
                var v = Number(distribution[key]);
                if (isFinite(v) && v > 0) total += v;
            });
        }
        if (qtyVal !== null && total < qtyVal) {
            summary.distribution = true;
        }

        return summary;
    }

    function ff2CollectLocalSummary() {
        var summary = {
            no_photo_items: 0,
            no_ean_items: 0,
            no_supplier_items: 0,
            no_color_items: 0,
            no_distribution_items: 0,
            no_action_items: 0,
            no_name_items: 0,
            has_items: false,
            has_warnings: false
        };
        var items = [].concat(ff2State.wbItems || [], ff2State.ozonItems || []);
        summary.has_items = items.length > 0;
        items.forEach(function(item) {
            var res = ff2ValidateItemLocal(item || {});
            if (res.photo) summary.no_photo_items += 1;
            if (res.ean) summary.no_ean_items += 1;
            if (res.supplier) summary.no_supplier_items += 1;
            if (res.color) summary.no_color_items += 1;
            if (res.distribution) summary.no_distribution_items += 1;
            if (res.action) summary.no_action_items += 1;
            if (res.name) summary.no_name_items += 1;
        });
        summary.has_warnings = (!summary.has_items) || (
            summary.no_photo_items ||
            summary.no_ean_items ||
            summary.no_supplier_items ||
            summary.no_color_items ||
            summary.no_distribution_items ||
            summary.no_action_items ||
            summary.no_name_items
        );
        return summary;
    }

    function ff2UpdateToplineStatus() {
        var summary = ff2CollectLocalSummary();
        var statusEl = document.getElementById('ff2-brief-status');
        var textEl = document.getElementById('ff2-brief-status-text');
        if (!statusEl || !textEl) return;

        statusEl.classList.toggle('ff2-brief-status--issues', summary.has_warnings);
        if (summary.has_warnings) {
            if (!summary.has_items) {
                textEl.textContent = 'Добавьте товары и заполните обязательные поля';
            } else {
                var parts = [];
                if (summary.no_photo_items) parts.push('Фото — ' + summary.no_photo_items + ' строк(и)');
                if (summary.no_ean_items) parts.push('Баркод — ' + summary.no_ean_items + ' строк(и)');
                if (summary.no_supplier_items) parts.push('Поставщик — ' + summary.no_supplier_items + ' строк(и)');
                if (summary.no_color_items) parts.push('Цвет — ' + summary.no_color_items + ' строк(и)');
                if (summary.no_distribution_items) parts.push('Распределение — ' + summary.no_distribution_items + ' строк(и)');
                if (summary.no_action_items) parts.push('Что делать с товаром — ' + summary.no_action_items + ' строк(и)');
                if (summary.no_name_items) parts.push('Наименование — ' + summary.no_name_items + ' строк(и)');
                textEl.textContent = 'В заявке есть незаполненные обязательные поля: ' + parts.join(' · ');
            }
        } else {
            textEl.textContent = 'Все обязательные поля в заявке заполнены';
        }
    }

    function getFilters(scope) {
        if (scope === 'ozon') return ff2State.ozonFilters;
        if (scope === 'stock') return ff2StockState.filters;
        return ff2State.wbFilters;
    }

    function getSelected(scope) {
        return scope === 'ozon' ? ff2State.ozonSelected : ff2State.wbSelected;
    }

    /**
     * Проверка пустого значения (как в v1)
     */
    function isValueEmpty(value) {
        if (value === null || typeof value === 'undefined') return true;
        if (typeof value === 'string') return value.trim() === '';
        return false;
    }

    /**
     * Показать toast-уведомление
     * @param {string} type - 'success' | 'error' | 'info'
     * @param {string} message - текст уведомления
     */
    function ff2ShowToast(type, message) {
        var container = document.getElementById('ff2-toast-container');
        if (!container) {
            console.warn('ff2ShowToast: контейнер не найден');
            return;
        }
        var toast = document.createElement('div');
        toast.className = 'ff2-toast ff2-toast-' + (type || 'info');
        toast.textContent = message || '';
        container.appendChild(toast);

        // Клик — закрыть
        toast.addEventListener('click', function() {
            toast.classList.add('hiding');
            setTimeout(function() { toast.remove(); }, 200);
        });

        // Автоудаление через 4 секунды
        setTimeout(function() {
            if (toast.parentNode) {
                toast.classList.add('hiding');
                setTimeout(function() { toast.remove(); }, 200);
            }
        }, 4000);
    }

    if (typeof window !== 'undefined') {
        window.ff2ShowToast = ff2ShowToast;
    }

    // Лёгкий логгер: пишет события в logs/frontend_calc.log через /api/logs/frontend
    function ff2DebugLog(topic, message, details) {
        try {
            fetch('/api/logs/frontend', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'same-origin',
                body: JSON.stringify({
                    event: 'ff2_' + (topic || 'misc'),
                    payload: {
                        message: message || '',
                        details: details || null
                    }
                })
            });
        } catch (e) {
            // best-effort
        }
    }

    // ========================================
    // FILLDOWN (Заполнить столбец)
    // ========================================

    /**
     * Запомнить последнюю активную ячейку (для filldown)
     */
    function ff2SetLastFocusedCell(scope, rowIndex, fieldName) {
        if (typeof rowIndex !== 'number' || !Number.isFinite(rowIndex)) return;
        if (!fieldName) return;
        ff2State.lastFocusedCell = { scope: scope, rowIndex: rowIndex, fieldName: fieldName };
    }

    /**
     * Заполнить столбец из указанной ячейки
     * Берёт значение из items[rowIndex][fieldName] и копирует во все пустые ячейки того же поля
     */
    function ff2FillColumnFromCell(scope, rowIndex, fieldName) {
        var items = getItems(scope);
        var sourceItem = items[rowIndex];
        if (!sourceItem || !fieldName) return;

        var value = sourceItem[fieldName];
        if (isValueEmpty(value)) {
            console.log('ff2 filldown: исходная ячейка пуста');
            return;
        }

        var changed = false;
        for (var i = 0; i < items.length; i++) {
            if (isValueEmpty(items[i][fieldName])) {
                items[i][fieldName] = value;
                changed = true;
            }
        }

        if (changed) {
            ff2RenderTable(scope);
            console.log('ff2 filldown: столбец ' + fieldName + ' заполнен значением "' + value + '"');
        } else {
            console.log('ff2 filldown: нет пустых ячеек для заполнения');
        }
    }

    /**
     * Заполнить столбец из последней активной ячейки
     * Вызывается по клику на кнопку "Заполнить столбец"
     */
    function ff2FillColumnFromFocusedCell() {
        var focusInfo = ff2State.lastFocusedCell;
        if (!focusInfo || !focusInfo.fieldName) {
            alert('Выберите ячейку, из которой заполнять столбец');
            return;
        }
        ff2FillColumnFromCell(focusInfo.scope, focusInfo.rowIndex, focusInfo.fieldName);
    }

    // ========================================
    // ФИЛЬТРАЦИЯ
    // ========================================

    /**
     * Получить отфильтрованный массив items
     */
    function ff2GetFilteredItems(scope) {
        if (scope === 'stock') {
            return ff2GetFilteredStockItems();
        }
        var items = getItems(scope);
        var filters = getFilters(scope);

        if (!Object.keys(filters).length) {
            return items;
        }

        return items.filter(function(item) {
            return Object.keys(filters).every(function(field) {
                var allowedValues = filters[field];
                if (!allowedValues || allowedValues.size === 0) return true;
                var value = (item[field] || '').toString();
                return allowedValues.has(value);
            });
        });
    }

    /**
     * Получить уникальные значения поля для фильтра
     */
    function ff2GetUniqueValues(scope, field) {
        if (scope === 'stock') {
            return ff2GetStockUniqueValues(field);
        }
        var items = getItems(scope);
        var values = new Set();
        items.forEach(function(item) {
            var val = (item[field] || '').toString();
            if (val) values.add(val);
        });
        return Array.from(values).sort();
    }

    // ========================================
    // РАСПРЕДЕЛЕНИЕ ПО СКЛАДАМ — ФУНКЦИИ РЕНДЕРА
    // ========================================

    /**
     * Построить краткое резюме распределения для столбца "Склады"
     * Аналог renderDistributionPreview из v1
     * @param {Object} item — объект строки
     * @returns {string} — HTML для ячейки
     */
    function ff2BuildDistributionSummary(item) {
        var distribution = item.distribution || {};
        var entries = [];
        Object.keys(distribution).forEach(function(name) {
            var qty = Number(distribution[name]) || 0;
            if (qty > 0) {
                entries.push({ name: name, qty: qty });
            }
        });

        if (!entries.length) {
            return '<span class="ff-muted">—</span>';
        }

        // Полный текст для title
        var full = entries.map(function(e) {
            return escapeHtml(e.name) + ': ' + e.qty;
        }).join(', ');

        // Краткий текст: первые 3 склада
        var shortEntries = entries.slice(0, 3).map(function(e) {
            return escapeHtml(e.name) + ' ' + e.qty;
        });
        var shortText = shortEntries.join(' / ');
        if (entries.length > 3) {
            shortText += ' ...';
        }

        return '<span class="ff-distribution-badge" title="' + escapeHtml(full) + '">' + shortText + '</span>';
    }

    // ========================================
    // РАСПРЕДЕЛЕНИЕ ПО СКЛАДАМ — ЭЛЕМЕНТЫ И ФУНКЦИИ МОДАЛКИ
    // ========================================

    /**
     * Элементы DOM для модалки распределения
     */
    var ff2DistElements = {
        modal: null,
        title: null,
        declared: null,
        allocated: null,
        remaining: null,
        available: null,
        body: null,
        evenBtn: null,
        clearBtn: null,
        addBtn: null,
        saveBtn: null,
        cancelBtn: null,
    };

    /**
     * Инициализация элементов модалки распределения
     */
    function ff2InitDistributionElements() {
        ff2DistElements.modal = document.getElementById('ff2-distribution-modal');
        ff2DistElements.title = document.getElementById('ff2-dist-title');
        ff2DistElements.declared = document.getElementById('ff2-dist-declared');
        ff2DistElements.allocated = document.getElementById('ff2-dist-allocated');
        ff2DistElements.remaining = document.getElementById('ff2-dist-remaining');
        ff2DistElements.available = document.getElementById('ff2-dist-available');
        ff2DistElements.body = document.getElementById('ff2-dist-body');
        ff2DistElements.evenBtn = document.getElementById('ff2-dist-even');
        ff2DistElements.clearBtn = document.getElementById('ff2-dist-clear');
        ff2DistElements.addBtn = document.getElementById('ff2-dist-add');
        ff2DistElements.saveBtn = document.getElementById('ff2-dist-save');
        ff2DistElements.cancelBtn = document.getElementById('ff2-dist-cancel');
        ff2DistElements.totals = document.getElementById('ff2-dist-totals');
        ff2DistElements.itemHint = document.getElementById('ff2-dist-item-hint');
    }

    function ff2RenderDistributionItemHint(item) {
        var container = ff2DistElements.itemHint;
        if (!container) return;
        var pairs = [];
        if (item && item.distribution && typeof item.distribution === 'object') {
            Object.keys(item.distribution).forEach(function(name) {
                var qty = Number(item.distribution[name]) || 0;
                if (qty > 0 && name) {
                    pairs.push({ name: name, qty: qty });
                }
            });
        }
        pairs.sort(function(a, b) { return a.name.localeCompare(b.name, 'ru'); });
        container.classList.remove('ff-distribution-item-hint--empty');
        if (!pairs.length) {
            container.classList.add('ff-distribution-item-hint--empty');
            container.innerHTML = 'Для этого товара распределение ещё не задано';
            return;
        }
        var parts = pairs.map(function(p) {
            return '<span class="ff-distribution-item-hint__item">' +
                escapeHtml(p.name) + ' — ' + p.qty + ' шт</span>';
        });
        container.innerHTML =
            '<span class="ff-distribution-item-hint__label">Для этого товара уже указано:</span>' +
            parts.join('');
    }

    function ff2RenderDistributionTotalsHint() {
        var container = ff2DistElements.totals;
        if (!container) return;
        var totals = {};
        ['wb', 'ozon'].forEach(function(scope) {
            var items = getItems(scope);
            if (!Array.isArray(items)) return;
            items.forEach(function(it) {
                if (!it || !it.distribution || typeof it.distribution !== 'object') return;
                Object.keys(it.distribution).forEach(function(name) {
                    var qty = Number(it.distribution[name]) || 0;
                    if (qty > 0 && name) {
                        totals[name] = (totals[name] || 0) + qty;
                    }
                });
            });
        });
        var names = Object.keys(totals).sort(function(a, b) { return a.localeCompare(b, 'ru'); });
        if (!names.length) {
            container.setAttribute('hidden', 'hidden');
            container.innerHTML = '';
            return;
        }
        var parts = names.map(function(name) {
            return '<span class="ff-distribution-totals__item">' +
                escapeHtml(name) + ' — ' + totals[name] + ' шт</span>';
        });
        container.innerHTML =
            '<span class="ff-distribution-totals__label">По всей заявке уже распределено:</span>' +
            parts.join('');
        container.removeAttribute('hidden');
    }

    /**
     * Открыть модалку распределения для строки
     * @param {string} scope — 'wb' | 'ozon'
     * @param {number} index — индекс строки
     */
    function ff2OpenDistributionModal(scope, index) {
        var items = getItems(scope);
        var item = items[index];
        if (!item) return;

        // Инициализация состояния
        ff2DistributionState.scope = scope;
        ff2DistributionState.index = index;

        var existingDistribution = item.distribution || {};
        var distributionEntries = [];
        Object.keys(existingDistribution).forEach(function(name) {
            var qty = Number(existingDistribution[name]) || 0;
            if (qty > 0) {
                distributionEntries.push({ name: name, qty: qty });
            }
        });

        ff2DistributionState.warehouses = distributionEntries.map(function(e) { return e.name; });
        ff2DistributionState.working = {};
        ff2DistributionState.focusName = null;

        distributionEntries.forEach(function(e) {
            ff2DistributionState.working[e.name] = e.qty;
        });

        // Обновляем глобальный каталог складов
        Object.keys(existingDistribution).forEach(function(name) {
            if (ff2State.warehouses.indexOf(name) === -1) {
                ff2State.warehouses.push(name);
            }
        });

        // Обновляем UI модалки
        if (ff2DistElements.title) {
            ff2DistElements.title.textContent = item.name || ('Товар #' + (index + 1));
        }
        if (ff2DistElements.declared) {
            ff2DistElements.declared.textContent = item.qty || '0';
        }

        ff2RenderDistributionItemHint(item);
        ff2RenderDistributionModalTable();
        ff2RenderDistributionAvailable();
        ff2RenderDistributionTotalsHint();

        // Показываем модалку
        if (ff2DistElements.modal) {
            ff2DistElements.modal.removeAttribute('hidden');
        }
    }

    /**
     * Закрыть модалку распределения
     */
    function ff2CloseDistributionModal() {
        if (ff2DistElements.modal) {
            ff2DistElements.modal.setAttribute('hidden', 'hidden');
        }
        ff2DistributionState.scope = null;
        ff2DistributionState.index = null;
        ff2DistributionState.working = {};
        ff2DistributionState.warehouses = [];
        ff2DistributionState.focusName = null;
    }

    /**
     * Рендер таблицы складов в модалке
     */
    function ff2RenderDistributionModalTable() {
        var body = ff2DistElements.body;
        if (!body) return;
        body.innerHTML = '';

        var hasWarehouses = ff2DistributionState.warehouses.length > 0;

        if (!hasWarehouses) {
            var emptyRow = document.createElement('tr');
            emptyRow.className = 'ff-distribution-empty';
            emptyRow.innerHTML = '<td colspan="3"><span class="ff-muted">Выберите склад выше, чтобы начать распределение</span></td>';
            body.appendChild(emptyRow);
            if (ff2DistElements.evenBtn) ff2DistElements.evenBtn.setAttribute('disabled', 'disabled');
            if (ff2DistElements.clearBtn) ff2DistElements.clearBtn.setAttribute('disabled', 'disabled');
        } else {
            if (ff2DistElements.evenBtn) ff2DistElements.evenBtn.removeAttribute('disabled');
            if (ff2DistElements.clearBtn) ff2DistElements.clearBtn.removeAttribute('disabled');

            ff2DistributionState.warehouses.forEach(function(name) {
                if (!Object.prototype.hasOwnProperty.call(ff2DistributionState.working, name)) {
                    ff2DistributionState.working[name] = 0;
                }
                var row = document.createElement('tr');
                var displayValue = Number(ff2DistributionState.working[name]) > 0
                    ? Number(ff2DistributionState.working[name])
                    : '';
                row.innerHTML =
                    '<td>' + escapeHtml(name) + '</td>' +
                    '<td><input type="number" min="0" step="1" value="' + displayValue + '" placeholder="0" data-warehouse="' + escapeHtml(name) + '"></td>' +
                    '<td class="ff-distribution-table__actions"><button type="button" class="btn btn-link ff2-dist-remove" data-warehouse="' + escapeHtml(name) + '">Удалить</button></td>';

                var input = row.querySelector('input');
                input.addEventListener('input', function(event) {
                    var parsed = parseInt(event.target.value, 10);
                    ff2DistributionState.working[name] = Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
                    ff2UpdateDistributionModalSummary();
                });

                var removeBtn = row.querySelector('.ff2-dist-remove');
                removeBtn.addEventListener('click', function() {
                    ff2RemoveWarehouse(name);
                });

                body.appendChild(row);
            });
        }

        ff2UpdateDistributionModalSummary();

        if (ff2DistributionState.focusName) {
            ff2FocusWarehouseInput(ff2DistributionState.focusName);
            ff2DistributionState.focusName = null;
        }
    }

    /**
     * Обновить счётчики в модалке
     */
    function ff2UpdateDistributionModalSummary() {
        var scope = ff2DistributionState.scope;
        var index = ff2DistributionState.index;
        if (scope === null || index === null) return;

        var items = getItems(scope);
        var item = items[index];
        if (!item) return;

        var declared = parseInt(item.qty, 10) || 0;
        var allocated = 0;
        Object.keys(ff2DistributionState.working).forEach(function(name) {
            allocated += (Number(ff2DistributionState.working[name]) || 0);
        });

        if (ff2DistElements.allocated) {
            ff2DistElements.allocated.textContent = allocated;
        }
        if (ff2DistElements.declared) {
            ff2DistElements.declared.textContent = declared;
        }

        var remaining = declared - allocated;
        if (ff2DistElements.remaining) {
            ff2DistElements.remaining.textContent = remaining;
            ff2DistElements.remaining.classList.toggle('ff-dist-remaining--negative', remaining < 0);
            ff2DistElements.remaining.classList.toggle('ff-dist-remaining--positive', remaining > 0);
        }
    }

    /**
     * Рендер доступных складов (чипы)
     */
    function ff2RenderDistributionAvailable() {
        var container = ff2DistElements.available;
        if (!container) return;

        var catalogue = ff2State.warehouses || [];
        var available = catalogue.filter(function(name) {
            return ff2DistributionState.warehouses.indexOf(name) === -1;
        });

        container.innerHTML = '';

        if (!available.length) {
            container.innerHTML = '<span class="ff-muted">Все склады добавлены</span>';
            return;
        }

        available.forEach(function(name) {
            var button = document.createElement('button');
            button.type = 'button';
            button.className = 'ff-distribution-chip';
            button.textContent = name;
            button.addEventListener('click', function() {
                ff2AddWarehouse(name);
            });
            container.appendChild(button);
        });
    }

    /**
     * Добавить склад в модалку
     */
    function ff2AddWarehouse(name, focusAfter) {
        if (typeof focusAfter === 'undefined') focusAfter = true;
        var trimmed = (name || '').toString().trim();
        if (!trimmed) return;

        if (ff2DistributionState.warehouses.indexOf(trimmed) === -1) {
            ff2DistributionState.warehouses.push(trimmed);
        }
        if (!Object.prototype.hasOwnProperty.call(ff2DistributionState.working, trimmed)) {
            ff2DistributionState.working[trimmed] = 0;
        }
        if (ff2State.warehouses.indexOf(trimmed) === -1) {
            ff2State.warehouses.push(trimmed);
        }

        ff2DistributionState.focusName = focusAfter ? trimmed : null;
        ff2RenderDistributionModalTable();
        ff2RenderDistributionAvailable();
    }

    /**
     * Удалить склад из модалки
     */
    function ff2RemoveWarehouse(name) {
        var idx = ff2DistributionState.warehouses.indexOf(name);
        if (idx === -1) return;
        ff2DistributionState.warehouses.splice(idx, 1);
        delete ff2DistributionState.working[name];
        ff2DistributionState.focusName = null;
        ff2RenderDistributionModalTable();
        ff2RenderDistributionAvailable();
    }

    /**
     * Установить фокус на input склада
     */
    function ff2FocusWarehouseInput(name) {
        if (!ff2DistElements.body) return;
        var escaped = name.replace(/["\\]/g, '\\$&');
        var target = ff2DistElements.body.querySelector('input[data-warehouse="' + escaped + '"]');
        if (target) {
            target.focus({ preventScroll: true });
            target.select();
        }
    }

    /**
     * Распределить поровну
     */
    function ff2EvenDistribution() {
        var scope = ff2DistributionState.scope;
        var index = ff2DistributionState.index;
        if (scope === null || index === null) return;

        var items = getItems(scope);
        var item = items[index];
        if (!item) return;

        var declared = parseInt(item.qty, 10) || 0;
        var names = ff2DistributionState.warehouses;
        if (!names.length) {
            alert('Добавьте склад, чтобы распределить количество.');
            return;
        }

        var base = Math.floor(declared / names.length);
        var remainder = declared - base * names.length;

        names.forEach(function(name) {
            var allocate = base + (remainder > 0 ? 1 : 0);
            ff2DistributionState.working[name] = allocate;
            remainder = Math.max(0, remainder - 1);
        });

        ff2RenderDistributionModalTable();
    }

    /**
     * Сбросить распределение
     */
    function ff2ClearDistribution() {
        ff2DistributionState.focusName = ff2DistributionState.warehouses[0] || null;
        ff2DistributionState.warehouses.forEach(function(name) {
            ff2DistributionState.working[name] = 0;
        });
        ff2RenderDistributionModalTable();
    }

    /**
     * Добавить свой склад (prompt)
     */
    function ff2AddCustomWarehouse() {
        var name = prompt('Название склада');
        if (!name || !name.trim()) return;
        ff2AddWarehouse(name.trim(), true);
    }

    /**
     * Сохранить распределение
     */
    function ff2SaveDistribution() {
        var scope = ff2DistributionState.scope;
        var index = ff2DistributionState.index;
        if (scope === null || index === null) return;

        var items = getItems(scope);
        var item = items[index];
        if (!item) return;

        var result = {};
        Object.keys(ff2DistributionState.working).forEach(function(name) {
            var qty = Number(ff2DistributionState.working[name]) || 0;
            if (qty > 0) {
                result[name] = qty;
            }
        });

        item.distribution = result;
        item.distribution_total = Object.keys(result).reduce(function(sum, name) {
            return sum + result[name];
        }, 0);

        // Перерендерим таблицу для обновления столбца "Склады"
        ff2RenderTable(scope);
        ff2CloseDistributionModal();

        console.log('ff2: распределение сохранено для строки #' + index, result);
    }

    /**
     * Инициализация обработчиков модалки распределения
     */
    function ff2InitDistributionHandlers() {
        ff2InitDistributionElements();

        // Кнопки модалки
        if (ff2DistElements.evenBtn) {
            ff2DistElements.evenBtn.addEventListener('click', ff2EvenDistribution);
        }
        if (ff2DistElements.clearBtn) {
            ff2DistElements.clearBtn.addEventListener('click', ff2ClearDistribution);
        }
        if (ff2DistElements.addBtn) {
            ff2DistElements.addBtn.addEventListener('click', ff2AddCustomWarehouse);
        }
        if (ff2DistElements.saveBtn) {
            ff2DistElements.saveBtn.addEventListener('click', ff2SaveDistribution);
        }
        if (ff2DistElements.cancelBtn) {
            ff2DistElements.cancelBtn.addEventListener('click', ff2CloseDistributionModal);
        }

        // Закрытие модалки
        if (ff2DistElements.modal) {
            // Клик по кнопке закрытия
            var closeBtn = ff2DistElements.modal.querySelector('[data-ff2-dist-action="close"]');
            if (closeBtn) {
                closeBtn.addEventListener('click', ff2CloseDistributionModal);
            }

            // Клик по фону (за пределами контента)
            ff2DistElements.modal.addEventListener('mousedown', function(event) {
                if (event.target === ff2DistElements.modal) {
                    ff2CloseDistributionModal();
                }
            });
        }

        // Escape для закрытия модалки
        document.addEventListener('keydown', function(event) {
            if (event.key === 'Escape' && ff2DistElements.modal && !ff2DistElements.modal.hasAttribute('hidden')) {
                ff2CloseDistributionModal();
            }
        });
    }

    // ========================================
    // РЕНДЕР ТАБЛИЦЫ
    // ========================================

    /**
     * Рендер одной строки таблицы
     */
    function ff2RenderRowHtml(item, index, scope) {
        var selected = getSelected(scope);
        var isSelected = selected.has(item.id);

        // Фото ячейка
        // Используем паттерн hover-превью из v1: обёртка .photo-hover + .photo-hover__large
        // При наведении — увеличенное превью (CSS), при клике — fullscreen overlay (JS)
        var photoHtml;
        if (item.photo && item.photo.url) {
            var safeUrl = escapeHtml(item.photo.url);
            photoHtml = '<div class="ff2-photo-cell">' +
                '<div class="photo-hover">' +
                    '<img src="' + safeUrl + '" alt="Фото" class="photo-thumb" data-action="photo-zoom" data-row-index="' + index + '">' +
                    '<div class="photo-hover__large"><img src="' + safeUrl + '" alt="Фото"></div>' +
                '</div>' +
                '</div>';
        } else {
            photoHtml = '<div class="ff2-photo-cell">' +
                '<button type="button" class="ff2-photo-upload-btn" data-action="photo-upload" data-row-index="' + index + '">Фото</button>' +
                '</div>';
        }

        // Статус (простая логика: error если qty=0, warning если нет фото, ok иначе)
        var statusClass = 'ff2-status-badge--ok';
        var statusIcon = '&#10003;';
        var statusTitle = 'Все в порядке';

        var qtyNum = parseInt(item.qty, 10);
        if (qtyNum === 0 || (item.qty === '' && item.name)) {
            statusClass = 'ff2-status-badge--error';
            statusIcon = '&#9940;';
            statusTitle = 'Количество = 0';
        } else if (!(item.photo || item.photo_path || item.no_photo)) {
            statusClass = 'ff2-status-badge--warning';
            statusIcon = '&#9888;';
            statusTitle = 'Нет фото';
        }

        var row = '<tr data-row-index="' + index + '" data-row-id="' + item.id + '">' +
            '<td class="col-select"><input type="checkbox" data-row-select data-scope="' + scope + '" data-id="' + item.id + '"' + (isSelected ? ' checked' : '') + '></td>' +
            '<td>' + photoHtml + '</td>' +
            '<td class="ff2-editable" data-field="name">' + escapeHtml(item.name || '') + '</td>' +
            '<td class="ff2-editable" data-field="ean">' + escapeHtml(item.ean || '') + '</td>' +
            '<td class="ff2-editable" data-field="article">' + escapeHtml(item.article || '') + '</td>' +
            '<td class="ff2-editable" data-field="brand">' + escapeHtml(item.brand || '') + '</td>' +
            '<td class="ff2-editable" data-field="supplier">' + escapeHtml(item.supplier || '') + '</td>' +
            '<td class="ff2-editable" data-field="country">' + escapeHtml(item.country || '') + '</td>' +
            '<td class="ff2-editable" data-field="color">' + escapeHtml(item.color || '') + '</td>' +
            '<td class="ff2-editable" data-field="size">' + escapeHtml(item.size || '') + '</td>' +
            '<td class="ff2-editable" data-field="volume_l">' + escapeHtml(item.volume_l || '') + '</td>' +
            '<td class="ff2-editable" data-field="qty">' + escapeHtml(item.qty || '') + '</td>' +
            '<td>' +
                '<button type="button" class="ff2-distribution-btn" data-action="distribution" data-row-index="' + index + '" title="Распределить по складам">Распределить</button>' +
            '</td>' +
            '<td class="ff2-warehouses-cell">' + ff2BuildDistributionSummary(item) + '</td>' +
            '<td class="ff2-col-kiz">' +
                '<button type="button" class="ff2-icon-btn ff2-icon-btn--kiz" data-action="kiz" data-row-index="' + index + '" title="Настроить КИЗ">&#128196;</button>' +
            '</td>' +
            '<td class="ff2-editable" data-field="notes">' + escapeHtml(item.notes || '') + '</td>' +
            '<td>' +
                '<span class="ff2-status-badge ' + statusClass + '" title="' + statusTitle + '">' + statusIcon + '</span>' +
            '</td>' +
            '<td>' +
                '<button type="button" class="ff2-icon-btn ff2-icon-btn--delete" data-action="delete" data-row-index="' + index + '" title="Удалить строку">&#128465;</button>' +
            '</td>' +
            '</tr>';

        return row;
    }

    /**
     * Рендер всей таблицы
     */
    function ff2RenderTable(scope) {
        var tbodyId = scope === 'ozon' ? 'ff2-items-body-ozon' : 'ff2-items-body-wb';
        var metaId = scope === 'ozon' ? 'ff2-table-meta-ozon' : 'ff2-table-meta-wb';
        var tbody = document.getElementById(tbodyId);
        var metaEl = document.getElementById(metaId);

        if (!tbody) return;

        var filteredItems = ff2GetFilteredItems(scope);
        var allItems = getItems(scope);

        if (!allItems.length) {
            tbody.innerHTML = '<tr><td colspan="17" class="table-empty">Добавьте товары из номенклатуры, Excel или поставки.</td></tr>';
            if (metaEl) metaEl.textContent = 'Найдено строк: 0';
            return;
        }

        if (!filteredItems.length) {
            tbody.innerHTML = '<tr><td colspan="17" class="table-empty">По текущим фильтрам строки не найдены.</td></tr>';
            if (metaEl) metaEl.textContent = 'Найдено строк: 0 (всего: ' + allItems.length + ')';
            return;
        }

        var html = filteredItems.map(function(item, idx) {
            // Находим реальный индекс в исходном массиве
            var realIndex = allItems.indexOf(item);
            return ff2RenderRowHtml(item, realIndex, scope);
        }).join('');

        tbody.innerHTML = html;
        if (metaEl) {
            if (filteredItems.length === allItems.length) {
                metaEl.textContent = 'Найдено строк: ' + allItems.length;
            } else {
                metaEl.textContent = 'Отображается: ' + filteredItems.length + ' из ' + allItems.length;
            }
        }

        // Обновляем master checkbox
        ff2UpdateMasterCheckbox(scope);
        ff2UpdateToplineStatus();
    }

    /**
     * Обновить состояние master checkbox
     */
    function ff2UpdateMasterCheckbox(scope) {
        var selectAllId = scope === 'ozon' ? 'ff2-select-all-ozon' : 'ff2-select-all-wb';
        var selectAll = document.getElementById(selectAllId);
        if (!selectAll) return;

        var filtered = ff2GetFilteredItems(scope);
        var selected = getSelected(scope);

        if (!filtered.length) {
            selectAll.checked = false;
            selectAll.indeterminate = false;
            return;
        }

        var selectedCount = filtered.filter(function(item) {
            return selected.has(item.id);
        }).length;

        selectAll.checked = selectedCount === filtered.length;
        selectAll.indeterminate = selectedCount > 0 && selectedCount < filtered.length;
    }

    // ========================================
    // INLINE-РЕДАКТИРОВАНИЕ
    // ========================================

    function ff2ActivateEdit(cell, scope) {
        if (!cell || cell.querySelector('.ff2-cell-editor')) return;

        var field = cell.dataset.field;
        if (!field || EDITABLE_FIELDS.indexOf(field) === -1) return;

        var row = cell.closest('tr');
        var rowIndex = parseInt(row.dataset.rowIndex, 10);
        if (isNaN(rowIndex)) return;

        var items = getItems(scope);
        var item = items[rowIndex];
        if (!item) return;

        // Запоминаем активную ячейку для filldown
        ff2SetLastFocusedCell(scope, rowIndex, field);

        var currentText = cell.textContent || '';
        var isTextarea = field === 'notes';

        var input;
        if (isTextarea) {
            input = document.createElement('textarea');
            input.rows = 2;
        } else {
            input = document.createElement('input');
            input.type = 'text';
        }

        input.className = 'ff2-cell-editor';
        input.value = currentText;

        input.addEventListener('keydown', function(e) {
            if (e.key === 'Enter' && !(isTextarea && e.shiftKey)) {
                e.preventDefault();
                ff2FinishEdit(cell, input, true, scope, rowIndex, field);
            }
            if (e.key === 'Escape') {
                e.preventDefault();
                ff2FinishEdit(cell, input, false, scope, rowIndex, field);
            }
        });

        input.addEventListener('blur', function() {
            // Небольшая задержка чтобы обработать Enter раньше blur
            setTimeout(function() {
                if (cell.contains(input)) {
                    ff2FinishEdit(cell, input, true, scope, rowIndex, field);
                }
            }, 50);
        });

        cell.appendChild(input);
        input.focus();
        input.select();
    }

    function ff2FinishEdit(cell, input, apply, scope, rowIndex, field) {
        var items = getItems(scope);
        var item = items[rowIndex];
        if (!item) return;

        var newValue = apply ? input.value : (item[field] || '');
        item[field] = newValue;
        cell.textContent = newValue;

        // Перерендерим для обновления статуса если изменилось qty
        if (field === 'qty') {
            ff2RenderTable(scope);
        }
    }

    // ========================================
    // ФОТО: ЗАГРУЗКА, ПРЕВЬЮ, УВЕЛИЧЕНИЕ
    // ========================================

    function ff2RequestPhotoUpload(scope, rowIndex) {
        var input = document.getElementById('ff2-photo-input');
        if (!input) return;

        ff2State.pendingPhotoScope = scope;
        ff2State.pendingPhotoRowIndex = rowIndex;
        input.value = '';
        input.click();
    }

    function ff2HandlePhotoSelected(file) {
        if (!file || !ff2State.pendingPhotoScope) return;

        var scope = ff2State.pendingPhotoScope;
        var rowIndex = ff2State.pendingPhotoRowIndex;
        var items = getItems(scope);
        var item = items[rowIndex];

        if (!item) {
            ff2State.pendingPhotoScope = null;
            ff2State.pendingPhotoRowIndex = null;
            return;
        }

        // Освобождаем старый ObjectURL если был
        if (item.photo && item.photo.url && item.photo.url.startsWith('blob:')) {
            URL.revokeObjectURL(item.photo.url);
        }

        // Создаём ObjectURL для нового файла
        var url = URL.createObjectURL(file);
        item.photo = {
            name: file.name,
            size: file.size,
            url: url
        };
        item.photoFile = file;
        item.no_photo = false;

        ff2State.pendingPhotoScope = null;
        ff2State.pendingPhotoRowIndex = null;

        // Перерендерим таблицу
        ff2RenderTable(scope);
    }

    function ff2ShowPhotoZoom(url) {
        var overlay = document.getElementById('ff2-photo-overlay');
        var img = document.getElementById('ff2-photo-overlay-img');
        if (!overlay || !img) return;

        img.src = url;
        overlay.hidden = false;
    }

    function ff2HidePhotoZoom() {
        var overlay = document.getElementById('ff2-photo-overlay');
        if (overlay) {
            overlay.hidden = true;
        }
    }

    // ========================================
    // ФИЛЬТРЫ
    // ========================================

    var currentFilterScope = null;
    var currentFilterField = null;

    function ff2OpenFilterMenu(scope, field, anchor) {
        var menu = document.getElementById('ff2-filter-menu');
        if (!menu) return;

        currentFilterScope = scope;
        currentFilterField = field;

        var rect = anchor.getBoundingClientRect();
        var uniqueValues = ff2GetUniqueValues(scope, field);
        var filters = getFilters(scope);
        var activeFilter = filters[field];

        var label = FIELD_LABELS[field] || field;

        var listHtml = '';
        if (!uniqueValues.length) {
            listHtml = '<div class="filter-empty">Нет значений</div>';
        } else {
            listHtml = uniqueValues.map(function(val) {
                var checked = !activeFilter || activeFilter.has(val) ? 'checked' : '';
                var safeVal = escapeHtml(val);
                return '<label><input type="checkbox" data-filter-value="' + safeVal + '" ' + checked + '> ' + safeVal + '</label>';
            }).join('');
        }

        menu.innerHTML =
            '<div class="filter-menu__header"><strong>Фильтр: ' + escapeHtml(label) + '</strong></div>' +
            '<div class="filter-menu__actions">' +
                '<button type="button" data-filter-select="all">Выбрать всё</button>' +
                '<button type="button" data-filter-select="none">Сбросить</button>' +
            '</div>' +
            '<div class="filter-menu__list">' + listHtml + '</div>' +
            '<div class="filter-menu__footer">' +
                '<button type="button" data-filter-apply>Применить</button>' +
            '</div>';

        menu.style.top = (rect.bottom + window.scrollY) + 'px';
        menu.style.left = (rect.left + window.scrollX) + 'px';
        menu.classList.remove('hidden');
    }

    function ff2CloseFilterMenu() {
        var menu = document.getElementById('ff2-filter-menu');
        if (menu) {
            menu.classList.add('hidden');
        }
        currentFilterScope = null;
        currentFilterField = null;
    }

    function ff2ApplyFilter() {
        if (!currentFilterScope || !currentFilterField) return;

        var menu = document.getElementById('ff2-filter-menu');
        if (!menu) return;

        var checkboxes = menu.querySelectorAll('input[data-filter-value]');
        var selected = new Set();

        checkboxes.forEach(function(cb) {
            if (cb.checked) {
                selected.add(cb.dataset.filterValue);
            }
        });

        var filters = getFilters(currentFilterScope);

        // Если все выбраны — убираем фильтр
        var uniqueValues = ff2GetUniqueValues(currentFilterScope, currentFilterField);
        if (selected.size === uniqueValues.length || selected.size === 0) {
            delete filters[currentFilterField];
        } else {
            filters[currentFilterField] = selected;
        }

        ff2CloseFilterMenu();
        if (currentFilterScope === 'stock') {
            ff2RenderStockTable();
        } else {
            ff2RenderTable(currentFilterScope);
        }
    }

    // ========================================
    // ДЕЙСТВИЯ СО СТРОКАМИ
    // ========================================

    function ff2AddEmptyRow(scope) {
        var items = getItems(scope);
        var newItem = {
            id: generateId(),      // локальный ID для UI
            dbId: null,            // реальный ID из базы (null для новых строк)
            photo: null,
            name: '',
            ean: '',
            article: '',
            brand: '',
            supplier: '',
            country: '',
            color: '',
            size: '',
            volume_l: '',
            qty: '',
            distribution: null,
            kiz: false,
            notes: ''
        };
        items.push(newItem);
        ff2RenderTable(scope);
    }

    function ff2DeleteRow(scope, rowIndex) {
        var items = getItems(scope);
        var item = items[rowIndex];
        if (!item) return;

        // Освобождаем ObjectURL фото
        if (item.photo && item.photo.url && item.photo.url.startsWith('blob:')) {
            URL.revokeObjectURL(item.photo.url);
        }

        // Удаляем из selected
        var selected = getSelected(scope);
        selected.delete(item.id);

        items.splice(rowIndex, 1);
        ff2RenderTable(scope);
    }

    function ff2DeleteSelected(scope) {
        var items = getItems(scope);
        var selected = getSelected(scope);

        if (!selected.size) {
            console.log('ff2: нет выбранных строк для удаления');
            return;
        }

        // Освобождаем ObjectURL для удаляемых
        items.forEach(function(item) {
            if (selected.has(item.id) && item.photo && item.photo.url && item.photo.url.startsWith('blob:')) {
                URL.revokeObjectURL(item.photo.url);
            }
        });

        var newItems = items.filter(function(item) {
            return !selected.has(item.id);
        });

        setItems(scope, newItems);
        selected.clear();
        ff2RenderTable(scope);
    }

    function ff2ToggleSelectAll(scope, checked) {
        var filtered = ff2GetFilteredItems(scope);
        var selected = getSelected(scope);

        filtered.forEach(function(item) {
            if (checked) {
                selected.add(item.id);
            } else {
                selected.delete(item.id);
            }
        });

        ff2RenderTable(scope);
    }

    // ========================================
    // ИМПОРТ EXCEL WB
    // ========================================

    /**
     * Элементы модалки импорта (кэшируем при инициализации)
     */
    var ff2ImportElements = {
        fileInput: null,      // input[type=file] для WB
        fileInputOzon: null,  // input[type=file] для OZON
        overlay: null,
        title: null,          // заголовок модалки (для смены WB/OZON)
        total: null,
        previewCount: null,
        warnings: null,
        missing: null,
        duplicates: null,
        previewBody: null,
        applyBtn: null,
        clearCheckbox: null,
        errorDiv: null
    };

    /**
     * Инициализация элементов модалки импорта
     */
    function ff2InitImportElements() {
        ff2ImportElements.fileInput = document.getElementById('ff2-import-wb-file');
        ff2ImportElements.fileInputOzon = document.getElementById('ff2-import-ozon-file');
        ff2ImportElements.overlay = document.getElementById('ff2-import-overlay');
        ff2ImportElements.title = document.getElementById('ff2-import-title');
        ff2ImportElements.total = document.getElementById('ff2-import-total');
        ff2ImportElements.previewCount = document.getElementById('ff2-import-preview-count');
        ff2ImportElements.warnings = document.getElementById('ff2-import-warnings');
        ff2ImportElements.missing = document.getElementById('ff2-import-missing');
        ff2ImportElements.duplicates = document.getElementById('ff2-import-duplicates');
        ff2ImportElements.previewBody = document.getElementById('ff2-import-preview-body');
        ff2ImportElements.applyBtn = document.getElementById('ff2-import-apply');
        ff2ImportElements.clearCheckbox = document.getElementById('ff2-import-clear');
        ff2ImportElements.errorDiv = document.getElementById('ff2-import-error');

        console.log('[DEBUG] ff2InitImportElements:', {
            fileInput: !!ff2ImportElements.fileInput,
            fileInputOzon: !!ff2ImportElements.fileInputOzon,
            overlay: !!ff2ImportElements.overlay,
            overlayId: ff2ImportElements.overlay ? ff2ImportElements.overlay.id : 'NOT FOUND'
        });
    }

    /**
     * Сброс состояния импорта
     */
    function ff2ClearImportState() {
        // source НЕ сбрасываем — он устанавливается при клике на кнопку
        ff2ImportState.rows = [];
        ff2ImportState.previewRows = [];
        ff2ImportState.warnings = [];
        ff2ImportState.duplicates = [];
        ff2ImportState.missingColumns = [];
        ff2ImportState.totalRows = 0;
    }

    /**
     * Установка флага загрузки
     */
    function ff2SetImportLoading(loading) {
        ff2ImportState.loading = loading;
        if (ff2ImportElements.applyBtn) {
            ff2ImportElements.applyBtn.disabled = loading || !ff2ImportState.rows.length;
        }
    }

    /**
     * Клик по кнопке "Загрузить номенклатуру WB из Excel"
     * Открывает диалог выбора файла
     */
    function ff2TriggerImportFileSelect() {
        ff2ImportState.source = 'wb';
        if (!ff2ImportElements.fileInput) return;
        ff2ImportElements.fileInput.value = '';
        ff2ImportElements.fileInput.click();
    }

    /**
     * Клик по кнопке "Загрузить номенклатуру Ozon из Excel"
     * Открывает диалог выбора файла
     */
    function ff2TriggerImportFileSelectOzon() {
        ff2ImportState.source = 'ozon';
        if (!ff2ImportElements.fileInputOzon) return;
        ff2ImportElements.fileInputOzon.value = '';
        ff2ImportElements.fileInputOzon.click();
    }

    /**
     * Обработчик выбора файла (универсальный для WB и OZON)
     */
    function ff2HandleImportFileChange(event) {
        var input = event.target;
        var file = input.files && input.files[0] ? input.files[0] : null;
        input.value = '';
        if (!file) return;
        ff2RequestImportPreview(file);
    }

    /**
     * Запрос превью импорта на backend
     * Endpoint выбирается в зависимости от ff2ImportState.source:
     *   - 'wb':   POST /ff/briefs/import-wb-excel
     *   - 'ozon': POST /ff/briefs/import-ozon-excel
     */
    function ff2RequestImportPreview(file) {
        ff2SetImportLoading(true);
        ff2ClearImportState();

        if (ff2ImportElements.errorDiv) {
            ff2ImportElements.errorDiv.setAttribute('hidden', 'hidden');
        }

        var formData = new FormData();
        formData.append('file', file);
        // brief_id не передаём т.к. v2 — новая заявка без ID

        // Получаем CSRF токен из meta или cookie
        var csrfToken = ff2GetCsrfToken();

        // Выбираем endpoint в зависимости от источника
        var endpoint = ff2ImportState.source === 'ozon'
            ? '/ff/briefs/import-ozon-excel'
            : '/ff/briefs/import-wb-excel';

        /* FORENSIC: debug перед отправкой */
        console.log('UPLOAD_PRE_DEBUG', {
            endpoint: endpoint,
            source: ff2ImportState.source,
            fileName: file.name,
            fileSize: file.size,
            fileType: file.type,
            hasCsrf: !!csrfToken,
        });

        fetch(endpoint, {
            method: 'POST',
            headers: csrfToken ? { 'X-CSRF-Token': csrfToken } : {},
            body: formData
        })
        .then(function(response) {
            /* FORENSIC: debug ответа */
            var cloned = response.clone();
            cloned.text().then(function(bodyText) {
                if (!response.ok) {
                    console.log('UPLOAD_RESPONSE_DEBUG', {
                        endpoint: endpoint,
                        status: response.status,
                        statusText: response.statusText,
                        contentType: response.headers.get('content-type'),
                        bodyPreview: bodyText.slice(0, 500),
                        fileName: file.name,
                        fileSize: file.size,
                    });
                }
            }).catch(function() {});
            return response.json().then(function(data) {
                return { ok: response.ok, status: response.status, data: data };
            }).catch(function() {
                return { ok: false, status: response.status, data: null };
            });
        })
        .then(function(result) {
            if (!result.ok || !result.data) {
                /* FORENSIC: generic error скрывает конкретное сообщение сервера */
                console.log('UPLOAD_ERROR_DEBUG', {
                    ok: result.ok,
                    status: result.status,
                    hasData: !!result.data,
                    serverMessage: result.data && (result.data.message || result.data.error),
                    dataStatus: result.data && result.data.status,
                });
                throw new Error('Не удалось обработать файл (HTTP ' + result.status + ')');
            }
            if (result.data.status !== 'ok') {
                throw new Error(result.data.message || 'Не удалось обработать файл');
            }
            // Заполняем состояние
            ff2ImportState.rows = Array.isArray(result.data.rows) ? result.data.rows : [];
            ff2ImportState.previewRows = Array.isArray(result.data.preview_rows) ? result.data.preview_rows : [];
            ff2ImportState.warnings = Array.isArray(result.data.warnings) ? result.data.warnings : [];
            ff2ImportState.duplicates = Array.isArray(result.data.duplicates) ? result.data.duplicates : [];
            ff2ImportState.missingColumns = Array.isArray(result.data.missing_columns) ? result.data.missing_columns : [];
            ff2ImportState.distributionColumns = Array.isArray(result.data.distribution_columns) ? result.data.distribution_columns : [];
            ff2ImportState.totalRows = Number(result.data.total_rows) || ff2ImportState.rows.length;

            // Рендерим и открываем модалку
            console.log('[DEBUG] before ff2RenderImportModal, rows:', ff2ImportState.rows.length);
            ff2RenderImportModal();
            console.log('[DEBUG] after ff2RenderImportModal, calling ff2OpenImportModal');
            ff2OpenImportModal();
        })
        .catch(function(error) {
            alert(error && error.message ? error.message : 'Не удалось загрузить файл');
        })
        .finally(function() {
            ff2SetImportLoading(false);
        });
    }

    /**
     * Получить CSRF токен
     */
    function ff2GetCsrfToken() {
        // Пробуем из meta тега
        var meta = document.querySelector('meta[name="csrf-token"]');
        if (meta) return meta.getAttribute('content');
        // Пробуем из cookie
        var match = document.cookie.match(/csrf_token=([^;]+)/);
        return match ? match[1] : '';
    }

    /**
     * Рендер содержимого модалки импорта
     */
    function ff2RenderImportModal() {
        var isOzon = ff2ImportState.source === 'ozon';

        // Заголовок модалки
        if (ff2ImportElements.title) {
            ff2ImportElements.title.textContent = isOzon
                ? 'Импорт номенклатуры Ozon'
                : 'Импорт номенклатуры WB';
        }

        // Счётчики
        if (ff2ImportElements.total) {
            ff2ImportElements.total.textContent = ff2ImportState.totalRows;
        }
        if (ff2ImportElements.previewCount) {
            ff2ImportElements.previewCount.textContent = ff2ImportState.previewRows.length;
        }

        // Предупреждения
        ff2RenderImportList(ff2ImportElements.warnings, ff2ImportState.warnings, 'Нет предупреждений');

        // Пропущенные колонки
        ff2RenderImportList(ff2ImportElements.missing, ff2ImportState.missingColumns, 'Все обязательные колонки найдены');

        // Дубликаты
        if (ff2ImportElements.duplicates) {
            ff2ImportElements.duplicates.innerHTML = '';
            if (!ff2ImportState.duplicates.length) {
                ff2ImportElements.duplicates.innerHTML = '<li class="ff-muted">Дубликаты не найдены</li>';
            } else {
                ff2ImportState.duplicates.forEach(function(dup) {
                    // full_row означает полное совпадение всех полей
                    var li = document.createElement('li');
                    li.textContent = dup.value + ' (' + dup.count + '×)';
                    ff2ImportElements.duplicates.appendChild(li);
                });
            }
        }

        // Превью таблицы
        ff2RenderImportPreview();

        // Кнопка применения
        if (ff2ImportElements.applyBtn) {
            ff2ImportElements.applyBtn.disabled = ff2ImportState.loading || !ff2ImportState.rows.length;
        }

        // Ошибка если нет строк
        if (ff2ImportElements.errorDiv) {
            if (!ff2ImportState.rows.length) {
                ff2ImportElements.errorDiv.textContent = 'Не удалось распознать строки для импорта. Проверьте файл и заголовки.';
                ff2ImportElements.errorDiv.removeAttribute('hidden');
            } else {
                ff2ImportElements.errorDiv.setAttribute('hidden', 'hidden');
            }
        }
    }

    /**
     * Рендер списка (предупреждения, пропущенные колонки)
     */
    function ff2RenderImportList(container, items, emptyText) {
        if (!container) return;
        container.innerHTML = '';
        if (!items || !items.length) {
            container.innerHTML = '<li class="ff-muted">' + emptyText + '</li>';
            return;
        }
        items.forEach(function(item) {
            var li = document.createElement('li');
            li.textContent = String(item);
            container.appendChild(li);
        });
    }

    /**
     * Форматирование объёма для превью
     */
    function ff2FormatImportVolume(value) {
        if (typeof value !== 'number' || Number.isNaN(value)) {
            return '';
        }
        return value.toString().replace('.', ',');
    }

    /**
     * Форматирование распределения для превью импорта
     * @param {Object|null} distribution - { "Москва": 10, "Рязань": 5 }
     * @returns {string} HTML-строка
     */
    function ff2FormatDistributionPreview(distribution) {
        if (!distribution || typeof distribution !== 'object') {
            return '<span class="ff-muted">—</span>';
        }
        var entries = [];
        Object.keys(distribution).forEach(function(name) {
            var qty = Number(distribution[name]) || 0;
            if (qty > 0) {
                entries.push(escapeHtml(name) + ': ' + qty);
            }
        });
        if (!entries.length) {
            return '<span class="ff-muted">—</span>';
        }
        // Показываем все склады в компактном виде
        return '<span class="ff-distribution-preview">' + entries.join(', ') + '</span>';
    }

    /**
     * Рендер таблицы превью (WB или OZON)
     */
    function ff2RenderImportPreview() {
        if (!ff2ImportElements.previewBody) return;

        var rows = ff2ImportState.previewRows || [];
        var isOzon = ff2ImportState.source === 'ozon';

        // Обновляем заголовки таблицы
        var previewTable = ff2ImportElements.previewBody.closest('table');
        if (previewTable) {
            var thead = previewTable.querySelector('thead');
            if (thead) {
                if (isOzon) {
                    thead.innerHTML = '<tr>' +
                        '<th>Бренд</th>' +
                        '<th>Название</th>' +
                        '<th>Артикул</th>' +
                        '<th>SKU</th>' +
                        '<th>Баркод</th>' +
                        '<th>Категория</th>' +
                        '<th>Объём, л</th>' +
                        '<th>Проблемы</th>' +
                        '</tr>';
                } else {
                    // Порядок точно как в WB-выгрузке для копипаста
                    var hasDistribution = ff2ImportState.distributionColumns && ff2ImportState.distributionColumns.length > 0;
                    thead.innerHTML = '<tr>' +
                        '<th>Бренд</th>' +
                        '<th>Предмет</th>' +
                        '<th>Код размера</th>' +
                        '<th>Арт. продавца</th>' +
                        '<th>Арт. WB</th>' +
                        '<th>Цвет</th>' +
                        '<th>Размер</th>' +
                        '<th>Баркод</th>' +
                        '<th>Состав</th>' +
                        '<th>Объём, л</th>' +
                        '<th>Поставщик</th>' +
                        '<th>Страна</th>' +
                        '<th>Кол-во</th>' +
                        (hasDistribution ? '<th>Распределение</th>' : '') +
                        '<th>Проблемы</th>' +
                        '</tr>';
                }
            }
        }

        if (!rows.length) {
            var hasDistCols = !isOzon && ff2ImportState.distributionColumns && ff2ImportState.distributionColumns.length > 0;
            var colspan = isOzon ? '8' : (hasDistCols ? '15' : '14');
            ff2ImportElements.previewBody.innerHTML = '<tr><td colspan="' + colspan + '"><span class="ff-muted">Нет строк для отображения</span></td></tr>';
            return;
        }

        var html;
        if (isOzon) {
            // OZON колонки: brand, name, article, sku, barcode, category, volume_l, issues
            html = rows.map(function(row) {
                var issues = Array.isArray(row.issues) && row.issues.length
                    ? row.issues.join('; ')
                    : '—';
                return '<tr>' +
                    '<td>' + escapeHtml(row.brand || '') + '</td>' +
                    '<td>' + escapeHtml(row.name || '') + '</td>' +
                    '<td>' + escapeHtml(row.article || '') + '</td>' +
                    '<td>' + escapeHtml(row.sku || '') + '</td>' +
                    '<td>' + escapeHtml(row.barcode || '') + '</td>' +
                    '<td>' + escapeHtml(row.category || '') + '</td>' +
                    '<td>' + escapeHtml(ff2FormatImportVolume(row.volume_l)) + '</td>' +
                    '<td>' + escapeHtml(issues) + '</td>' +
                    '</tr>';
            }).join('');
        } else {
            // WB колонки (точный порядок WB-выгрузки для копипаста):
            // Бренд, Предмет, Код размера, Арт.продавца, Арт.WB, Цвет, Размер, Баркод, Состав, Объём | Поставщик, Страна, Кол-во, [Распределение], Проблемы
            var showDistribution = ff2ImportState.distributionColumns && ff2ImportState.distributionColumns.length > 0;
            html = rows.map(function(row) {
                var issues = Array.isArray(row.issues) && row.issues.length
                    ? row.issues.join('; ')
                    : '—';
                var distCell = '';
                if (showDistribution) {
                    distCell = '<td>' + ff2FormatDistributionPreview(row.distribution) + '</td>';
                }
                return '<tr>' +
                    '<td>' + escapeHtml(row.brand || '') + '</td>' +
                    '<td>' + escapeHtml(row.subject || row.name || '') + '</td>' +
                    '<td>' + escapeHtml(row.size_chrt_id || '') + '</td>' +
                    '<td>' + escapeHtml(row.seller_sku || '') + '</td>' +
                    '<td>' + escapeHtml(row.wb_sku || '') + '</td>' +
                    '<td>' + escapeHtml(row.color || '') + '</td>' +
                    '<td>' + escapeHtml(row.size || '') + '</td>' +
                    '<td>' + escapeHtml(row.ean || '') + '</td>' +
                    '<td>' + escapeHtml(row.composition || '') + '</td>' +
                    '<td>' + escapeHtml(ff2FormatImportVolume(row.volume_l)) + '</td>' +
                    '<td>' + escapeHtml(row.supplier || '') + '</td>' +
                    '<td>' + escapeHtml(row.country || '') + '</td>' +
                    '<td>' + escapeHtml(row.qty || '') + '</td>' +
                    distCell +
                    '<td>' + escapeHtml(issues) + '</td>' +
                    '</tr>';
            }).join('');
        }

        ff2ImportElements.previewBody.innerHTML = html;
    }

    /**
     * Открыть модалку импорта (фуллскрин)
     */
    function ff2OpenImportModal() {
        console.log('[DEBUG] ff2OpenImportModal called, overlay=', ff2ImportElements.overlay);
        if (!ff2ImportElements.overlay) {
            console.error('[DEBUG] ff2ImportElements.overlay is null!');
            return;
        }
        ff2ImportElements.overlay.classList.add('active');
        console.log('[DEBUG] overlay classList after add:', ff2ImportElements.overlay.classList.toString());
        document.body.classList.add('ff2-modal-open');
        document.addEventListener('keydown', ff2HandleImportEsc);
    }

    /**
     * Закрыть модалку импорта
     */
    function ff2CloseImportModal() {
        if (!ff2ImportElements.overlay) return;
        ff2ImportElements.overlay.classList.remove('active');
        document.body.classList.remove('ff2-modal-open');
        document.removeEventListener('keydown', ff2HandleImportEsc);
        // Сбрасываем чекбокс
        if (ff2ImportElements.clearCheckbox) {
            ff2ImportElements.clearCheckbox.checked = ff2ImportState.clearBeforeImport;
        }
    }

    /**
     * Обработчик Escape для закрытия модалки
     */
    function ff2HandleImportEsc(event) {
        if (event.key === 'Escape') {
            ff2CloseImportModal();
        }
    }

    /**
     * Преобразование строки из импорта в item для ff2State
     * Аналог populateItemFromImportRow из v1
     */
    function ff2PopulateItemFromImportRow(target, payload) {
        if (!target || !payload) return;

        // Наименование: subject или brand
        target.name = (payload.subject || payload.brand || '').trim();
        target.brand = (payload.brand || '').trim();
        // Артикул: seller_sku или wb_sku
        target.article = (payload.seller_sku || payload.wb_sku || '').trim();
        target.ean = (payload.ean || '').trim();
        target.size = (payload.size || '').trim();
        // Канонические поля: color, supplier, country
        target.color = (payload.color || '').trim();
        target.supplier = (payload.supplier || '').trim();
        target.country = (payload.country || '').trim();
        // Количество (опционально из Excel)
        target.qty = (payload.qty || '').trim();

        // Объём
        if (typeof payload.volume_l !== 'undefined' && payload.volume_l !== null) {
            var vol = payload.volume_l;
            if (typeof vol === 'number') {
                target.volume_l = vol.toString().replace('.', ',');
            } else {
                target.volume_l = String(vol).replace('.', ',');
            }
        }

        // Распределение по складам (из Excel)
        if (payload.distribution && typeof payload.distribution === 'object') {
            target.distribution = payload.distribution;
            // Добавляем найденные склады в глобальный каталог
            Object.keys(payload.distribution).forEach(function(warehouseName) {
                if (ff2State.warehouses.indexOf(warehouseName) === -1) {
                    ff2State.warehouses.push(warehouseName);
                }
            });
        }

        // Состав НЕ записываем в примечания (остаётся во внутренних данных payload)
    }

    /**
     * Преобразование строки из OZON импорта в item для ff2State
     * Канонические поля: name, barcode, article, brand, supplier, country, color, size, volume_l
     */
    function ff2PopulateItemFromOzonImportRow(target, payload) {
        if (!target || !payload) return;

        // Наименование: subject (=name) или brand
        target.name = (payload.subject || payload.name || payload.brand || '').trim();
        target.brand = (payload.brand || '').trim();
        // Артикул: seller_sku или article или sku
        target.article = (payload.seller_sku || payload.article || payload.sku || '').trim();
        // Баркод
        target.ean = (payload.ean || payload.barcode || '').trim();
        // Канонические поля: size, color, supplier, country
        target.size = (payload.size || '').trim();
        target.color = (payload.color || '').trim();
        target.supplier = (payload.supplier || '').trim();
        target.country = (payload.country || '').trim();
        // Количество (опционально из Excel)
        target.qty = (payload.qty || '').trim();

        // Объём
        if (typeof payload.volume_l !== 'undefined' && payload.volume_l !== null) {
            var vol = payload.volume_l;
            if (typeof vol === 'number') {
                target.volume_l = vol.toString().replace('.', ',');
            } else {
                target.volume_l = String(vol).replace('.', ',');
            }
        }

        // Примечания НЕ заполняем (ozon_product_id, sku, category, type, status остаются во внутренних данных)
    }

    /**
     * Применить импортированные строки к ff2State.wbItems или ff2State.ozonItems
     * Кнопка "Импортировать в форму"
     */
    function ff2ApplyImportRows() {
        if (!ff2ImportState.rows.length) {
            alert('Нет строк для импорта — загрузите файл ещё раз.');
            return;
        }

        var isOzon = ff2ImportState.source === 'ozon';
        var targetItems = isOzon ? ff2State.ozonItems : ff2State.wbItems;
        var targetSelected = isOzon ? ff2State.ozonSelected : ff2State.wbSelected;
        var scope = isOzon ? 'ozon' : 'wb';
        var populateFn = isOzon ? ff2PopulateItemFromOzonImportRow : ff2PopulateItemFromImportRow;

        // Очистка перед импортом если выбрано
        if (ff2ImportState.clearBeforeImport) {
            // Освобождаем ObjectURL фото
            targetItems.forEach(function(item) {
                if (item.photo && item.photo.url && item.photo.url.startsWith('blob:')) {
                    URL.revokeObjectURL(item.photo.url);
                }
            });
            if (isOzon) {
                ff2State.ozonItems = [];
                ff2State.ozonSelected.clear();
                targetItems = ff2State.ozonItems;
            } else {
                ff2State.wbItems = [];
                ff2State.wbSelected.clear();
                targetItems = ff2State.wbItems;
            }
        }

        // Добавляем строки
        ff2ImportState.rows.forEach(function(row) {
            var newItem = {
                id: generateId(),
                photo: null,
                name: '',
                ean: '',
                article: '',
                brand: '',
                supplier: '',
                country: '',
                color: '',
                size: '',
                volume_l: '',
                qty: '',  // Пустое — пользователь заполнит вручную
                distribution: null,
                kiz: false,
                notes: ''
            };
            populateFn(newItem, row);
            targetItems.push(newItem);
        });

        // Сбрасываем флаг
        ff2ImportState.clearBeforeImport = false;
        if (ff2ImportElements.clearCheckbox) {
            ff2ImportElements.clearCheckbox.checked = false;
        }

        // Рендерим таблицу и закрываем модалку
        ff2RenderTable(scope);
        ff2CloseImportModal();

        // Переключаемся на нужный таб
        ff2SwitchTab(scope, true);

        console.log('ff2: импортировано ' + ff2ImportState.rows.length + ' строк в ' + scope.toUpperCase() + '-таблицу');
    }

    /**
     * Инициализация обработчиков импорта
     */
    function ff2InitImportHandlers() {
        ff2InitImportElements();

        // Обработчик выбора файла WB
        if (ff2ImportElements.fileInput) {
            ff2ImportElements.fileInput.addEventListener('change', ff2HandleImportFileChange);
        }

        // Обработчик выбора файла OZON
        if (ff2ImportElements.fileInputOzon) {
            ff2ImportElements.fileInputOzon.addEventListener('change', ff2HandleImportFileChange);
        }

        // Кнопка "Загрузить номенклатуру WB из Excel"
        var importExcelBtn = document.getElementById('ff2-btn-import-excel');
        if (importExcelBtn) {
            importExcelBtn.addEventListener('click', ff2TriggerImportFileSelect);
        }

        // Кнопка "Загрузить номенклатуру Ozon из Excel"
        var importOzonBtn = document.getElementById('ff2-btn-import-ozon-excel');
        if (importOzonBtn) {
            importOzonBtn.addEventListener('click', ff2TriggerImportFileSelectOzon);
        }

        // Кнопка "?" — помощь по загрузке Excel
        var helpExcelBtn = document.getElementById('ff2-btn-help-excel');
        var helpExcelOverlay = document.getElementById('ff2-help-excel-overlay');
        if (helpExcelBtn && helpExcelOverlay) {
            helpExcelBtn.addEventListener('click', function() {
                helpExcelOverlay.classList.add('active');
                document.body.classList.add('ff2-modal-open');
            });
            // Закрытие по кнопкам с data-ff2-help-close
            helpExcelOverlay.querySelectorAll('[data-ff2-help-close]').forEach(function(btn) {
                btn.addEventListener('click', function() {
                    helpExcelOverlay.classList.remove('active');
                    document.body.classList.remove('ff2-modal-open');
                });
            });
            // Закрытие по клику на оверлей
            helpExcelOverlay.addEventListener('click', function(e) {
                if (e.target === helpExcelOverlay) {
                    helpExcelOverlay.classList.remove('active');
                    document.body.classList.remove('ff2-modal-open');
                }
            });
        }

        // Кнопка "Импортировать в форму"
        if (ff2ImportElements.applyBtn) {
            ff2ImportElements.applyBtn.addEventListener('click', ff2ApplyImportRows);
        }

        // Чекбокс "Очистить перед импортом"
        if (ff2ImportElements.clearCheckbox) {
            ff2ImportElements.clearCheckbox.addEventListener('change', function(event) {
                ff2ImportState.clearBeforeImport = Boolean(event.target.checked);
            });
        }

        // Кнопки закрытия модалки
        var overlay = ff2ImportElements.overlay;
        if (overlay) {
            overlay.addEventListener('click', function(event) {
                // Закрытие по клику на кнопку закрытия или фон
                if (event.target.matches('[data-ff2-import-close]')) {
                    ff2CloseImportModal();
                }
                // Закрытие по клику на backdrop (сам overlay)
                if (event.target === overlay) {
                    ff2CloseImportModal();
                }
            });
        }
    }

    // ========================================
    // ДЕМО-ДАННЫЕ (для отладки)
    // ========================================

    /**
     * Заполнить демо-данными для тестирования.
     * Вызывать вручную из консоли: ff2FillDemoItems('wb')
     */
    window.ff2FillDemoItems = function(scope) {
        scope = scope || 'wb';
        var demoItems = [
            {
                id: generateId(),
                photo: null,
                name: 'Футболка мужская базовая',
                ean: '4607123456789',
                article: 'ART-001-BLK',
                brand: 'BrandX',
                supplier: 'ИП Иванов',
                country: 'Китай',
                color: 'Черный',
                size: 'XL',
                volume_l: '0.5',
                qty: '100',
                distribution: null,
                kiz: false,
                notes: 'Проверено'
            },
            {
                id: generateId(),
                photo: null,
                name: 'Джинсы женские slim',
                ean: '4607987654321',
                article: 'JNS-002-BLU',
                brand: 'DenimCo',
                supplier: '',
                country: 'Турция',
                color: 'Синий',
                size: 'M',
                volume_l: '0.8',
                qty: '50',
                distribution: null,
                kiz: false,
                notes: ''
            },
            {
                id: generateId(),
                photo: null,
                name: 'Куртка зимняя',
                ean: '4607111222333',
                article: 'JKT-003-GRN',
                brand: 'WinterWear',
                supplier: 'ООО Зима',
                country: 'Россия',
                color: 'Зеленый',
                size: 'L',
                volume_l: '2.5',
                qty: '0',
                distribution: null,
                kiz: true,
                notes: 'Уточнить кол-во'
            }
        ];

        setItems(scope, demoItems);
        ff2RenderTable(scope);
        console.log('ff2: демо-данные загружены для ' + scope);
    };

    // ========================================
    // ИНИЦИАЛИЗАЦИЯ ОБРАБОТЧИКОВ
    // ========================================

    function ff2InitTableInteractions() {
        // Делегирование событий для таблиц WB и Ozon
        ['wb', 'ozon'].forEach(function(scope) {
            var tbodyId = scope === 'ozon' ? 'ff2-items-body-ozon' : 'ff2-items-body-wb';
            var tbody = document.getElementById(tbodyId);

            if (tbody) {
                tbody.addEventListener('click', function(e) {
                    var target = e.target;

                    // Клик по кнопке загрузки фото
                    var photoUploadBtn = target.closest('[data-action="photo-upload"]');
                    if (photoUploadBtn) {
                        var rowIndex = parseInt(photoUploadBtn.dataset.rowIndex, 10);
                        ff2RequestPhotoUpload(scope, rowIndex);
                        return;
                    }

                    // Клик по миниатюре фото (увеличение)
                    var photoZoom = target.closest('[data-action="photo-zoom"]');
                    if (photoZoom) {
                        var rowIndex = parseInt(photoZoom.dataset.rowIndex, 10);
                        var items = getItems(scope);
                        var item = items[rowIndex];
                        if (item && item.photo && item.photo.url) {
                            ff2ShowPhotoZoom(item.photo.url);
                        }
                        return;
                    }

                    // Кнопка распределения
                    var distBtn = target.closest('[data-action="distribution"]');
                    if (distBtn) {
                        var rowIndex = parseInt(distBtn.dataset.rowIndex, 10);
                        ff2OpenDistributionModal(scope, rowIndex);
                        return;
                    }

                    // Кнопка КИЗ
                    var kizBtn = target.closest('[data-action="kiz"]');
                    if (kizBtn) {
                        var rowIndex = parseInt(kizBtn.dataset.rowIndex, 10);
                        console.log('ff2 action: kiz-row ' + rowIndex + ' (' + scope + ')');
                        // TODO: модалка КИЗ
                        return;
                    }

                    // Кнопка удаления
                    var deleteBtn = target.closest('[data-action="delete"]');
                    if (deleteBtn) {
                        var rowIndex = parseInt(deleteBtn.dataset.rowIndex, 10);
                        ff2DeleteRow(scope, rowIndex);
                        return;
                    }

                    // Клик по редактируемой ячейке
                    var editableCell = target.closest('.ff2-editable');
                    if (editableCell && !target.closest('.ff2-cell-editor')) {
                        ff2ActivateEdit(editableCell, scope);
                        return;
                    }
                });
            }
        });

        // Обработчик выбора файла фото
        var photoInput = document.getElementById('ff2-photo-input');
        if (photoInput) {
            photoInput.addEventListener('change', function(e) {
                var file = e.target.files && e.target.files[0];
                if (file) {
                    ff2HandlePhotoSelected(file);
                }
            });
        }

        // Photo overlay: закрытие
        var photoOverlay = document.getElementById('ff2-photo-overlay');
        if (photoOverlay) {
            photoOverlay.addEventListener('click', function(e) {
                if (e.target.closest('.ff2-photo-overlay__close') || e.target.closest('.ff2-photo-overlay__backdrop')) {
                    ff2HidePhotoZoom();
                }
            });
        }

        // Фильтры: открытие меню
        document.addEventListener('click', function(e) {
            var filterBtn = e.target.closest('.filter-toggle');
            if (filterBtn) {
                var scope = filterBtn.dataset.scope || ff2State.activeTab;
                var column = filterBtn.dataset.column;
                if (column) {
                    ff2OpenFilterMenu(scope, column, filterBtn);
                }
                return;
            }

            // Фильтры: действия в меню
            var filterMenu = document.getElementById('ff2-filter-menu');
            if (filterMenu && !filterMenu.classList.contains('hidden')) {
                if (e.target.matches('[data-filter-select="all"]')) {
                    filterMenu.querySelectorAll('input[data-filter-value]').forEach(function(cb) {
                        cb.checked = true;
                    });
                    return;
                }
                if (e.target.matches('[data-filter-select="none"]')) {
                    filterMenu.querySelectorAll('input[data-filter-value]').forEach(function(cb) {
                        cb.checked = false;
                    });
                    return;
                }
                if (e.target.matches('[data-filter-apply]')) {
                    ff2ApplyFilter();
                    return;
                }
            }

            // Закрытие меню фильтра при клике вне
            if (filterMenu && !filterMenu.classList.contains('hidden') && !filterMenu.contains(e.target) && !e.target.closest('.filter-toggle')) {
                ff2CloseFilterMenu();
            }
        });

        // Чекбоксы выбора строк (делегирование на document для обоих табов)
        document.addEventListener('change', function(e) {
            var checkbox = e.target;
            if (checkbox.matches('[data-row-select]')) {
                var scope = checkbox.dataset.scope;
                var id = parseInt(checkbox.dataset.id, 10);
                var selected = getSelected(scope);

                if (checkbox.checked) {
                    selected.add(id);
                } else {
                    selected.delete(id);
                }
                ff2UpdateMasterCheckbox(scope);
            }
        });

        // Master checkboxes
        var wbSelectAll = document.getElementById('ff2-select-all-wb');
        var ozonSelectAll = document.getElementById('ff2-select-all-ozon');

        if (wbSelectAll) {
            wbSelectAll.addEventListener('change', function() {
                ff2ToggleSelectAll('wb', wbSelectAll.checked);
            });
        }
        if (ozonSelectAll) {
            ozonSelectAll.addEventListener('change', function() {
                ff2ToggleSelectAll('ozon', ozonSelectAll.checked);
            });
        }

        // Кнопки "+ Строка"
        var addRowWb = document.getElementById('ff2-add-row');
        var addRowOzon = document.getElementById('ff2-add-row-ozon');

        if (addRowWb) {
            addRowWb.addEventListener('click', function() {
                ff2AddEmptyRow('wb');
            });
        }
        if (addRowOzon) {
            addRowOzon.addEventListener('click', function() {
                ff2AddEmptyRow('ozon');
            });
        }

        // Массовые действия
        var bulkApplyWb = document.getElementById('ff2-bulk-apply');
        var bulkApplyOzon = document.getElementById('ff2-bulk-apply-ozon');
        var bulkActionWb = document.getElementById('ff2-bulk-action');
        var bulkActionOzon = document.getElementById('ff2-bulk-action-ozon');

        if (bulkApplyWb) {
            bulkApplyWb.addEventListener('click', function() {
                var action = bulkActionWb ? bulkActionWb.value : '';
                if (action === 'delete') {
                    ff2DeleteSelected('wb');
                } else {
                    console.log('ff2 bulk action: ' + action + ' (wb)');
                }
            });
        }
        if (bulkApplyOzon) {
            bulkApplyOzon.addEventListener('click', function() {
                var action = bulkActionOzon ? bulkActionOzon.value : '';
                if (action === 'delete') {
                    ff2DeleteSelected('ozon');
                } else {
                    console.log('ff2 bulk action: ' + action + ' (ozon)');
                }
            });
        }

        // Переключение табов (WB / Ozon) — единая функция
        ff2InitTabSwitching();

        // Сворачивание/разворачивание блоков — общая функция
        ff2InitCollapsibleBlocks();

        // Кнопки "Заполнить столбец" (filldown)
        var fillDownWb = document.getElementById('ff2-fill-down');
        var fillDownOzon = document.getElementById('ff2-fill-down-ozon');

        if (fillDownWb) {
            fillDownWb.addEventListener('click', function() {
                // Если активная ячейка из WB — используем её, иначе пытаемся использовать любую
                if (ff2State.lastFocusedCell && ff2State.lastFocusedCell.scope === 'wb') {
                    ff2FillColumnFromFocusedCell();
                } else if (ff2State.lastFocusedCell) {
                    // Если активная ячейка из другого таба, всё равно пробуем
                    ff2FillColumnFromFocusedCell();
                } else {
                    alert('Выберите ячейку, из которой заполнять столбец');
                }
            });
        }
        if (fillDownOzon) {
            fillDownOzon.addEventListener('click', function() {
                if (ff2State.lastFocusedCell && ff2State.lastFocusedCell.scope === 'ozon') {
                    ff2FillColumnFromFocusedCell();
                } else if (ff2State.lastFocusedCell) {
                    ff2FillColumnFromFocusedCell();
                } else {
                    alert('Выберите ячейку, из которой заполнять столбец');
                }
            });
        }

        // Кнопки таблицы, для которых пока достаточно логов (заглушки)
        // ВАЖНО: ff2-btn-import-excel и ff2-btn-import-ozon-excel убраны —
        //        обрабатываются в ff2InitImportHandlers()
        // ВАЖНО: кнопки номенклатуры, предыдущих заявок и остатков убраны —
        //        обрабатываются в своих ff2Init*Handlers()
        var actionButtons = [
            { id: 'ff2-btn-wb-supplies-open', action: 'wb-supplies-open' },
            { id: 'ff2-btn-load-wb-supply', action: 'load-wb-supply' }
            // Кнопки сохранения/отправки/AI-проверки имеют свои полноценные обработчики в ff2InitFormButtons()
        ];

        actionButtons.forEach(function(cfg) {
            var btn = document.getElementById(cfg.id);
            if (btn) {
                btn.addEventListener('click', function() {
                    console.log('ff2 action: ' + cfg.action);
                    // TODO: реализовать в следующих итерациях
                });
            }
        });

        // ========================================
        // Обработчики полей шапки заявки
        // ========================================
        ff2InitHeaderFields();
    }

    // ========================================
    // СВОРАЧИВАНИЕ БЛОКОВ
    // ========================================

    /**
     * Инициализация сворачиваемых блоков
     */
    function ff2InitCollapsibleBlocks() {
        // Шапка заявки
        var briefHeader = document.getElementById('ff2-brief-header');
        var briefHeaderToggle = document.getElementById('ff2-brief-header-toggle');

        if (briefHeader && briefHeaderToggle) {
            briefHeaderToggle.addEventListener('click', function() {
                var isCollapsed = briefHeader.classList.toggle('collapsed');
                briefHeaderToggle.innerHTML = isCollapsed ? 'Развернуть &#9660;' : 'Свернуть &#9650;';
            });
        }
    }

    function ff2AttachCommonActions(scope) {
        if (!ff2ActionsContainer) {
            ff2ActionsContainer = document.getElementById('ff2-common-actions');
        }
        if (!ff2ActionsContainer) return;
        var targetId = scope === 'ozon' ? 'ff2-actions-ozon' : 'ff2-actions-wb';
        var targetGroup = document.getElementById(targetId);
        if (targetGroup && ff2ActionsContainer.parentElement !== targetGroup) {
            targetGroup.appendChild(ff2ActionsContainer);
        }
    }

    function ff2RenderScopeBadge() {
        var indicator = document.getElementById('ff2-scope-indicator');
        if (!indicator) return;
        var scope = ff2GetActiveScope();
        var scopeLabel = scope === 'ozon' ? 'Ozon' : 'Wildberries';
        var briefId = ff2GetBriefIdForScope(scope);
        var suffix = briefId ? ' · Черновик #' + briefId : '';
        indicator.textContent = 'Заявка: ' + scopeLabel + suffix;
    }

    // ========================================
    // ПЕРЕКЛЮЧЕНИЕ ТАБОВ И СИНХРОНИЗАЦИЯ С МАРКЕТПЛЕЙСОМ
    // ========================================

    /**
     * Единая функция переключения таба
     * @param {string} scope - 'wb' или 'ozon'
     * @param {boolean} updateSelect - нужно ли обновить select маркетплейса (default: true)
     */
    function ff2SwitchTab(scope, updateSelect) {
        if (typeof updateSelect === 'undefined') updateSelect = true;
        var previousScope = ff2GetActiveScope();
        ff2CaptureHeaderInputs(previousScope);

        var tabButtons = document.querySelectorAll('.tabs .tab-btn[data-tab-target]');
        var tabPanels = document.querySelectorAll('.tab-panel.ff2-tab-content');
        var marketplace = document.getElementById('ff2-marketplace');

        // Определяем targetId по scope
        var targetId = scope === 'ozon' ? 'ff2-tab-ozon' : 'ff2-tab-wb';

        // Обновляем state
        ff2State.activeTab = scope;

        // Убираем active со всех табов и панелей
        tabButtons.forEach(function(b) { b.classList.remove('active'); });
        tabPanels.forEach(function(p) { p.classList.remove('active'); });

        // Активируем нужный таб
        var activeBtn = document.querySelector('.tabs .tab-btn[data-tab-target="' + targetId + '"]');
        if (activeBtn) {
            activeBtn.classList.add('active');
        }

        // Активируем нужную панель
        var targetPanel = document.getElementById(targetId);
        if (targetPanel) {
            targetPanel.classList.add('active');
        }

        // Перемещаем общий блок кнопок в активную панель
        ff2AttachCommonActions(scope);

        // Синхронизируем select маркетплейса (если нужно)
        if (updateSelect && marketplace) {
            var targetState = ff2GetHeaderState(scope);
            var selectValue = targetState.marketplace || (scope === 'ozon' ? 'OZON' : 'WB');
            marketplace.value = selectValue;
            targetState.marketplace = selectValue;
        }

        // Обновляем поля шапки под выбранный таб
        ff2RenderHeaderState(scope);
        ff2RenderScopeBadge();

        console.log('ff2: switched to tab', scope);
    }

    /**
     * Инициализация переключения табов и связи с select маркетплейса
     */
    function ff2InitTabSwitching() {
        var tabButtons = document.querySelectorAll('.tabs .tab-btn[data-tab-target]');
        var marketplace = document.getElementById('ff2-marketplace');

        // Обработчик кликов по табам
        tabButtons.forEach(function(btn) {
            btn.addEventListener('click', function() {
                var targetId = btn.dataset.tabTarget;
                var scope = targetId === 'ff2-tab-ozon' ? 'ozon' : 'wb';
                ff2SwitchTab(scope, true); // переключить таб и обновить select
            });
        });

        // Обработчик смены маркетплейса в select
        if (marketplace) {
            ff2HeaderElements.marketplace = marketplace;
            // Устанавливаем значение select из активного таба
            var initialState = ff2GetHeaderState(ff2GetActiveScope());
            marketplace.value = initialState.marketplace || marketplace.value;
            marketplace.addEventListener('change', function() {
                var value = marketplace.value;
                var scopeState = ff2GetHeaderState(ff2GetActiveScope());
                scopeState.marketplace = value;

                // Синхронизируем таб с маркетплейсом
                if (value === 'OZON') {
                    ff2SwitchTab('ozon', false); // не обновлять select обратно
                } else if (value === 'WB') {
                    ff2SwitchTab('wb', false);
                }
                // Для OTHER не переключаем таб

                console.log('ff2 header: marketplace =', value);
            });
        }

        // Синхронизируем таб с исходным маркетплейсом при загрузке
        if (ff2GetHeaderState(ff2GetActiveScope()).marketplace === 'OZON') {
            ff2SwitchTab('ozon', false);
        } else {
            ff2SwitchTab('wb', false);
        }
        ff2RenderScopeBadge();
    }

    /**
     * Инициализация полей шапки заявки
     * Синхронизирует значения DOM-полей с ff2HeaderStateByTab
     * (Маркетплейс обрабатывается в ff2InitTabSwitching)
     */
    function ff2InitHeaderFields() {
        if (!ff2HeaderElements.marketplace) {
            ff2HeaderElements.marketplace = document.getElementById('ff2-marketplace');
        }
        ff2HeaderElements.sellerAccount = document.getElementById('ff2-seller-account');
        ff2HeaderElements.supplyNumber = document.getElementById('ff2-supply-number');
        ff2HeaderElements.shipDate = document.getElementById('ff2-ship-date');
        ff2HeaderElements.comment = document.getElementById('ff2-comment');

        if (ff2HeaderElements.sellerAccount) {
            ff2HeaderElements.sellerAccount.addEventListener('change', function() {
                var scope = ff2GetActiveScope();
                ff2GetHeaderState(scope).sellerAccount = ff2HeaderElements.sellerAccount.value;
                console.log('ff2 header: sellerAccount =', ff2GetHeaderState(scope).sellerAccount);
            });
        }

        if (ff2HeaderElements.supplyNumber) {
            ff2HeaderElements.supplyNumber.addEventListener('input', function() {
                var scope = ff2GetActiveScope();
                ff2GetHeaderState(scope).supplyNumber = ff2HeaderElements.supplyNumber.value;
            });
            ff2HeaderElements.supplyNumber.addEventListener('change', function() {
                var scope = ff2GetActiveScope();
                console.log('ff2 header: supplyNumber =', ff2GetHeaderState(scope).supplyNumber);
            });
        }

        if (ff2HeaderElements.shipDate) {
            ff2HeaderElements.shipDate.addEventListener('change', function() {
                var scope = ff2GetActiveScope();
                ff2GetHeaderState(scope).shipDate = ff2HeaderElements.shipDate.value;
                console.log('ff2 header: shipDate =', ff2GetHeaderState(scope).shipDate);
            });
        }

        if (ff2HeaderElements.comment) {
            ff2HeaderElements.comment.addEventListener('input', function() {
                var scope = ff2GetActiveScope();
                ff2GetHeaderState(scope).comment = ff2HeaderElements.comment.value;
            });
            ff2HeaderElements.comment.addEventListener('change', function() {
                var scope = ff2GetActiveScope();
                console.log('ff2 header: comment =', ff2GetHeaderState(scope).comment);
            });
        }

        // Отрисовываем поля шапки под активный таб
        ff2RenderHeaderState(ff2GetActiveScope());

        // Навешиваем очистку inline-ошибок при вводе
        ff2BindValidationListeners();
    }

    // ========================================
    // INLINE-ВАЛИДАЦИЯ ОБЯЗАТЕЛЬНЫХ ПОЛЕЙ
    // ========================================

    /**
     * Снять ошибку с поля при вводе
     */
    function ff2ClearFieldError(inputEl, errorElId) {
        var handler = function() {
            inputEl.classList.remove('is-invalid');
            var errEl = document.getElementById(errorElId);
            if (errEl) { errEl.textContent = ''; errEl.hidden = true; }
        };
        inputEl.addEventListener('input', handler);
        inputEl.addEventListener('change', handler);
    }

    /**
     * Навесить очистку ошибок на поля (вызывается один раз после ff2InitHeaderFields)
     */
    var ff2ValidationListenersBound = false;
    function ff2BindValidationListeners() {
        if (ff2ValidationListenersBound) return;
        ff2ValidationListenersBound = true;
        if (ff2HeaderElements.supplyNumber) {
            ff2ClearFieldError(ff2HeaderElements.supplyNumber, 'ff2-supply-number-error');
        }
        if (ff2HeaderElements.shipDate) {
            ff2ClearFieldError(ff2HeaderElements.shipDate, 'ff2-ship-date-error');
        }
    }

    /**
     * Показать inline-ошибку на поле
     */
    function ff2SetFieldError(inputEl, errorElId, message) {
        inputEl.classList.add('is-invalid');
        var errEl = document.getElementById(errorElId);
        if (errEl) { errEl.textContent = message; errEl.hidden = false; }
    }

    /**
     * Валидация обязательных полей шапки. Возвращает true если всё ок.
     * @param {Object} opts — { requireTitle, requireShipDate }
     */
    function ff2ValidateHeaderFields(opts) {
        var valid = true;
        var firstInvalid = null;

        // Номер поставки
        if (opts.requireTitle && ff2HeaderElements.supplyNumber) {
            var title = (ff2HeaderElements.supplyNumber.value || '').trim();
            if (!title) {
                ff2SetFieldError(ff2HeaderElements.supplyNumber, 'ff2-supply-number-error', 'Укажите номер поставки');
                if (!firstInvalid) firstInvalid = ff2HeaderElements.supplyNumber;
                valid = false;
            }
        }

        // Дата отгрузки
        if (opts.requireShipDate && ff2HeaderElements.shipDate) {
            var shipDate = ff2HeaderElements.shipDate.value || '';
            if (!shipDate) {
                ff2SetFieldError(ff2HeaderElements.shipDate, 'ff2-ship-date-error', 'Укажите дату отгрузки');
                if (!firstInvalid) firstInvalid = ff2HeaderElements.shipDate;
                valid = false;
            }
        }

        // Фокус + скролл к первому невалидному полю
        if (firstInvalid) {
            firstInvalid.focus();
            firstInvalid.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }

        return valid;
    }

    // ========================================
    // СОХРАНЕНИЕ ЧЕРНОВИКА И ОТПРАВКА ЗАЯВКИ
    // ========================================

    /**
     * Сериализация items для отправки на backend
     * Формат совместим с v1 (serializeItems)
     */
    function ff2SerializeItems(scope) {
        var targetScope = scope || ff2GetActiveScope();
        var items = getItems(targetScope);
        var result = [];
        items.forEach(function(item) {
            result.push(ff2SerializeOneItem(item, targetScope));
        });
        return result;
    }

    /**
     * Сериализация одного item в формат backend
     */
    function ff2SerializeOneItem(item, source) {
        var distribution = ff2SanitizeDistribution(item.distribution);
        var distributionTotal = 0;
        Object.keys(distribution).forEach(function(key) {
            distributionTotal += distribution[key];
        });

        // Передаём в бекенд только реальные DB id (dbId); локальные id идут в temp_id.
        var persistedId = (item && item.dbId != null) ? Number(item.dbId) : null;
        if (!Number.isFinite(persistedId)) {
            persistedId = null;
        }

        return {
            id: persistedId,
            temp_id: item.tempId || item.id || null, // сохраняем локальный идентификатор для сопоставления на клиенте
            name: item.name || '',
            ean: item.ean || '',
            seller_sku: item.article || '',
            article: item.article || '',
            color: item.color || '',
            size: item.size || '',
            qty: item.qty || '',
            volume_l: item.volume_l || '',
            work_notes: item.notes || '',  // v2 notes -> v1 work_notes
            no_photo: item.no_photo || false,
            brand: item.brand || '',
            supplier: item.supplier || '',
            country: item.country || '',
            services: {},  // v2 пока не поддерживает
            kiz_required: item.kiz || false,  // v2 kiz -> v1 kiz_required
            custom_fields: {},  // v2 пока не поддерживает
            services_list: [],  // v2 пока не поддерживает
            distribution: distribution,
            distribution_total: distributionTotal,
            external_photo_url: item.external_photo_url || null,
            source: source,  // wb или ozon — для отладки
            photo_file: item.photoFile || null,
            source_photo_item_id: item.source_photo_item_id || null  // ID оригинального item для копирования фото
        };
    }

    /**
     * Очистка распределения — только положительные числа
     */
    function ff2SanitizeDistribution(distribution) {
        var result = {};
        if (!distribution || typeof distribution !== 'object') return result;

        Object.keys(distribution).forEach(function(name) {
            var warehouse = (name || '').toString().trim();
            if (!warehouse) return;
            var value = Number(distribution[name]);
            if (!isFinite(value) || value <= 0) return;
            result[warehouse] = Math.floor(value);
        });

        return result;
    }

    function ff2ApplyServerItemsForScope(serverItems, scope, sentItemsMeta) {
        var targetScope = scope || ff2GetActiveScope();
        var targetItems = [];
        var meta = Array.isArray(sentItemsMeta) ? sentItemsMeta : [];
        var itemsArray = Array.isArray(serverItems) ? serverItems : [];

        itemsArray.forEach(function(item, idx) {
            var scopeFromMeta = (meta[idx] && meta[idx].source) || targetScope;
            var metaEntry = meta[idx] || {};
            var pendingFile = metaEntry.photo_file || null;
            var newItem = {
                id: generateId(),          // локальный ID для UI
                dbId: item.id || null,     // реальный ID из базы
                photo: null,
                name: item.name || '',
                ean: item.ean || '',
                article: item.article || item.seller_sku || '',
                brand: item.brand || '',
                supplier: item.supplier || '',
                country: item.country || '',
                color: item.color || '',
                size: item.size || '',
                volume_l: (item.volume_l !== undefined && item.volume_l !== null && item.volume_l !== '') ? String(item.volume_l) : '',
                qty: (item.qty !== undefined && item.qty !== null) ? String(item.qty) : '',
                distribution: item.distribution || null,
                kiz: Boolean(item.kiz_required),
                notes: item.work_notes || item.notes || '',
                no_photo: Boolean(item.no_photo),
                photoFile: null,
                photo_path: item.photo_path || null,
                external_photo_url: item.external_photo_url || null
            };

            if (newItem.distribution && Object.keys(newItem.distribution).length === 0) {
                newItem.distribution = null;
            }
            if (item.photo_path) {
                newItem.photo = { url: '/ff/items/' + item.id + '/photo', isExternal: true };
            } else if (item.external_photo_url) {
                newItem.photo = { url: item.external_photo_url, isExternal: true };
            } else if (pendingFile) {
                newItem.photoFile = pendingFile;
                newItem.photo = { url: URL.createObjectURL(pendingFile), isExternal: false };
            }

            // Даже если в meta пришёл другой scope, фиксируем в целевой таб
            var effectiveScope = scopeFromMeta === 'ozon' ? 'ozon' : 'wb';
            if (effectiveScope === 'ozon') {
                if (targetScope === 'ozon') targetItems.push(newItem);
            } else {
                if (targetScope === 'wb') targetItems.push(newItem);
            }
        });

        if (targetScope === 'ozon') {
            ff2State.ozonItems = targetItems;
            ff2State.ozonSelected.clear();
            ff2PersistedItemIdsByTab.ozon = new Set(
                itemsArray
                    .filter(function(it) { return it && it.id != null; })
                    .map(function(it) { return Number(it.id); })
                    .filter(function(id) { return !Number.isNaN(id); })
            );
        } else {
            ff2State.wbItems = targetItems;
            ff2State.wbSelected.clear();
            ff2PersistedItemIdsByTab.wb = new Set(
                itemsArray
                    .filter(function(it) { return it && it.id != null; })
                    .map(function(it) { return Number(it.id); })
                    .filter(function(id) { return !Number.isNaN(id); })
            );
        }
        ff2RenderTable('wb');
        ff2RenderTable('ozon');
    }

    function ff2UploadPendingPhotos() {
        var csrfToken = ff2GetCsrfToken();
        var uploads = [];
        ['wb', 'ozon'].forEach(function(scope) {
            var items = getItems(scope);
            items.forEach(function(item) {
                if (item && item.dbId && item.photoFile instanceof File) {
                    var formData = new FormData();
                    formData.append('file', item.photoFile);
                    uploads.push(
                        fetch('/ff/items/' + item.dbId + '/photo', {
                            method: 'POST',
                            credentials: 'same-origin',
                            headers: csrfToken ? { 'X-CSRF-Token': csrfToken } : {},
                            body: formData
                        }).then(function(response) {
                            return response.json().then(function(data) {
                                return { ok: response.ok, status: response.status, data: data };
                            }).catch(function() {
                                return { ok: response.ok, status: response.status, data: null };
                            });
                        }).then(function(result) {
                            if (result.ok && result.data && result.data.item) {
                                var serverItem = result.data.item;
                                item.photo = { url: '/ff/items/' + serverItem.id + '/photo', isExternal: true };
                                item.photoFile = null;
                                item.no_photo = false;
                                item.photo_path = serverItem.photo_path || null;
                            }
                        }).catch(function() { /* ignore upload errors locally */ })
                    );
                }
            });
        });

        return Promise.all(uploads).then(function() {
            ff2RenderTable('wb');
            ff2RenderTable('ozon');
        });
    }

    function ff2RefreshItemsFromServer(briefId, sentItemsMeta, scope) {
        var url = '/ff/api/briefs/' + briefId + '/copy-items';
        return fetch(url, {
            credentials: 'same-origin',
            headers: { 'X-Requested-With': 'XMLHttpRequest' }
        })
        .then(function(response) {
            return response.json().then(function(data) {
                return { ok: response.ok, status: response.status, data: data };
            }).catch(function() {
                return { ok: response.ok, status: response.status, data: null };
            });
        })
        .then(function(result) {
            if (!result.ok || !result.data || !Array.isArray(result.data.items)) {
                throw new Error(result.data && result.data.message ? result.data.message : 'Не удалось обновить позиции');
            }
            ff2ApplyServerItemsForScope(result.data.items, scope, sentItemsMeta);
            return result.data.items;
        });
    }

    /**
     * Сохранить черновик — создать новую заявку (/ff/briefs) или обновить items существующей (/ff/briefs/{id}/items)
     * @param {Object} options
     * @param {boolean} options.silent - не показывать success-тосты (ошибки показываются всегда)
     * @param {boolean} options.requireTitle - требовать номер поставки (по умолчанию false)
     * @param {boolean} options.requireItems - требовать хотя бы одну строку (по умолчанию false)
     */
    function ff2SaveDraft(options) {
        var opts = options || {};
        var requireTitle = Boolean(opts.requireTitle);
        var requireItems = Boolean(opts.requireItems);
        var requireShipDate = Boolean(opts.requireShipDate);
        var silent = Boolean(opts.silent);
        var scope = opts.scope || ff2GetActiveScope();

        var items = ff2SerializeItems(scope);
        ff2LastSentItemsMetaByTab[scope] = items.slice();

        if (requireItems && !items.length) {
            ff2ShowToast('error', 'Добавьте хотя бы одну строку');
            return Promise.resolve({ success: false, message: 'Нет позиций' });
        }

        // Inline-валидация обязательных полей
        if (requireTitle || requireShipDate) {
            if (!ff2ValidateHeaderFields({ requireTitle: requireTitle, requireShipDate: requireShipDate })) {
                return Promise.resolve({ success: false, message: 'Заполните обязательные поля' });
            }
        }

        var headerState = ff2GetHeaderState(scope);
        var title = (headerState.supplyNumber || '').trim();
        var shipDate = headerState.shipDate || '';

        var csrfToken = ff2GetCsrfToken();
        var marketplace = (headerState.marketplace || (scope === 'ozon' ? 'OZON' : 'WB')).trim() || (scope === 'ozon' ? 'OZON' : 'WB');
        var comment = headerState.comment || '';
        var extrasPayload = {};
        if (headerState.sellerAccount) {
            extrasPayload.seller_account = headerState.sellerAccount;
        }

        var currentBriefId = ff2GetBriefIdForScope(scope);
        if (!currentBriefId) {
            // Создаём новую заявку
            var formData = new FormData();
            formData.append('marketplace', marketplace);
            formData.append('title', title);
            formData.append('planned_ship_date', shipDate);
            formData.append('comment', comment);
            formData.append('items_json', JSON.stringify(items));
            formData.append('extras_json', JSON.stringify(extrasPayload));
            formData.append('ff_form_version', 'v2');

            var tabAtRequestTime = scope;

            return fetch('/ff/briefs', {
                method: 'POST',
                credentials: 'same-origin',
                headers: csrfToken ? { 'X-CSRF-Token': csrfToken } : {},
                body: formData
            })
            .then(function(response) {
                return response.json().then(function(data) {
                    return { ok: response.ok, status: response.status, data: data };
                }).catch(function() {
                    return { ok: false, status: response.status, data: null };
                });
            })
            .then(function(result) {
                if (!result.ok || !result.data || result.data.success === false) {
                    var msg = (result.data && (result.data.message || (result.data.errors && result.data.errors.join('; ')))) || 'Не удалось сохранить черновик';
                    ff2ShowToast('error', msg);
                    return { success: false, message: msg };
                }
                // Привязываем ответ к табу, для которого был запрос
                if (tabAtRequestTime === scope && result.data && result.data.brief_id) {
                    ff2SetBriefIdForScope(scope, result.data.brief_id);
                }
                var briefIdForScope = ff2GetBriefIdForScope(scope);
                return ff2RefreshItemsFromServer(briefIdForScope, ff2LastSentItemsMetaByTab[scope], scope)
                    .catch(function(error) {
                        console.warn('ff2: не удалось обновить позиции после сохранения', error);
                        return [];
                    })
                    .then(function() {
                        return ff2UploadPendingPhotos();
                    })
                    .then(function() {
                        // Активируем КИЗ-панель после создания черновика (SPA, без перезагрузки)
                        var newBriefId = ff2GetBriefIdForScope(scope);
                        if (newBriefId && typeof window.ff2ActivateKizPanel === 'function') {
                            window.ff2ActivateKizPanel(newBriefId);
                        }
                        if (!silent) {
                            ff2ShowToast('success', 'Черновик сохранён');
                            // Анимация сохранения черновика
                            if (window.UiAnimations && window.UiAnimations.showEmojiCelebration) {
                                window.UiAnimations.showEmojiCelebration('📝');
                            }
                        }
                        ff2RenderScopeBadge();
                        return { success: true, brief_id: newBriefId };
                    });
            })
            .catch(function(error) {
                ff2ShowToast('error', error && error.message ? error.message : 'Не удалось сохранить черновик');
                return { success: false, message: error && error.message };
            });
        }

        // Обновляем существующую заявку (включая header-поля)
        return ff2UpdateItemsOnly(currentBriefId, items, csrfToken, {
            silent: silent,
            title: title,
            planned_ship_date: shipDate,
            comment: comment,
            scope: scope
        });
    }

    /**
     * Обновить items и header-поля существующей заявки через /ff/briefs/{id}/items
     */
    function ff2UpdateItemsOnly(briefId, items, csrfTokenValue, opts) {
        var options = opts || {};
        var silent = Boolean(options.silent);
        var csrfToken = csrfTokenValue || ff2GetCsrfToken();
        var payloadItems = Array.isArray(items) ? items : [];
        var scope = options.scope || ff2GetActiveScope();
        var currentIds = new Set();
        payloadItems.forEach(function(item) {
            if (item && item.id) {
                currentIds.add(Number(item.id));
            }
        });
        var deleteIds = [];
        ff2PersistedItemIdsByTab[scope].forEach(function(id) {
            if (!currentIds.has(id)) {
                deleteIds.push(id);
            }
        });

        // Build payload with items and optional header fields
        var requestPayload = { items: payloadItems, delete_ids: deleteIds };
        if (options.title !== undefined) {
            requestPayload.title = options.title;
        }
        if (options.planned_ship_date !== undefined) {
            requestPayload.planned_ship_date = options.planned_ship_date;
        }
        if (options.comment !== undefined) {
            requestPayload.comment = options.comment;
        }

        return fetch('/ff/briefs/' + briefId + '/items', {
            method: 'POST',
            credentials: 'same-origin',
            headers: {
                'Content-Type': 'application/json',
                'X-CSRF-Token': csrfToken,
                'X-Requested-With': 'XMLHttpRequest'
            },
            body: JSON.stringify(requestPayload)
        })
        .then(function(response) {
            return response.json().then(function(data) {
                return { ok: response.ok, status: response.status, data: data };
            }).catch(function() {
                return { ok: false, status: response.status, data: null };
            });
        })
        .then(function(result) {
            if (!result.ok || !result.data || result.data.status !== 'ok') {
                var msg = (result.data && (result.data.message || (result.data.errors && result.data.errors.join('; ')))) || 'Не удалось сохранить позиции';
                ff2ShowToast('error', msg);
                return { success: false, message: msg };
            }
            ff2ApplyServerItemsForScope(result.data.items || [], scope, ff2LastSentItemsMetaByTab[scope]);
            return ff2UploadPendingPhotos().then(function() {
                if (!silent) {
                    ff2ShowToast('success', 'Черновик сохранён');
                    // Анимация сохранения черновика
                    if (window.UiAnimations && window.UiAnimations.showEmojiCelebration) {
                        window.UiAnimations.showEmojiCelebration('📝');
                    }
                }
                ff2RenderScopeBadge();
                return { success: true, brief_id: briefId };
            });
        })
        .catch(function(error) {
            ff2ShowToast('error', error && error.message ? error.message : 'Не удалось сохранить позиции');
            return { success: false, message: error && error.message };
        });
    }

    function ff2SubmitExistingBrief(briefId, scope) {
        var targetScope = scope || ff2GetActiveScope();
        var effectiveBriefId = briefId || ff2GetBriefIdForScope(targetScope);
        if (!effectiveBriefId) {
            ff2ShowToast('error', 'Сначала сохраните черновик');
            return Promise.resolve({ success: false, message: 'no_brief' });
        }

        // Перед отправкой попробуем сохранить текущие изменения
        return ff2SaveDraft({ requireTitle: true, requireItems: true, requireShipDate: true, silent: true, scope: targetScope })
            .then(function(saveResult) {
                if (!saveResult || saveResult.success === false) {
                    return { success: false, message: (saveResult && saveResult.message) || 'Не удалось сохранить перед отправкой' };
                }
                var csrfToken = ff2GetCsrfToken();
                var briefIdToSubmit = ff2GetBriefIdForScope(targetScope);
                return fetch('/ff/briefs/' + briefIdToSubmit + '/submit', {
                    method: 'POST',
                    credentials: 'same-origin',
                    headers: csrfToken ? {
                        'X-CSRF-Token': csrfToken,
                        'X-Requested-With': 'XMLHttpRequest'
                    } : { 'X-Requested-With': 'XMLHttpRequest' }
                })
                .then(function(response) {
                    return response.text().then(function(text) {
                        return { ok: response.ok, status: response.status, body: text };
                    }).catch(function() {
                        return { ok: response.ok, status: response.status, body: '' };
                    });
                })
                .then(function(result) {
                    if (!result.ok) {
                        var message = 'Не удалось отправить заявку (HTTP ' + result.status + ')';
                        ff2ShowToast('error', message);
                        return { success: false, message: message };
                    }
                    ff2ShowToast('success', 'Заявка отправлена');
                    // Анимация успеха — рукопожатие
                    if (window.UiAnimations && window.UiAnimations.showEmojiCelebration) {
                        window.UiAnimations.showEmojiCelebration('🤝');
                    }
                    return { success: true };
                })
                .catch(function(error) {
                    ff2ShowToast('error', error && error.message ? error.message : 'Не удалось отправить заявку');
                    return { success: false, message: error && error.message };
                });
            });
    }

    // === AI-проверка (v2) ===
    var ff2AiElements = null;

    function ff2InitAiElements() {
        if (ff2AiElements) return ff2AiElements;
        ff2AiElements = {
            modal: document.getElementById('ff2-ai-modal'),
            progress: document.getElementById('ff2-ai-progress'),
            progressFill: document.getElementById('ff2-ai-progress-fill'),
            progressText: document.getElementById('ff2-ai-progress-text'),
            error: document.getElementById('ff2-ai-error'),
            result: document.getElementById('ff2-ai-result'),
            issuesList: document.getElementById('ff2-ai-issues-list'),
            issuesEmpty: document.getElementById('ff2-ai-issues-empty'),
            rulesList: document.getElementById('ff2-ai-rules-list'),
            rulesEmpty: document.getElementById('ff2-ai-rules-empty'),
            summaryBadge: document.getElementById('ff2-ai-summary-badge'),
            summaryText: document.getElementById('ff2-ai-summary-text'),
            closeBtn: document.getElementById('ff2-ai-close'),
            closeFooter: document.getElementById('ff2-ai-close-footer')
        };
        return ff2AiElements;
    }

    function ff2SetAiProgress(percent, text) {
        var els = ff2InitAiElements();
        var value = Math.max(0, Math.min(100, Number(percent) || 0));
        if (els.progressFill) {
            els.progressFill.style.width = value + '%';
        }
        if (els.progressText && text) {
            els.progressText.textContent = text;
        }
        if (els.progress) {
            els.progress.hidden = false;
        }
    }

    function ff2ResetAiModal() {
        var els = ff2InitAiElements();
        if (els.error) {
            els.error.hidden = true;
            els.error.textContent = '';
        }
        if (els.result) {
            els.result.hidden = true;
        }
        if (els.issuesList) els.issuesList.innerHTML = '';
        if (els.rulesList) els.rulesList.innerHTML = '';
        if (els.issuesEmpty) els.issuesEmpty.hidden = true;
        if (els.rulesEmpty) els.rulesEmpty.hidden = true;
        if (els.summaryText) els.summaryText.textContent = '';
        ff2SetAiProgress(10, 'Проверяем заявку...');
    }

    function ff2CloseAiModal() {
        var els = ff2InitAiElements();
        if (els.modal) {
            els.modal.hidden = true;
        }
        document.body.classList.remove('ff2-modal-open');
    }

    function ff2ShowAiError(message) {
        var els = ff2InitAiElements();
        if (els.error) {
            els.error.textContent = message || 'AI-проверка недоступна';
            els.error.hidden = false;
        }
        if (els.result) {
            els.result.hidden = true;
        }
        if (els.progress) {
            els.progress.hidden = true;
        }
    }

    function ff2RenderAiResult(payload) {
        var els = ff2InitAiElements();
        var data = payload || {};
        var issues = Array.isArray(data.issues) ? data.issues : [];
        var rules = Array.isArray(data.rule_violations || data.rules) ? (data.rule_violations || data.rules) : [];
        var status = (data.status || '').toLowerCase();

        if (els.summaryBadge) {
            if (status === 'errors' || issues.length) {
                els.summaryBadge.className = 'ff-tag ff-tag-warn';
                els.summaryBadge.textContent = 'Есть ошибки';
            } else if (rules.length) {
                els.summaryBadge.className = 'ff-tag';
                els.summaryBadge.textContent = 'Есть предупреждения';
            } else {
                els.summaryBadge.className = 'ff-tag ff-tag-accent';
                els.summaryBadge.textContent = 'ОК';
            }
        }
        if (els.summaryText) {
            els.summaryText.textContent = data.summary || 'Проверка завершена.';
        }

        if (els.issuesList) els.issuesList.innerHTML = '';
        if (els.rulesList) els.rulesList.innerHTML = '';

        if (issues.length && els.issuesList) {
            issues.forEach(function(issue) {
                var li = document.createElement('li');
                var itemRef = issue.item_index ? ' (строка ' + issue.item_index + ')' : '';
                li.textContent = (issue.message || '') + itemRef;
                els.issuesList.appendChild(li);
            });
            if (els.issuesEmpty) els.issuesEmpty.hidden = true;
        } else if (els.issuesEmpty) {
            els.issuesEmpty.hidden = false;
        }

        if (rules.length && els.rulesList) {
            rules.forEach(function(rule) {
                var li = document.createElement('li');
                var itemRef = rule.item_index ? ' (строка ' + rule.item_index + ')' : '';
                var snippet = rule.rule_snippet ? ' — ' + rule.rule_snippet : '';
                li.textContent = (rule.message || 'Нарушение правила') + itemRef + snippet;
                els.rulesList.appendChild(li);
            });
            if (els.rulesEmpty) els.rulesEmpty.hidden = true;
        } else if (els.rulesEmpty) {
            els.rulesEmpty.hidden = false;
        }

        if (els.progress) els.progress.hidden = true;
        if (els.result) els.result.hidden = false;
    }

    function ff2RunAiCheck(briefId) {
        var targetBriefId = briefId || ff2GetBriefIdForScope(ff2GetActiveScope());
        if (!targetBriefId) {
            ff2ShowToast('info', 'Сначала сохраните черновик');
            return;
        }
        var els = ff2InitAiElements();
        ff2ResetAiModal();
        if (els.modal) {
            els.modal.hidden = false;
        }
        document.body.classList.add('ff2-modal-open');
        ff2SetAiProgress(20, 'Отправляем заявку...');

        var csrfToken = ff2GetCsrfToken();
        fetch('/api/ff/ai/check-brief', {
            method: 'POST',
            credentials: 'same-origin',
            headers: {
                'Content-Type': 'application/json',
                'X-Requested-With': 'XMLHttpRequest',
                'X-CSRF-Token': csrfToken
            },
            body: JSON.stringify({ brief_id: targetBriefId })
        })
        .then(function(response) {
            ff2SetAiProgress(60, 'Анализируем...');
            return response.json().then(function(data) {
                return { ok: response.ok, status: response.status, data: data };
            }).catch(function() {
                return { ok: response.ok, status: response.status, data: null };
            });
        })
        .then(function(result) {
            if (!result.ok || !result.data || result.data.success === false) {
                var message = (result.data && result.data.message) || 'AI-проверка недоступна';
                ff2ShowAiError(message);
                ff2SetAiProgress(100, 'Завершено');
                return;
            }
            ff2SetAiProgress(100, 'Готово');
            ff2RenderAiResult(result.data.data || {});
        })
        .catch(function() {
            ff2ShowAiError('Не удалось выполнить запрос. Попробуйте позже.');
            ff2SetAiProgress(100, 'Ошибка');
        });
    }

    /**
     * Инициализация обработчиков кнопок формы
     */
    function ff2InitFormButtons() {
        var saveDraftBtn = document.getElementById('ff2-btn-save-draft');
        var submitBtn = document.getElementById('ff2-btn-submit');
        var aiCheckBtn = document.getElementById('ff2-btn-ai-check');
        console.log('ff2InitFormButtons: saveDraftBtn=%o, submitBtn=%o, aiCheckBtn=%o', saveDraftBtn, submitBtn, aiCheckBtn);

        if (saveDraftBtn) {
            saveDraftBtn.addEventListener('click', function(event) {
                event.preventDefault();
                // Страховка: disabled-кнопка не должна уходить в сохранение даже
                // при программном click(). Основная защита — серверный гвард.
                if (saveDraftBtn.disabled) return;
                ff2SaveDraft({ requireTitle: true, requireShipDate: true, scope: ff2GetActiveScope() });
            });
        }

        if (submitBtn) {
            submitBtn.addEventListener('click', function(event) {
                event.preventDefault();
                if (submitBtn.disabled) return;
                ff2SubmitExistingBrief(null, ff2GetActiveScope());
            });
        }

        if (aiCheckBtn) {
            aiCheckBtn.addEventListener('click', function(event) {
                event.preventDefault();
                if (aiCheckBtn.disabled) return;
                var activeScope = ff2GetActiveScope();
                if (!ff2GetBriefIdForScope(activeScope)) {
                    ff2ShowToast('info', 'Сначала сохраните черновик');
                    return;
                }
                ff2RunAiCheck(ff2GetBriefIdForScope(activeScope));
            });
        }

        var aiEls = ff2InitAiElements();
        if (aiEls.closeBtn) {
            aiEls.closeBtn.addEventListener('click', ff2CloseAiModal);
        }
        if (aiEls.closeFooter) {
            aiEls.closeFooter.addEventListener('click', ff2CloseAiModal);
        }
        if (aiEls.modal) {
            aiEls.modal.addEventListener('click', function(evt) {
                if (evt.target === aiEls.modal) {
                    ff2CloseAiModal();
                }
            });
        }
        document.addEventListener('keydown', function(evt) {
            if (evt.key === 'Escape' && aiEls.modal && !aiEls.modal.hidden) {
                ff2CloseAiModal();
            }
        });
    }

// ========================================
    // МОДАЛКА НОМЕНКЛАТУРЫ WB
    // ========================================

    /**
     * Состояние модалки номенклатуры
     */
    var ff2NomState = {
        loading: false,
        page: 1,
        perPage: 100,
        pages: 0,
        total: 0,
        items: [],
        selected: new Set(),
        error: '',
        search: ''
    };

    /**
     * DOM-элементы модалки номенклатуры
     */
    var ff2NomElements = {
        overlay: null,
        title: null,
        body: null,
        tableHead: null,
        tableBody: null,
        meta: null,
        error: null,
        pager: null,
        pagerInfo: null,
        prevBtn: null,
        nextBtn: null,
        selectAll: null,
        count: null,
        applyBtn: null,
        refreshBtn: null,
        searchForm: null,
        searchInput: null,
        searchReset: null
    };

    /**
     * Инициализация ссылок на DOM-элементы модалки
     */
    function ff2InitNomElements() {
        ff2NomElements.overlay = document.getElementById('ff2-nom-overlay');
        ff2NomElements.title = document.getElementById('ff2-nom-title');
        ff2NomElements.tableHead = document.getElementById('ff2-nom-head');
        ff2NomElements.tableBody = document.getElementById('ff2-nom-body');
        ff2NomElements.meta = document.getElementById('ff2-nom-meta');
        ff2NomElements.error = document.getElementById('ff2-nom-error');
        ff2NomElements.pager = document.getElementById('ff2-nom-pager');
        ff2NomElements.pagerInfo = document.getElementById('ff2-nom-pager-info');
        ff2NomElements.prevBtn = document.getElementById('ff2-nom-prev');
        ff2NomElements.nextBtn = document.getElementById('ff2-nom-next');
        ff2NomElements.selectAll = document.getElementById('ff2-nom-select-all');
        ff2NomElements.count = document.getElementById('ff2-nom-count');
        ff2NomElements.applyBtn = document.getElementById('ff2-nom-apply');
        ff2NomElements.refreshBtn = document.getElementById('ff2-nom-refresh');
        ff2NomElements.searchForm = document.getElementById('ff2-nom-search-form');
        ff2NomElements.searchInput = document.getElementById('ff2-nom-search-input');
        ff2NomElements.searchReset = document.getElementById('ff2-nom-search-reset');
    }

    /**
     * Открыть модалку номенклатуры WB
     */
    function ff2OpenNomenclatureModal() {
        console.log('ff2: открываем модалку номенклатуры WB');
        if (!ff2NomElements.overlay) {
            ff2InitNomElements();
        }
        if (ff2NomElements.overlay) {
            ff2NomElements.overlay.classList.add('active');
            document.body.classList.add('ff2-modal-open');
        }
        // Сбрасываем выбор при открытии
        ff2NomState.selected.clear();
        ff2UpdateNomSelectionControls();
        // Загружаем первую страницу если ещё не загружено
        if (!ff2NomState.items.length && !ff2NomState.loading) {
            ff2LoadNomenclatureList(1);
        }
    }

    /**
     * Закрыть модалку номенклатуры
     */
    function ff2CloseNomenclatureModal() {
        if (ff2NomElements.overlay) {
            ff2NomElements.overlay.classList.remove('active');
            document.body.classList.remove('ff2-modal-open');
        }
    }

    /**
     * Загрузить список номенклатуры WB
     */
    function ff2LoadNomenclatureList(page) {
        if (ff2NomState.loading) return;

        page = page || 1;
        ff2NomState.loading = true;
        ff2NomState.error = '';
        ff2NomState.page = page;
        ff2RenderNomTable();

        var params = new URLSearchParams();
        params.set('page', page);
        params.set('per_page', ff2NomState.perPage);
        if (ff2NomState.search) {
            params.set('search', ff2NomState.search);
        }

        var url = '/api/cabinet/nomenclature/wb/list?' + params.toString();
        console.log('ff2: загружаем номенклатуру WB', url);

        fetch(url, {
            credentials: 'same-origin',
            headers: { 'X-Requested-With': 'XMLHttpRequest' }
        })
        .then(function(response) {
            return response.json().then(function(data) {
                if (!response.ok) {
                    throw new Error(data.error || 'Не удалось загрузить номенклатуру');
                }
                return data;
            });
        })
        .then(function(data) {
            var items = Array.isArray(data.items) ? data.items : [];
            ff2NomState.items = items;
            ff2NomState.page = Number(data.page) || page;
            ff2NomState.pages = Number(data.pages) || 0;
            ff2NomState.total = Number(data.total) || items.length;
            ff2NomState.loading = false;  // Сбрасываем ПЕРЕД рендером!
            console.log('ff2: загружено', items.length, 'строк номенклатуры, всего', ff2NomState.total);
            ff2RenderNomTable();
            ff2RenderNomPager();
            ff2RenderNomMeta();
        })
        .catch(function(error) {
            console.error('ff2: ошибка загрузки номенклатуры', error);
            ff2NomState.error = error.message || 'Ошибка загрузки номенклатуры';
            ff2NomState.items = [];
            ff2NomState.loading = false;  // Сбрасываем ПЕРЕД рендером!
            ff2RenderNomTable();
        })
        .finally(function() {
            ff2NomState.loading = false;
            ff2UpdateNomSelectionControls();
        });
    }

    /**
     * Отрисовать таблицу номенклатуры
     */
    function ff2RenderNomTable() {
        console.log('ff2RenderNomTable called, tableBody=', ff2NomElements.tableBody, 'items.length=', ff2NomState.items.length, 'loading=', ff2NomState.loading);
        if (!ff2NomElements.tableBody) {
            console.warn('ff2RenderNomTable: tableBody is null, skipping render');
            return;
        }

        var items = ff2NomState.items;
        var colCount = 12;

        // Показываем/скрываем ошибку
        if (ff2NomElements.error) {
            if (ff2NomState.error) {
                ff2NomElements.error.textContent = ff2NomState.error;
                ff2NomElements.error.removeAttribute('hidden');
            } else {
                ff2NomElements.error.setAttribute('hidden', '');
            }
        }

        if (ff2NomState.loading) {
            ff2NomElements.tableBody.innerHTML = '<tr><td colspan="' + colCount + '" class="table-empty">Загружаем номенклатуру…</td></tr>';
            return;
        }

        if (!items.length) {
            ff2NomElements.tableBody.innerHTML = '<tr><td colspan="' + colCount + '" class="table-empty">Номенклатура не найдена. Загрузите номенклатуру WB в кабинете.</td></tr>';
            return;
        }

        var rowsHtml = items.map(function(item) {
            var checked = ff2NomState.selected.has(item.id) ? 'checked' : '';
            var photoHtml = item.photo_url
                ? '<img src="' + escapeHtml(item.photo_url) + '" class="ff2-nom-photo-thumb" alt="Фото">'
                : '<span class="ff2-nom-no-photo">—</span>';

            return '<tr data-id="' + escapeHtml(item.id) + '">' +
                '<td class="col-select"><input type="checkbox" data-nom-select value="' + escapeHtml(item.id) + '" ' + checked + '></td>' +
                '<td class="col-photo">' + photoHtml + '</td>' +
                '<td>' + escapeHtml(item.brand || '—') + '</td>' +
                '<td>' + escapeHtml(item.item_subject || '—') + '</td>' +
                '<td>' + escapeHtml(item.seller_article || '—') + '</td>' +
                '<td>' + escapeHtml(item.wb_article || '—') + '</td>' +
                '<td>' + escapeHtml(item.size || '—') + '</td>' +
                '<td>' + escapeHtml(item.barcode || '—') + '</td>' +
                '<td>' + escapeHtml(item.volume_l || '—') + '</td>' +
                '<td>' + escapeHtml(item.color || '—') + '</td>' +
                '<td>' + escapeHtml(item.supplier || '—') + '</td>' +
                '<td>' + escapeHtml(item.country || '—') + '</td>' +
                '</tr>';
        }).join('');

        console.log('ff2RenderNomTable: setting innerHTML, rowsHtml length=', rowsHtml.length);
        ff2NomElements.tableBody.innerHTML = rowsHtml;
    }

    /**
     * Отрисовать пагинацию
     */
    function ff2RenderNomPager() {
        if (!ff2NomElements.pager || !ff2NomElements.pagerInfo) return;

        var pages = ff2NomState.pages || 0;
        if (pages <= 1) {
            ff2NomElements.pager.setAttribute('hidden', '');
            return;
        }

        ff2NomElements.pager.removeAttribute('hidden');
        var page = ff2NomState.page || 1;
        ff2NomElements.pagerInfo.textContent = 'Страница ' + page + ' из ' + pages + ' · всего ' + ff2NomState.total;

        if (ff2NomElements.prevBtn) {
            ff2NomElements.prevBtn.disabled = page <= 1;
        }
        if (ff2NomElements.nextBtn) {
            ff2NomElements.nextBtn.disabled = page >= pages;
        }
    }

    /**
     * Отрисовать мета-информацию
     */
    function ff2RenderNomMeta() {
        if (!ff2NomElements.meta) return;
        var total = ff2NomState.total || 0;
        var visible = ff2NomState.items.length || 0;
        var search = ff2NomState.search || '';
        var text = '';
        if (search) {
            text = 'Найдено: ' + total + ' (поиск: "' + search + '")';
        } else if (total > visible) {
            text = 'Показано ' + visible + ' из ' + total;
        } else {
            text = 'Всего: ' + total;
        }
        ff2NomElements.meta.textContent = text;
    }

    /**
     * Переключить выбор строки
     */
    function ff2ToggleNomSelection(id, checked) {
        if (!id) return;
        var numericId = Number(id) || id;
        if (checked) {
            ff2NomState.selected.add(numericId);
        } else {
            ff2NomState.selected.delete(numericId);
        }
        ff2UpdateNomSelectionControls();
    }

    /**
     * Выбрать/снять все видимые строки
     */
    function ff2SelectAllNomVisible(checked) {
        var items = ff2NomState.items || [];
        items.forEach(function(item) {
            if (checked) {
                ff2NomState.selected.add(item.id);
            } else {
                ff2NomState.selected.delete(item.id);
            }
        });
        ff2RenderNomTable();
        ff2UpdateNomSelectionControls();
    }

    /**
     * Обновить контролы выбора (счётчик, кнопка)
     */
    function ff2UpdateNomSelectionControls() {
        var count = ff2NomState.selected.size;
        if (ff2NomElements.count) {
            ff2NomElements.count.textContent = 'Выбрано: ' + count;
        }
        if (ff2NomElements.applyBtn) {
            ff2NomElements.applyBtn.disabled = count === 0;
        }
        // Обновляем selectAll checkbox
        if (ff2NomElements.selectAll) {
            var items = ff2NomState.items || [];
            var allSelected = items.length > 0 && items.every(function(it) {
                return ff2NomState.selected.has(it.id);
            });
            ff2NomElements.selectAll.checked = allSelected;
        }
    }

    /**
     * Применить выбранные строки номенклатуры к заявке
     */
    function ff2ApplySelectedNomenclature() {
        var ids = Array.from(ff2NomState.selected);
        if (!ids.length) {
            alert('Выберите хотя бы одну строку номенклатуры');
            return;
        }

        var csrfToken = document.querySelector('meta[name="csrf-token"]');
        if (!csrfToken) {
            alert('CSRF токен отсутствует, перезагрузите страницу');
            return;
        }

        if (ff2NomElements.applyBtn) {
            ff2NomElements.applyBtn.disabled = true;
        }

        console.log('ff2: запрашиваем данные для', ids.length, 'строк номенклатуры');

        fetch('/api/ff/briefs/wb/nomenclature-items', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'X-CSRF-Token': csrfToken.getAttribute('content'),
                'X-Requested-With': 'XMLHttpRequest'
            },
            credentials: 'same-origin',
            body: JSON.stringify({ ids: ids })
        })
        .then(function(response) {
            return response.json().then(function(data) {
                if (!response.ok || !data.success) {
                    throw new Error(data.error || 'Не удалось получить строки номенклатуры');
                }
                return data;
            });
        })
        .then(function(data) {
            var items = Array.isArray(data.items) ? data.items : [];
            if (!items.length) {
                alert('Не удалось найти выбранные строки номенклатуры');
                return;
            }
            console.log('ff2: получено', items.length, 'строк для добавления');
            ff2ApplyNomenclatureRows(items);
            ff2CloseNomenclatureModal();
        })
        .catch(function(error) {
            console.error('ff2: ошибка применения номенклатуры', error);
            alert(error.message || 'Не удалось добавить строки из номенклатуры');
        })
        .finally(function() {
            ff2UpdateNomSelectionControls();
        });
    }

    /**
     * Добавить строки номенклатуры в таблицу WB
     */
    function ff2ApplyNomenclatureRows(rows) {
        if (!Array.isArray(rows) || !rows.length) {
            alert('Не выбраны строки номенклатуры');
            return;
        }

        console.log('ff2: добавляем', rows.length, 'строк из номенклатуры в таблицу WB');

        rows.forEach(function(row) {
            var newItem = {
                id: generateId(),
                photo: null,
                name: '',
                ean: '',
                article: '',
                brand: '',
                supplier: '',
                country: '',
                color: '',
                size: '',
                volume_l: '',
                qty: '',  // Оставляем пустым — пользователь заполнит
                distribution: null,
                kiz: false,
                notes: ''
            };

            // Используем ff2PopulateItemFromImportRow для маппинга
            ff2PopulateItemFromImportRow(newItem, row);

            // Если есть photo_url — сохраняем как external
            if (row.photo_url) {
                newItem.photo = {
                    url: row.photo_url,
                    isExternal: true
                };
            }

            ff2State.wbItems.push(newItem);
        });

        // Перерисовываем таблицу
        ff2RenderTable('wb');
        console.log('ff2: таблица WB теперь содержит', ff2State.wbItems.length, 'строк');
    }

    /**
     * Инициализация обработчиков модалки номенклатуры
     */
    function ff2InitNomenclatureHandlers() {
        ff2InitNomElements();

        // Кнопка открытия модалки WB
        var openBtnWb = document.getElementById('ff2-btn-add-from-nomenclature');
        if (openBtnWb) {
            openBtnWb.addEventListener('click', function(event) {
                event.preventDefault();
                ff2OpenNomenclatureModal();
            });
        }

        // Кнопки закрытия модалки
        document.addEventListener('click', function(event) {
            if (event.target.closest('[data-ff2-nom-close]')) {
                ff2CloseNomenclatureModal();
            }
        });

        // Клик вне модалки
        if (ff2NomElements.overlay) {
            ff2NomElements.overlay.addEventListener('click', function(event) {
                if (event.target === ff2NomElements.overlay) {
                    ff2CloseNomenclatureModal();
                }
            });
        }

        // Кнопка "Обновить"
        if (ff2NomElements.refreshBtn) {
            ff2NomElements.refreshBtn.addEventListener('click', function() {
                ff2LoadNomenclatureList(ff2NomState.page || 1);
            });
        }

        // Кнопка "Добавить выбранные"
        if (ff2NomElements.applyBtn) {
            ff2NomElements.applyBtn.addEventListener('click', ff2ApplySelectedNomenclature);
        }

        // Select all checkbox
        if (ff2NomElements.selectAll) {
            ff2NomElements.selectAll.addEventListener('change', function() {
                ff2SelectAllNomVisible(ff2NomElements.selectAll.checked);
            });
        }

        // Чекбоксы в таблице (делегирование)
        if (ff2NomElements.tableBody) {
            ff2NomElements.tableBody.addEventListener('change', function(event) {
                var checkbox = event.target.closest('[data-nom-select]');
                if (checkbox) {
                    ff2ToggleNomSelection(checkbox.value, checkbox.checked);
                }
            });
        }

        // Пагинация
        if (ff2NomElements.prevBtn) {
            ff2NomElements.prevBtn.addEventListener('click', function() {
                var prev = (ff2NomState.page || 1) - 1;
                if (prev >= 1) {
                    ff2LoadNomenclatureList(prev);
                }
            });
        }
        if (ff2NomElements.nextBtn) {
            ff2NomElements.nextBtn.addEventListener('click', function() {
                var next = (ff2NomState.page || 1) + 1;
                if (next <= ff2NomState.pages) {
                    ff2LoadNomenclatureList(next);
                }
            });
        }

        // Форма поиска
        console.log('ff2: searchForm element:', ff2NomElements.searchForm);
        console.log('ff2: searchInput element:', ff2NomElements.searchInput);
        if (ff2NomElements.searchForm) {
            ff2NomElements.searchForm.addEventListener('submit', function(event) {
                event.preventDefault();
                var query = (ff2NomElements.searchInput ? ff2NomElements.searchInput.value : '').trim();
                console.log('ff2: search submit, query=', query);
                ff2NomState.search = query;
                // Показываем/скрываем кнопку "Сбросить"
                if (ff2NomElements.searchReset) {
                    ff2NomElements.searchReset.hidden = !query;
                }
                ff2LoadNomenclatureList(1);
            });
        } else {
            console.warn('ff2: searchForm NOT FOUND!');
        }

        // Кнопка "Сбросить" поиск
        if (ff2NomElements.searchReset) {
            ff2NomElements.searchReset.addEventListener('click', function() {
                ff2NomState.search = '';
                if (ff2NomElements.searchInput) {
                    ff2NomElements.searchInput.value = '';
                }
                ff2NomElements.searchReset.hidden = true;
                ff2LoadNomenclatureList(1);
            });
        }
    }

    // ========================================
    // МОДАЛКА НОМЕНКЛАТУРЫ OZON
    // ========================================

    /**
     * Состояние модалки номенклатуры Ozon
     */
    var ff2NomOzonState = {
        loading: false,
        page: 1,
        perPage: 100,
        pages: 0,
        total: 0,
        items: [],
        selected: new Set(),
        error: '',
        search: ''
    };

    /**
     * DOM-элементы модалки номенклатуры Ozon
     */
    var ff2NomOzonElements = {
        overlay: null,
        title: null,
        body: null,
        tableHead: null,
        tableBody: null,
        meta: null,
        error: null,
        pager: null,
        pagerInfo: null,
        prevBtn: null,
        nextBtn: null,
        selectAll: null,
        count: null,
        applyBtn: null,
        refreshBtn: null,
        searchForm: null,
        searchInput: null,
        searchReset: null
    };

    /**
     * Инициализация ссылок на DOM-элементы модалки Ozon
     */
    function ff2InitNomOzonElements() {
        ff2NomOzonElements.overlay = document.getElementById('ff2-nom-ozon-overlay');
        ff2NomOzonElements.title = document.getElementById('ff2-nom-ozon-title');
        ff2NomOzonElements.tableHead = document.getElementById('ff2-nom-ozon-head');
        ff2NomOzonElements.tableBody = document.getElementById('ff2-nom-ozon-body');
        ff2NomOzonElements.meta = document.getElementById('ff2-nom-ozon-meta');
        ff2NomOzonElements.error = document.getElementById('ff2-nom-ozon-error');
        ff2NomOzonElements.pager = document.getElementById('ff2-nom-ozon-pager');
        ff2NomOzonElements.pagerInfo = document.getElementById('ff2-nom-ozon-pager-info');
        ff2NomOzonElements.prevBtn = document.getElementById('ff2-nom-ozon-prev');
        ff2NomOzonElements.nextBtn = document.getElementById('ff2-nom-ozon-next');
        ff2NomOzonElements.selectAll = document.getElementById('ff2-nom-ozon-select-all');
        ff2NomOzonElements.count = document.getElementById('ff2-nom-ozon-count');
        ff2NomOzonElements.applyBtn = document.getElementById('ff2-nom-ozon-apply');
        ff2NomOzonElements.refreshBtn = document.getElementById('ff2-nom-ozon-refresh');
        ff2NomOzonElements.searchForm = document.getElementById('ff2-nom-ozon-search-form');
        ff2NomOzonElements.searchInput = document.getElementById('ff2-nom-ozon-search-input');
        ff2NomOzonElements.searchReset = document.getElementById('ff2-nom-ozon-search-reset');
    }

    /**
     * Открыть модалку номенклатуры Ozon
     */
    function ff2OpenNomenclatureOzonModal() {
        if (!ff2NomOzonElements.overlay) {
            ff2InitNomOzonElements();
        }
        if (ff2NomOzonElements.overlay) {
            ff2NomOzonElements.overlay.classList.add('active');
            document.body.classList.add('ff2-modal-open');
        }
        // Сбрасываем выбор при открытии
        ff2NomOzonState.selected.clear();
        ff2UpdateNomOzonSelectionControls();
        // Загружаем первую страницу если ещё не загружено
        if (!ff2NomOzonState.items.length && !ff2NomOzonState.loading) {
            ff2LoadNomenclatureOzonList(1);
        }
    }

    /**
     * Закрыть модалку номенклатуры Ozon
     */
    function ff2CloseNomenclatureOzonModal() {
        if (ff2NomOzonElements.overlay) {
            ff2NomOzonElements.overlay.classList.remove('active');
            document.body.classList.remove('ff2-modal-open');
        }
    }

    /**
     * Загрузить список номенклатуры Ozon
     */
    function ff2LoadNomenclatureOzonList(page) {
        if (ff2NomOzonState.loading) return;

        page = page || 1;
        ff2NomOzonState.loading = true;
        ff2NomOzonState.error = '';
        ff2NomOzonState.page = page;
        ff2RenderNomOzonTable();

        var params = new URLSearchParams();
        params.set('page', page);
        params.set('per_page', ff2NomOzonState.perPage);
        if (ff2NomOzonState.search) {
            params.set('search', ff2NomOzonState.search);
        }

        var url = '/api/cabinet/nomenclature/ozon/list?' + params.toString();

        fetch(url, {
            credentials: 'same-origin',
            headers: { 'X-Requested-With': 'XMLHttpRequest' }
        })
        .then(function(response) {
            return response.json().then(function(data) {
                if (!response.ok) {
                    throw new Error(data.error || 'Не удалось загрузить номенклатуру Ozon');
                }
                return data;
            });
        })
        .then(function(data) {
            var items = Array.isArray(data.items) ? data.items : [];
            ff2NomOzonState.items = items;
            ff2NomOzonState.page = Number(data.page) || page;
            ff2NomOzonState.pages = Number(data.pages) || 0;
            ff2NomOzonState.total = Number(data.total) || items.length;
            ff2NomOzonState.loading = false;
            ff2RenderNomOzonTable();
            ff2RenderNomOzonPager();
            ff2RenderNomOzonMeta();
        })
        .catch(function(error) {
            ff2NomOzonState.error = error.message || 'Ошибка загрузки номенклатуры Ozon';
            ff2NomOzonState.items = [];
            ff2NomOzonState.loading = false;
            ff2RenderNomOzonTable();
        })
        .finally(function() {
            ff2NomOzonState.loading = false;
            ff2UpdateNomOzonSelectionControls();
        });
    }

    /**
     * Отрисовать таблицу номенклатуры Ozon
     */
    function ff2RenderNomOzonTable() {
        if (!ff2NomOzonElements.tableBody) {
            return;
        }

        var items = ff2NomOzonState.items;
        var colCount = 9;

        // Показываем/скрываем ошибку
        if (ff2NomOzonElements.error) {
            if (ff2NomOzonState.error) {
                ff2NomOzonElements.error.textContent = ff2NomOzonState.error;
                ff2NomOzonElements.error.removeAttribute('hidden');
            } else {
                ff2NomOzonElements.error.setAttribute('hidden', '');
            }
        }

        if (ff2NomOzonState.loading) {
            ff2NomOzonElements.tableBody.innerHTML = '<tr><td colspan="' + colCount + '" class="table-empty">Загружаем номенклатуру Ozon…</td></tr>';
            return;
        }

        if (!items.length) {
            ff2NomOzonElements.tableBody.innerHTML = '<tr><td colspan="' + colCount + '" class="table-empty">Номенклатура не найдена. Загрузите номенклатуру Ozon в кабинете.</td></tr>';
            return;
        }

        var rowsHtml = items.map(function(item) {
            var checked = ff2NomOzonState.selected.has(item.id) ? 'checked' : '';
            var photoHtml = item.photo_url
                ? '<img src="' + escapeHtml(item.photo_url) + '" class="ff2-nom-photo-thumb" alt="Фото">'
                : '<span class="ff2-nom-no-photo">—</span>';

            return '<tr data-id="' + escapeHtml(item.id) + '">' +
                '<td class="col-select"><input type="checkbox" data-nom-ozon-select value="' + escapeHtml(item.id) + '" ' + checked + '></td>' +
                '<td class="col-photo">' + photoHtml + '</td>' +
                '<td>' + escapeHtml(item.article || '—') + '</td>' +
                '<td>' + escapeHtml(item.ozon_product_id || '—') + '</td>' +
                '<td>' + escapeHtml(item.sku || '—') + '</td>' +
                '<td>' + escapeHtml(item.barcode || '—') + '</td>' +
                '<td>' + escapeHtml(item.name || '—') + '</td>' +
                '<td>' + escapeHtml(item.brand || '—') + '</td>' +
                '<td>' + escapeHtml(item.volume_l || '—') + '</td>' +
                '</tr>';
        }).join('');

        ff2NomOzonElements.tableBody.innerHTML = rowsHtml;
    }

    /**
     * Отрисовать пагинацию Ozon
     */
    function ff2RenderNomOzonPager() {
        if (!ff2NomOzonElements.pager || !ff2NomOzonElements.pagerInfo) return;

        var pages = ff2NomOzonState.pages || 0;
        if (pages <= 1) {
            ff2NomOzonElements.pager.setAttribute('hidden', '');
            return;
        }

        ff2NomOzonElements.pager.removeAttribute('hidden');
        var page = ff2NomOzonState.page || 1;
        ff2NomOzonElements.pagerInfo.textContent = 'Страница ' + page + ' из ' + pages + ' · всего ' + ff2NomOzonState.total;

        if (ff2NomOzonElements.prevBtn) {
            ff2NomOzonElements.prevBtn.disabled = page <= 1;
        }
        if (ff2NomOzonElements.nextBtn) {
            ff2NomOzonElements.nextBtn.disabled = page >= pages;
        }
    }

    /**
     * Отрисовать мета-информацию Ozon
     */
    function ff2RenderNomOzonMeta() {
        if (!ff2NomOzonElements.meta) return;
        var total = ff2NomOzonState.total || 0;
        var visible = ff2NomOzonState.items.length || 0;
        var search = ff2NomOzonState.search || '';
        var text = '';
        if (search) {
            text = 'Найдено: ' + total + ' (поиск: "' + search + '")';
        } else if (total > visible) {
            text = 'Показано ' + visible + ' из ' + total;
        } else {
            text = 'Всего: ' + total;
        }
        ff2NomOzonElements.meta.textContent = text;
    }

    /**
     * Переключить выбор строки Ozon
     */
    function ff2ToggleNomOzonSelection(id, checked) {
        if (!id) return;
        var numericId = Number(id) || id;
        if (checked) {
            ff2NomOzonState.selected.add(numericId);
        } else {
            ff2NomOzonState.selected.delete(numericId);
        }
        ff2UpdateNomOzonSelectionControls();
    }

    /**
     * Выбрать/снять все видимые строки Ozon
     */
    function ff2SelectAllNomOzonVisible(checked) {
        var items = ff2NomOzonState.items || [];
        items.forEach(function(item) {
            if (checked) {
                ff2NomOzonState.selected.add(item.id);
            } else {
                ff2NomOzonState.selected.delete(item.id);
            }
        });
        ff2RenderNomOzonTable();
        ff2UpdateNomOzonSelectionControls();
    }

    /**
     * Обновить контролы выбора Ozon (счётчик, кнопка)
     */
    function ff2UpdateNomOzonSelectionControls() {
        var count = ff2NomOzonState.selected.size;
        if (ff2NomOzonElements.count) {
            ff2NomOzonElements.count.textContent = 'Выбрано: ' + count;
        }
        if (ff2NomOzonElements.applyBtn) {
            ff2NomOzonElements.applyBtn.disabled = count === 0;
        }
        // Обновляем selectAll checkbox
        if (ff2NomOzonElements.selectAll) {
            var items = ff2NomOzonState.items || [];
            var allSelected = items.length > 0 && items.every(function(it) {
                return ff2NomOzonState.selected.has(it.id);
            });
            ff2NomOzonElements.selectAll.checked = allSelected;
        }
    }

    /**
     * Применить выбранные строки номенклатуры Ozon к заявке
     */
    function ff2ApplySelectedNomenclatureOzon() {
        var ids = Array.from(ff2NomOzonState.selected);
        if (!ids.length) {
            alert('Выберите хотя бы одну строку номенклатуры');
            return;
        }

        var csrfToken = document.querySelector('meta[name="csrf-token"]');
        if (!csrfToken) {
            alert('CSRF токен отсутствует, перезагрузите страницу');
            return;
        }

        if (ff2NomOzonElements.applyBtn) {
            ff2NomOzonElements.applyBtn.disabled = true;
        }

        fetch('/api/ff/briefs/ozon/nomenclature-items', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'X-CSRF-Token': csrfToken.getAttribute('content'),
                'X-Requested-With': 'XMLHttpRequest'
            },
            credentials: 'same-origin',
            body: JSON.stringify({ ids: ids })
        })
        .then(function(response) {
            return response.json().then(function(data) {
                if (!response.ok || !data.success) {
                    throw new Error(data.error || 'Не удалось получить строки номенклатуры Ozon');
                }
                return data;
            });
        })
        .then(function(data) {
            var items = Array.isArray(data.items) ? data.items : [];
            if (!items.length) {
                alert('Не удалось найти выбранные строки номенклатуры Ozon');
                return;
            }
            ff2ApplyNomenclatureOzonRows(items);
            ff2CloseNomenclatureOzonModal();
        })
        .catch(function(error) {
            alert(error.message || 'Не удалось добавить строки из номенклатуры Ozon');
        })
        .finally(function() {
            ff2UpdateNomOzonSelectionControls();
        });
    }

    /**
     * Добавить строки номенклатуры Ozon в таблицу Ozon
     */
    function ff2ApplyNomenclatureOzonRows(rows) {
        if (!Array.isArray(rows) || !rows.length) {
            alert('Не выбраны строки номенклатуры');
            return;
        }

        rows.forEach(function(row) {
            var newItem = {
                id: generateId(),
                photo: null,
                name: '',
                ean: '',
                article: '',
                brand: '',
                supplier: '',
                country: '',
                color: '',
                size: '',
                volume_l: '',
                qty: '',  // Оставляем пустым — пользователь заполнит
                distribution: null,
                kiz: false,
                notes: ''
            };

            // Используем ff2PopulateItemFromImportRow для маппинга
            // API возвращает данные в унифицированном формате (subject, seller_sku, ean, brand, volume_l)
            ff2PopulateItemFromImportRow(newItem, row);

            // Если есть photo_url — сохраняем как external
            if (row.photo_url) {
                newItem.photo = {
                    url: row.photo_url,
                    isExternal: true
                };
            }

            ff2State.ozonItems.push(newItem);
        });

        // Перерисовываем таблицу
        ff2RenderTable('ozon');
    }

    /**
     * Инициализация обработчиков модалки номенклатуры Ozon
     */
    function ff2InitNomenclatureOzonHandlers() {
        ff2InitNomOzonElements();

        // Кнопка открытия модалки Ozon
        var openBtnOzon = document.getElementById('ff2-btn-add-from-nomenclature-ozon');
        if (openBtnOzon) {
            // Удаляем старый обработчик (если был alert)
            openBtnOzon.replaceWith(openBtnOzon.cloneNode(true));
            openBtnOzon = document.getElementById('ff2-btn-add-from-nomenclature-ozon');
            openBtnOzon.addEventListener('click', function(event) {
                event.preventDefault();
                ff2OpenNomenclatureOzonModal();
            });
        }

        // Кнопки закрытия модалки
        document.addEventListener('click', function(event) {
            if (event.target.closest('[data-ff2-nom-ozon-close]')) {
                ff2CloseNomenclatureOzonModal();
            }
        });

        // Клик вне модалки
        if (ff2NomOzonElements.overlay) {
            ff2NomOzonElements.overlay.addEventListener('click', function(event) {
                if (event.target === ff2NomOzonElements.overlay) {
                    ff2CloseNomenclatureOzonModal();
                }
            });
        }

        // Кнопка "Обновить"
        if (ff2NomOzonElements.refreshBtn) {
            ff2NomOzonElements.refreshBtn.addEventListener('click', function() {
                ff2LoadNomenclatureOzonList(ff2NomOzonState.page || 1);
            });
        }

        // Кнопка "Добавить выбранные"
        if (ff2NomOzonElements.applyBtn) {
            ff2NomOzonElements.applyBtn.addEventListener('click', ff2ApplySelectedNomenclatureOzon);
        }

        // Select all checkbox
        if (ff2NomOzonElements.selectAll) {
            ff2NomOzonElements.selectAll.addEventListener('change', function() {
                ff2SelectAllNomOzonVisible(ff2NomOzonElements.selectAll.checked);
            });
        }

        // Чекбоксы в таблице (делегирование)
        if (ff2NomOzonElements.tableBody) {
            ff2NomOzonElements.tableBody.addEventListener('change', function(event) {
                var checkbox = event.target.closest('[data-nom-ozon-select]');
                if (checkbox) {
                    ff2ToggleNomOzonSelection(checkbox.value, checkbox.checked);
                }
            });
        }

        // Пагинация
        if (ff2NomOzonElements.prevBtn) {
            ff2NomOzonElements.prevBtn.addEventListener('click', function() {
                var prev = (ff2NomOzonState.page || 1) - 1;
                if (prev >= 1) {
                    ff2LoadNomenclatureOzonList(prev);
                }
            });
        }
        if (ff2NomOzonElements.nextBtn) {
            ff2NomOzonElements.nextBtn.addEventListener('click', function() {
                var next = (ff2NomOzonState.page || 1) + 1;
                if (next <= ff2NomOzonState.pages) {
                    ff2LoadNomenclatureOzonList(next);
                }
            });
        }

        // Форма поиска Ozon
        if (ff2NomOzonElements.searchForm) {
            ff2NomOzonElements.searchForm.addEventListener('submit', function(event) {
                event.preventDefault();
                var query = (ff2NomOzonElements.searchInput ? ff2NomOzonElements.searchInput.value : '').trim();
                ff2NomOzonState.search = query;
                // Показываем/скрываем кнопку "Сбросить"
                if (ff2NomOzonElements.searchReset) {
                    ff2NomOzonElements.searchReset.hidden = !query;
                }
                ff2LoadNomenclatureOzonList(1);
            });
        }

        // Кнопка "Сбросить" поиск Ozon
        if (ff2NomOzonElements.searchReset) {
            ff2NomOzonElements.searchReset.addEventListener('click', function() {
                ff2NomOzonState.search = '';
                if (ff2NomOzonElements.searchInput) {
                    ff2NomOzonElements.searchInput.value = '';
                }
                ff2NomOzonElements.searchReset.hidden = true;
                ff2LoadNomenclatureOzonList(1);
            });
        }

        // Закрытие по Escape
        document.addEventListener('keydown', function(event) {
            if (event.key === 'Escape' && ff2NomOzonElements.overlay && ff2NomOzonElements.overlay.classList.contains('active')) {
                ff2CloseNomenclatureOzonModal();
            }
        });
    }

    // ========================================
    // МОДАЛКА ПРЕДЫДУЩИХ ЗАЯВОК (WB)
    // ========================================

    var ff2PrevState = {
        loading: false,
        briefs: [],
        total: 0,
        error: '',
        selectedBriefId: null,
        items: [],
        itemsLoading: false,
        itemsError: '',
        selected: new Set(),
        targetMarketplace: 'wb'
    };

    var ff2PrevElements = {
        overlay: null,
        list: null,
        listMeta: null,
        refreshBtn: null,
        itemsTitle: null,
        tableBody: null,
        error: null,
        selectAll: null,
        count: null,
        applyBtn: null
    };

    function ff2InitPrevElements() {
        ff2PrevElements.overlay = document.getElementById('ff2-prev-overlay');
        ff2PrevElements.list = document.getElementById('ff2-prev-list');
        ff2PrevElements.listMeta = document.getElementById('ff2-prev-list-meta');
        ff2PrevElements.refreshBtn = document.getElementById('ff2-prev-refresh');
        ff2PrevElements.itemsTitle = document.getElementById('ff2-prev-items-title');
        ff2PrevElements.tableBody = document.getElementById('ff2-prev-body');
        ff2PrevElements.error = document.getElementById('ff2-prev-error');
        ff2PrevElements.selectAll = document.getElementById('ff2-prev-select-all');
        ff2PrevElements.count = document.getElementById('ff2-prev-count');
        ff2PrevElements.applyBtn = document.getElementById('ff2-prev-apply');
    }

    function ff2OpenPreviousModal(targetMarketplace) {
        if (!ff2PrevElements.overlay) {
            ff2InitPrevElements();
        }
        ff2PrevState.targetMarketplace = targetMarketplace || 'wb';
        if (ff2PrevElements.overlay) {
            ff2PrevElements.overlay.classList.add('active');
            document.body.classList.add('ff2-modal-open');
        }
        ff2PrevState.selected.clear();
        ff2UpdatePrevSelectionControls();
        if (!ff2PrevState.briefs.length && !ff2PrevState.loading) {
            ff2LoadPreviousBriefs();
        }
    }

    function ff2ClosePreviousModal() {
        if (ff2PrevElements.overlay) {
            ff2PrevElements.overlay.classList.remove('active');
            document.body.classList.remove('ff2-modal-open');
        }
    }

    function ff2LoadPreviousBriefs() {
        if (ff2PrevState.loading) return;

        ff2PrevState.loading = true;
        ff2PrevState.error = '';
        ff2RenderPrevBriefsList();

        var url = '/ff/api/briefs/history?limit=30';

        fetch(url, {
            credentials: 'same-origin',
            headers: { 'X-Requested-With': 'XMLHttpRequest' }
        })
        .then(function(response) {
            return response.json().then(function(data) {
                if (!response.ok) {
                    throw new Error(data.error || 'Не удалось загрузить заявки');
                }
                return data;
            });
        })
        .then(function(data) {
            ff2PrevState.briefs = Array.isArray(data.briefs) ? data.briefs : [];
            ff2PrevState.total = Number(data.total) || ff2PrevState.briefs.length;
            ff2PrevState.loading = false;
            ff2RenderPrevBriefsList();
        })
        .catch(function(error) {
            ff2PrevState.error = error.message || 'Ошибка загрузки заявок';
            ff2PrevState.briefs = [];
            ff2PrevState.loading = false;
            ff2RenderPrevBriefsList();
        });
    }

    function ff2RenderPrevBriefsList() {
        if (!ff2PrevElements.list) return;

        if (ff2PrevState.loading) {
            ff2PrevElements.list.innerHTML = '<div class="ff2-prev-empty">Загружаем заявки…</div>';
        } else if (ff2PrevState.error) {
            ff2PrevElements.list.innerHTML = '<div class="ff2-prev-empty">' + escapeHtml(ff2PrevState.error) + '</div>';
        } else if (!ff2PrevState.briefs.length) {
            ff2PrevElements.list.innerHTML = '<div class="ff2-prev-empty">У вас пока нет заявок для копирования.</div>';
        } else {
            var html = ff2PrevState.briefs.map(function(brief) {
                var isActive = ff2PrevState.selectedBriefId === brief.id;
                var classes = 'ff2-prev-brief-btn' + (isActive ? ' ff2-prev-brief-btn--active' : '');
                var title = brief.title || ('Заявка #' + brief.id);
                var meta = [];
                if (brief.planned_ship_date) {
                    meta.push(brief.planned_ship_date.substring(0, 10));
                } else if (brief.created_at) {
                    meta.push(brief.created_at.substring(0, 10));
                }
                if (typeof brief.items_count !== 'undefined') {
                    meta.push(brief.items_count + ' поз.');
                }
                if (brief.status) {
                    meta.push(brief.status);
                }
                // Бейдж маркетплейса
                var badgeHtml = '';
                var mp = (brief.marketplace || '').toLowerCase();
                if (mp === 'wb') {
                    badgeHtml = '<span class="ff2-prev-brief-badge ff2-prev-brief-badge--wb">WB</span>';
                } else if (mp === 'ozon') {
                    badgeHtml = '<span class="ff2-prev-brief-badge ff2-prev-brief-badge--ozon">OZON</span>';
                }
                return '<button type="button" class="' + classes + '" data-prev-brief="' + brief.id + '">' +
                    '<div class="ff2-prev-brief-btn__title">' + badgeHtml + escapeHtml(title) + '</div>' +
                    (meta.length ? '<div class="ff2-prev-brief-btn__meta">' + escapeHtml(meta.join(' · ')) + '</div>' : '') +
                    '</button>';
            }).join('');
            ff2PrevElements.list.innerHTML = html;
        }

        if (ff2PrevElements.listMeta) {
            if (ff2PrevState.loading) {
                ff2PrevElements.listMeta.textContent = 'Загружаем список заявок…';
            } else if (ff2PrevState.briefs.length) {
                ff2PrevElements.listMeta.textContent = 'Найдено ' + ff2PrevState.total + ' заявок. Выберите одну.';
            } else {
                ff2PrevElements.listMeta.textContent = ff2PrevState.error || 'Нет заявок для копирования.';
            }
        }
    }

    function ff2SelectPreviousBrief(briefId) {
        if (ff2PrevState.selectedBriefId === briefId) return;

        ff2PrevState.selectedBriefId = briefId;
        ff2PrevState.items = [];
        ff2PrevState.selected.clear();
        ff2PrevState.itemsError = '';
        ff2RenderPrevBriefsList();
        ff2RenderPrevItems();
        ff2UpdatePrevSelectionControls();

        if (briefId) {
            ff2LoadPreviousItems(briefId);
        }
    }

    function ff2LoadPreviousItems(briefId) {
        if (!briefId || ff2PrevState.itemsLoading) return;

        ff2PrevState.itemsLoading = true;
        ff2PrevState.itemsError = '';
        ff2RenderPrevItems();

        var url = '/ff/api/briefs/' + briefId + '/copy-items';

        fetch(url, {
            credentials: 'same-origin',
            headers: { 'X-Requested-With': 'XMLHttpRequest' }
        })
        .then(function(response) {
            return response.json().then(function(data) {
                if (!response.ok) {
                    throw new Error(data.error || 'Не удалось загрузить позиции заявки');
                }
                return data;
            });
        })
        .then(function(data) {
            ff2PrevState.items = Array.isArray(data.items) ? data.items : [];
            ff2PrevState.itemsLoading = false;
            ff2RenderPrevItems();
            ff2UpdatePrevSelectionControls();
            if (ff2PrevElements.itemsTitle) {
                var brief = ff2PrevState.briefs.find(function(b) { return b.id === briefId; });
                ff2PrevElements.itemsTitle.textContent = brief ? (brief.title || 'Заявка #' + brief.id) : 'Позиции заявки';
            }
        })
        .catch(function(error) {
            ff2PrevState.itemsError = error.message || 'Ошибка загрузки позиций';
            ff2PrevState.items = [];
            ff2PrevState.itemsLoading = false;
            ff2RenderPrevItems();
        });
    }

    function ff2RenderPrevItems() {
        if (!ff2PrevElements.tableBody) return;

        var colCount = 8;

        if (ff2PrevElements.error) {
            if (ff2PrevState.itemsError) {
                ff2PrevElements.error.textContent = ff2PrevState.itemsError;
                ff2PrevElements.error.removeAttribute('hidden');
            } else {
                ff2PrevElements.error.setAttribute('hidden', '');
            }
        }

        if (!ff2PrevState.selectedBriefId) {
            ff2PrevElements.tableBody.innerHTML = '<tr><td colspan="' + colCount + '" class="table-empty">Выберите заявку слева, чтобы увидеть её позиции.</td></tr>';
            if (ff2PrevElements.selectAll) ff2PrevElements.selectAll.disabled = true;
            return;
        }

        if (ff2PrevState.itemsLoading) {
            ff2PrevElements.tableBody.innerHTML = '<tr><td colspan="' + colCount + '" class="table-empty">Загружаем позиции…</td></tr>';
            if (ff2PrevElements.selectAll) ff2PrevElements.selectAll.disabled = true;
            return;
        }

        if (!ff2PrevState.items.length) {
            ff2PrevElements.tableBody.innerHTML = '<tr><td colspan="' + colCount + '" class="table-empty">В этой заявке нет позиций.</td></tr>';
            if (ff2PrevElements.selectAll) ff2PrevElements.selectAll.disabled = true;
            return;
        }

        if (ff2PrevElements.selectAll) ff2PrevElements.selectAll.disabled = false;

        var rowsHtml = ff2PrevState.items.map(function(item) {
            var itemId = item.id;
            var checked = ff2PrevState.selected.has(itemId) ? 'checked' : '';
            var photoHtml = item.photo_path
                ? '<img src="/ff/items/' + itemId + '/photo" class="ff2-nom-photo-thumb" alt="Фото">'
                : (item.external_photo_url
                    ? '<img src="' + escapeHtml(item.external_photo_url) + '" class="ff2-nom-photo-thumb" alt="Фото">'
                    : '<span class="ff2-nom-no-photo">—</span>');

            return '<tr data-id="' + itemId + '">' +
                '<td class="col-select"><input type="checkbox" data-prev-select value="' + itemId + '" ' + checked + '></td>' +
                '<td class="col-photo">' + photoHtml + '</td>' +
                '<td>' + escapeHtml(item.name || '—') + '</td>' +
                '<td>' + escapeHtml(item.article || '—') + '</td>' +
                '<td>' + escapeHtml(item.ean || '—') + '</td>' +
                '<td>' + escapeHtml(item.brand || '—') + '</td>' +
                '<td>' + escapeHtml(item.size || '—') + '</td>' +
                '<td>' + escapeHtml(item.qty || '—') + '</td>' +
                '</tr>';
        }).join('');

        ff2PrevElements.tableBody.innerHTML = rowsHtml;
    }

    function ff2TogglePrevSelection(id, checked) {
        if (!id) return;
        var numericId = Number(id) || id;
        if (checked) {
            ff2PrevState.selected.add(numericId);
        } else {
            ff2PrevState.selected.delete(numericId);
        }
        ff2UpdatePrevSelectionControls();
    }

    function ff2SelectAllPrevVisible(checked) {
        ff2PrevState.items.forEach(function(item) {
            if (checked) {
                ff2PrevState.selected.add(item.id);
            } else {
                ff2PrevState.selected.delete(item.id);
            }
        });
        ff2RenderPrevItems();
        ff2UpdatePrevSelectionControls();
    }

    function ff2UpdatePrevSelectionControls() {
        var count = ff2PrevState.selected.size;
        if (ff2PrevElements.count) {
            ff2PrevElements.count.textContent = 'Выбрано: ' + count;
        }
        if (ff2PrevElements.applyBtn) {
            ff2PrevElements.applyBtn.disabled = count === 0;
        }
        if (ff2PrevElements.selectAll) {
            var items = ff2PrevState.items || [];
            var allSelected = items.length > 0 && items.every(function(it) {
                return ff2PrevState.selected.has(it.id);
            });
            ff2PrevElements.selectAll.checked = allSelected;
        }
    }

    function ff2ApplyPreviousSelection() {
        var ids = Array.from(ff2PrevState.selected);
        if (!ids.length) {
            alert('Выберите хотя бы одну позицию');
            return;
        }

        var selectedItems = ff2PrevState.items.filter(function(item) {
            return ff2PrevState.selected.has(item.id);
        });

        if (!selectedItems.length) {
            alert('Не найдены выбранные позиции');
            return;
        }

        var target = ff2PrevState.targetMarketplace === 'ozon' ? 'ozon' : 'wb';
        var targetArray = target === 'ozon' ? ff2State.ozonItems : ff2State.wbItems;

        selectedItems.forEach(function(item) {
            var newItem = {
                id: generateId(),
                photo: null,
                name: '',
                ean: '',
                article: '',
                brand: '',
                supplier: '',
                country: '',
                color: '',
                size: '',
                volume_l: '',
                qty: '',  // Оставляем пустым — пользователь заполнит
                distribution: null,
                kiz: false,
                notes: ''
            };

            // Маппинг полей из предыдущей заявки
            newItem.name = (item.name || '').trim();
            newItem.ean = (item.ean || '').trim();
            newItem.article = (item.article || '').trim();
            newItem.brand = (item.brand || '').trim();
            newItem.supplier = (item.supplier || '').trim();
            newItem.country = (item.country || '').trim();
            newItem.color = (item.color || '').trim();
            newItem.size = (item.size || '').trim();

            // Объём
            if (item.volume_l) {
                var vol = item.volume_l;
                if (typeof vol === 'number') {
                    newItem.volume_l = vol.toString().replace('.', ',');
                } else {
                    newItem.volume_l = String(vol).replace('.', ',');
                }
            }

            // Фото — сохраняем source_photo_item_id для копирования на backend
            if (item.photo_path) {
                newItem.photo = {
                    url: '/ff/items/' + item.id + '/photo',
                    isExternal: true
                };
                newItem.source_photo_item_id = item.id;  // ID оригинального item для копирования фото
            } else if (item.external_photo_url) {
                newItem.photo = {
                    url: item.external_photo_url,
                    isExternal: true
                };
                newItem.external_photo_url = item.external_photo_url;
            }

            targetArray.push(newItem);
        });

        ff2RenderTable(target);
        ff2ClosePreviousModal();
        ff2PrevState.selected.clear();
        ff2UpdatePrevSelectionControls();
    }

    function ff2InitPreviousHandlers() {
        ff2InitPrevElements();

        // Кнопка открытия модалки
        var openBtn = document.getElementById('ff2-btn-add-from-previous');
        if (openBtn) {
            openBtn.addEventListener('click', function(event) {
                event.preventDefault();
                ff2OpenPreviousModal('wb');
            });
        }

        // Кнопка для Ozon
        var openBtnOzon = document.getElementById('ff2-btn-add-from-previous-ozon');
        if (openBtnOzon) {
            openBtnOzon.addEventListener('click', function(event) {
                event.preventDefault();
                ff2OpenPreviousModal('ozon');
            });
        }

        // Кнопки закрытия
        document.addEventListener('click', function(event) {
            if (event.target.closest('[data-ff2-prev-close]')) {
                ff2ClosePreviousModal();
            }
        });

        // Клик вне модалки
        if (ff2PrevElements.overlay) {
            ff2PrevElements.overlay.addEventListener('click', function(event) {
                if (event.target === ff2PrevElements.overlay) {
                    ff2ClosePreviousModal();
                }
            });
        }

        // Кнопка Обновить
        if (ff2PrevElements.refreshBtn) {
            ff2PrevElements.refreshBtn.addEventListener('click', function() {
                ff2PrevState.briefs = [];
                ff2LoadPreviousBriefs();
            });
        }

        // Клик по заявке в списке
        if (ff2PrevElements.list) {
            ff2PrevElements.list.addEventListener('click', function(event) {
                var btn = event.target.closest('[data-prev-brief]');
                if (btn) {
                    var briefId = Number(btn.getAttribute('data-prev-brief'));
                    ff2SelectPreviousBrief(briefId);
                }
            });
        }

        // Кнопка Добавить выбранные
        if (ff2PrevElements.applyBtn) {
            ff2PrevElements.applyBtn.addEventListener('click', ff2ApplyPreviousSelection);
        }

        // Select all checkbox
        if (ff2PrevElements.selectAll) {
            ff2PrevElements.selectAll.addEventListener('change', function() {
                ff2SelectAllPrevVisible(ff2PrevElements.selectAll.checked);
            });
        }

        // Чекбоксы в таблице (делегирование)
        if (ff2PrevElements.tableBody) {
            ff2PrevElements.tableBody.addEventListener('change', function(event) {
                var checkbox = event.target.closest('[data-prev-select]');
                if (checkbox) {
                    ff2TogglePrevSelection(checkbox.value, checkbox.checked);
                }
            });
        }

        // Закрытие по Escape
        document.addEventListener('keydown', function(event) {
            if (event.key === 'Escape' && ff2PrevElements.overlay && ff2PrevElements.overlay.classList.contains('active')) {
                ff2ClosePreviousModal();
            }
        });
    }

    // ========================================
    // ДОБАВЛЕНИЕ ИЗ ОСТАТКОВ СКЛАДА
    // ========================================

    var ff2StockState = {
        items: [],
        loading: false,
        error: '',
        selected: new Map(),
        total: 0,
        search: '',
        initialized: false,
        limit: 100,
        offset: 0,
        targetMarketplace: 'wb',
        filters: {}
    };

    var ff2StockElements = {
        overlay: null,
        tableBody: null,
        meta: null,
        error: null,
        searchInput: null,
        searchBtn: null,
        resetBtn: null,
        applyBtn: null,
        countSpan: null,
        headerSelectAll: null
    };

    function ff2InitStockElements() {
        ff2StockElements.overlay = document.getElementById('ff2-stock-overlay');
        ff2StockElements.tableBody = document.getElementById('ff2-stock-body');
        ff2StockElements.meta = document.getElementById('ff2-stock-meta');
        ff2StockElements.error = document.getElementById('ff2-stock-error');
        ff2StockElements.searchInput = document.getElementById('ff2-stock-search');
        ff2StockElements.searchBtn = document.getElementById('ff2-stock-search-btn');
        ff2StockElements.resetBtn = document.getElementById('ff2-stock-reset');
        ff2StockElements.applyBtn = document.getElementById('ff2-stock-apply');
        ff2StockElements.countSpan = document.getElementById('ff2-stock-count');
        ff2StockElements.headerSelectAll = document.getElementById('ff2-stock-header-select-all');
    }

    function ff2OpenStockModal(targetMarketplace) {
        ff2DebugLog('stock', 'Открытие модалки остатков для ' + targetMarketplace);
        if (!ff2StockElements.overlay) {
            ff2InitStockElements();
        }
        ff2StockState.targetMarketplace = targetMarketplace || 'wb';
        ff2StockState.selected.clear();
        ff2StockElements.overlay.classList.add('active');
        document.body.classList.add('ff2-modal-open');

        if (!ff2StockState.initialized) {
            ff2StockState.initialized = true;
            ff2LoadStockList();
        } else {
            ff2RenderStockTable();
        }
        if (ff2StockElements.searchInput) {
            ff2StockElements.searchInput.value = ff2StockState.search || '';
            ff2StockElements.searchInput.focus({ preventScroll: true });
        }
    }

    function ff2CloseStockModal() {
        if (ff2StockElements.overlay) {
            ff2StockElements.overlay.classList.remove('active');
            document.body.classList.remove('ff2-modal-open');
        }
    }

    function ff2LoadStockList() {
        if (ff2StockState.loading) return;

        ff2DebugLog('stock', 'Загрузка остатков, search=' + ff2StockState.search);
        ff2StockState.loading = true;
        ff2StockState.error = '';
        ff2RenderStockTable();

        var params = new URLSearchParams();
        params.set('limit', ff2StockState.limit);
        params.set('offset', ff2StockState.offset);
        if (ff2StockState.search) {
            params.set('sku', ff2StockState.search);
        }

        fetch('/ff/api/real-stock?' + params.toString(), {
            headers: { 'X-Requested-With': 'XMLHttpRequest' }
        })
        .then(function(response) {
            if (!response.ok) {
                throw new Error('Не удалось загрузить остатки');
            }
            return response.json();
        })
        .then(function(data) {
            ff2DebugLog('stock', 'Загружено остатков: ' + (data.items ? data.items.length : 0));
            var rawItems = Array.isArray(data.items) ? data.items : [];
            ff2StockState.items = rawItems.map(function(entry, index) {
                return ff2NormalizeStockItem(entry, index);
            });
            ff2StockState.total = Number(data.total || rawItems.length || 0);
            ff2ReconcileStockSelection();
        })
        .catch(function(error) {
            ff2DebugLog('stock', 'Ошибка загрузки: ' + error.message);
            ff2StockState.items = [];
            ff2StockState.error = error.message || 'Ошибка загрузки остатков';
        })
        .finally(function() {
            ff2StockState.loading = false;
            ff2RenderStockTable();
        });
    }

    function ff2NormalizeStockItem(raw, index) {
        var supplyId = raw.supply_id || raw.brief_id || '';
        var supplyLabel = raw.supply_label || (supplyId ? ('Поставка #' + supplyId) : '');
        var sku = raw.sku || '';
        var ean = raw.ean || '';
        var warehouse = raw.warehouse_name || '';
        var key = [supplyId || 'supply', sku || ean || ('row-' + index), warehouse || ''].join(':');
        return {
            key: key,
            supply_id: supplyId,
            supply_label: supplyLabel,
            sku: sku,
            ean: ean,
            title: raw.title || '',
            accepted_good: Number(raw.accepted_good || 0),
            packed_qty: Number(raw.packed_qty || 0),
            available: Math.max(0, Number(raw.available || 0)),
            repairable_defect_qty: Number(raw.repairable_defect_qty || 0),
            nonrepairable_defect_qty: Number(raw.nonrepairable_defect_qty || 0),
            anonymous_qty: Number(raw.anonymous_qty || 0),
            photo_url: raw.photo_url || '',
            warehouse_name: warehouse
        };
    }

    function ff2ReconcileStockSelection() {
        var availableItems = new Map();
        ff2StockState.items.forEach(function(item) {
            availableItems.set(item.key, item);
        });
        var updated = new Map();
        ff2StockState.selected.forEach(function(entry, key) {
            var item = availableItems.get(key);
            if (item) {
                entry.item = item;
                ff2NormalizeStockSelectionEntry(entry);
                updated.set(key, entry);
            }
        });
        ff2StockState.selected = updated;
    }

    function ff2NormalizeStockSelectionEntry(entry) {
        if (!entry || !entry.item) return;
        var available = entry.item.available || 0;
        if (available <= 0) {
            entry.error = 'Нет доступного остатка';
            return;
        }
        var qty = entry.qty || 0;
        if (qty <= 0) {
            entry.qty = 1;
            entry.error = '';
        } else if (qty > available) {
            entry.error = 'Превышает доступное (' + available + ')';
        } else {
            entry.error = '';
        }
    }

    function ff2GetStockFieldValue(item, field) {
        switch (field) {
            case 'title':
                return item.title || item.sku || '';
            case 'ean':
                return item.ean || '';
            case 'warehouse_name':
                return item.warehouse_name || '';
            case 'supply_label':
                return item.supply_label || '';
            case 'accepted_good':
                return item.accepted_good;
            case 'packed_qty':
                return item.packed_qty;
            case 'available':
                return item.available;
            default:
                return '';
        }
    }

    function ff2GetStockUniqueValues(field) {
        var values = new Set();
        ff2StockState.items.forEach(function(item) {
            var val = ff2GetStockFieldValue(item, field);
            var asString = (val === null || typeof val === 'undefined') ? '' : String(val);
            if (asString) {
                values.add(asString);
            }
        });
        return Array.from(values).sort();
    }

    function ff2GetFilteredStockItems() {
        var items = ff2StockState.items.slice();
        var filters = ff2StockState.filters || {};
        var activeFields = Object.keys(filters).filter(function(key) {
            var set = filters[key];
            return set && set.size;
        });
        if (!activeFields.length) {
            return items;
        }
        return items.filter(function(item) {
            return activeFields.every(function(key) {
                var allowed = filters[key];
                if (!allowed || !allowed.size) return true;
                if (!(allowed instanceof Set)) {
                    allowed = new Set(Array.isArray(allowed) ? allowed.map(String) : [String(allowed)]);
                }
                var value = ff2GetStockFieldValue(item, key);
                var asString = (value === null || typeof value === 'undefined') ? '' : String(value);
                return allowed.has(asString);
            });
        });
    }

    function ff2SyncStockHeaderCheckbox(filteredItems) {
        if (!ff2StockElements.headerSelectAll) return;
        var items = Array.isArray(filteredItems) ? filteredItems : ff2GetFilteredStockItems();
        var selectable = items.filter(function(item) { return item.available > 0; });
        if (!selectable.length) {
            ff2StockElements.headerSelectAll.checked = false;
            ff2StockElements.headerSelectAll.indeterminate = false;
            return;
        }
        var selectedCount = selectable.reduce(function(acc, item) {
            return acc + (ff2StockState.selected.has(item.key) ? 1 : 0);
        }, 0);
        ff2StockElements.headerSelectAll.checked = selectedCount > 0 && selectedCount === selectable.length;
        ff2StockElements.headerSelectAll.indeterminate = selectedCount > 0 && selectedCount < selectable.length;
    }

    function ff2RenderStockTable() {
        ff2RenderStockMeta();
        ff2RenderStockRows();
        ff2UpdateStockSelectionControls();
    }

    function ff2RenderStockMeta() {
        if (!ff2StockElements.meta) return;
        if (ff2StockState.loading) {
            ff2StockElements.meta.textContent = 'Загружаем остатки…';
        } else if (ff2StockState.items.length) {
            var filteredCount = ff2GetFilteredStockItems().length;
            if (filteredCount !== ff2StockState.total) {
                ff2StockElements.meta.textContent = 'Отображается: ' + filteredCount + ' из ' + ff2StockState.total + ' позиций';
            } else {
                ff2StockElements.meta.textContent = 'Найдено ' + ff2StockState.total + ' позиций';
            }
        } else {
            ff2StockElements.meta.textContent = ff2StockState.error || 'Остатков не найдено';
        }
        if (ff2StockElements.error) {
            ff2StockElements.error.textContent = ff2StockState.error || '';
        }
        if (ff2StockElements.resetBtn) {
            ff2StockElements.resetBtn.hidden = !ff2StockState.search;
        }
    }

    function ff2RenderStockRows() {
        if (!ff2StockElements.tableBody) return;

        if (ff2StockState.loading) {
            ff2StockElements.tableBody.innerHTML = '<tr><td colspan="10" class="ff2-nom-empty">Загружаем остатки…</td></tr>';
            ff2SyncStockHeaderCheckbox([]);
            return;
        }
        if (ff2StockState.error) {
            ff2StockElements.tableBody.innerHTML = '<tr><td colspan="10" class="ff2-nom-empty">' + escapeHtml(ff2StockState.error) + '</td></tr>';
            ff2SyncStockHeaderCheckbox([]);
            return;
        }
        if (!ff2StockState.items.length) {
            ff2StockElements.tableBody.innerHTML = '<tr><td colspan="10" class="ff2-nom-empty">Остатков не найдено</td></tr>';
            ff2SyncStockHeaderCheckbox([]);
            return;
        }

        var filteredItems = ff2GetFilteredStockItems();
        if (!filteredItems.length) {
            ff2StockElements.tableBody.innerHTML = '<tr><td colspan="10" class="ff2-nom-empty">Нет позиций по фильтру</td></tr>';
            ff2SyncStockHeaderCheckbox([]);
            return;
        }

        var rowsHtml = filteredItems.map(function(item) {
            return ff2BuildStockRow(item);
        }).join('');
        ff2StockElements.tableBody.innerHTML = rowsHtml;
        ff2SyncStockHeaderCheckbox(filteredItems);
    }

    function ff2BuildStockRow(item) {
        var selection = ff2StockState.selected.get(item.key);
        var checked = !!selection;
        var notAvailable = item.available <= 0;
        var qtyValue = selection ? selection.qty : 1;
        var note = notAvailable ? 'Нет доступного остатка' : (selection && selection.error ? selection.error : '');

        var rowClasses = '';
        if (notAvailable) {
            rowClasses = 'ff2-stock-row-disabled';
        } else if (selection && selection.error) {
            rowClasses = 'ff2-stock-row-warning';
        }

        var photoHtml = item.photo_url
            ? '<div class="ff2-nom-photo"><img src="' + escapeHtml(item.photo_url) + '" alt=""></div>'
            : '<div class="ff2-nom-photo">—</div>';

        var supplyInfo = item.supply_label || (item.supply_id ? ('Поставка #' + item.supply_id) : '');

        return '<tr class="' + rowClasses + '" data-stock-key="' + escapeHtml(item.key) + '">' +
            '<td style="text-align:center;"><input type="checkbox" data-stock-select data-stock-key="' + escapeHtml(item.key) + '" ' + (checked ? 'checked' : '') + '></td>' +
            '<td>' + photoHtml + '</td>' +
            '<td><div class="ff2-nom-name">' + escapeHtml(item.title || item.sku || '—') + '</div><div class="ff2-nom-sku">' + escapeHtml(item.sku || '—') + (supplyInfo ? ' · ' + escapeHtml(supplyInfo) : '') + '</div></td>' +
            '<td>' + escapeHtml(item.ean || '—') + '</td>' +
            '<td>' + escapeHtml(item.warehouse_name || '—') + '</td>' +
            '<td>' + escapeHtml(supplyInfo || '—') + '</td>' +
            '<td style="text-align:right;">' + item.accepted_good + '</td>' +
            '<td style="text-align:right;">' + item.packed_qty + '</td>' +
            '<td style="text-align:right;">' + item.available + '</td>' +
            '<td>' +
                '<input type="number" min="1" step="1" class="ff2-stock-qty-input" data-stock-qty data-stock-key="' + escapeHtml(item.key) + '" value="' + (checked ? qtyValue : '') + '" ' + ((!checked || notAvailable) ? 'disabled' : '') + ' style="width:70px;padding:4px 6px;text-align:right;">' +
                (note ? '<div class="ff2-stock-qty-note" style="font-size:11px;color:#c00;margin-top:2px;">' + escapeHtml(note) + '</div>' : '') +
            '</td>' +
        '</tr>';
    }

    function ff2HandleStockSelect(key, checked) {
        if (!checked) {
            ff2StockState.selected.delete(key);
        } else {
            var item = ff2StockState.items.find(function(entry) { return entry.key === key; });
            if (!item || item.available <= 0) return;
            var entry = ff2StockState.selected.get(key) || { key: key, item: item, qty: 1, error: '' };
            ff2NormalizeStockSelectionEntry(entry);
            ff2StockState.selected.set(key, entry);
        }
        ff2RenderStockTable();
    }

    function ff2HandleStockQtyInput(key, value) {
        var entry = ff2StockState.selected.get(key);
        if (!entry) return;
        var qty = parseInt(value, 10);
        if (!Number.isFinite(qty) || qty < 1) {
            qty = 1;
        }
        entry.qty = qty;
        ff2NormalizeStockSelectionEntry(entry);
        ff2UpdateStockSelectionControls();
        // Update note in row
        var row = ff2StockElements.tableBody.querySelector('[data-stock-key="' + key + '"]');
        if (row) {
            var noteEl = row.querySelector('.ff2-stock-qty-note');
            if (noteEl) {
                noteEl.textContent = entry.error || '';
            }
            row.className = entry.error ? 'ff2-stock-row-warning' : '';
        }
    }

    function ff2UpdateStockSelectionControls() {
        var count = ff2StockState.selected.size;
        if (ff2StockElements.countSpan) {
            ff2StockElements.countSpan.textContent = 'Выбрано: ' + count;
        }
        if (ff2StockElements.applyBtn) {
            var entries = Array.from(ff2StockState.selected.values());
            var validEntries = entries.filter(function(e) {
                return e.item && e.qty && !e.error && e.qty <= e.item.available;
            });
            ff2StockElements.applyBtn.disabled = validEntries.length === 0 || ff2StockState.loading;
        }
    }

    function ff2SelectAllStockVisible(items) {
        var targetItems = Array.isArray(items) ? items : ff2GetFilteredStockItems();
        if (!targetItems.length) return;
        targetItems.forEach(function(item) {
            if (item.available > 0) {
                var entry = ff2StockState.selected.get(item.key) || { key: item.key, item: item, qty: 1, error: '' };
                ff2NormalizeStockSelectionEntry(entry);
                ff2StockState.selected.set(item.key, entry);
            }
        });
        ff2RenderStockTable();
    }

    function ff2ClearFilteredStockSelection(items) {
        var targetItems = Array.isArray(items) ? items : ff2GetFilteredStockItems();
        if (!targetItems.length) return;
        targetItems.forEach(function(item) {
            ff2StockState.selected.delete(item.key);
        });
        ff2RenderStockTable();
    }

    function ff2ClearAllStockSelection() {
        ff2StockState.selected.clear();
        ff2RenderStockTable();
    }

    function ff2ApplyStockSelection() {
        var entries = Array.from(ff2StockState.selected.values()).filter(function(entry) {
            return entry.item && entry.qty && !entry.error && entry.qty <= entry.item.available;
        });
        if (!entries.length) {
            alert('Выберите хотя бы одну позицию');
            return;
        }

        ff2DebugLog('stock', 'Применяем ' + entries.length + ' позиций из остатков в ' + ff2StockState.targetMarketplace);

        var targetArray = ff2StockState.targetMarketplace === 'ozon' ? ff2State.ozonItems : ff2State.wbItems;

        entries.forEach(function(entry) {
            var source = entry.item;
            var qty = Math.max(1, Math.min(entry.qty || 1, source.available || entry.qty || 1));
            var article = (source.sku || source.ean || ('SKU-' + Date.now())).trim() || ('SKU-' + Date.now());

            var newItem = {
                id: generateId(),
                photo: null,
                name: (source.title || article || 'Товар из остатка').trim() || 'Товар из остатка',
                ean: (source.ean || '').trim(),
                article: article,
                brand: '',
                supplier: '',
                country: '',
                color: '',
                size: '',
                volume_l: '',
                qty: qty,
                distribution: null,
                kiz: false,
                notes: source.supply_id ? ('Добавлено из остатка (поставка #' + source.supply_id + ')') : 'Добавлено из остатка'
            };

            // Фото
            if (source.photo_url) {
                newItem.photo = {
                    url: source.photo_url,
                    isExternal: true
                };
            }

            // Распределение по складам
            var warehouse = (source.warehouse_name || '').trim();
            if (warehouse && qty > 0) {
                newItem.distribution = {};
                newItem.distribution[warehouse] = qty;
            }

            targetArray.push(newItem);
        });

        ff2RenderTable(ff2StockState.targetMarketplace);
        ff2CloseStockModal();
        ff2StockState.selected.clear();
        ff2UpdateStockSelectionControls();
    }

    function ff2InitStockHandlers() {
        console.log('ff2InitStockHandlers: starting');
        ff2DebugLog('stock', 'init stock handlers', { activeTab: ff2State.activeTab });
        ff2InitStockElements();
        console.log('ff2InitStockHandlers: overlay =', ff2StockElements.overlay);

        // Кнопка открытия модалки (WB)
        var openBtnWb = document.getElementById('ff2-btn-add-from-stock');
        console.log('ff2InitStockHandlers: openBtnWb =', openBtnWb);
        if (openBtnWb) {
            ff2DebugLog('stock', 'WB open button handler attached');
            openBtnWb.addEventListener('click', function(event) {
                console.log('ff2: stock button WB clicked');
                ff2DebugLog('stock', 'ff2 stock WB clicked', {
                    activeTab: ff2State.activeTab,
                    marketplace: ff2GetHeaderState(ff2GetActiveScope()).marketplace
                });
                event.preventDefault();
                ff2OpenStockModal('wb');
            });
            console.log('ff2InitStockHandlers: WB handler attached OK');
        } else {
            console.error('ff2InitStockHandlers: WB button NOT FOUND!');
        }

        // Кнопка открытия модалки (Ozon)
        var openBtnOzon = document.getElementById('ff2-btn-add-from-stock-ozon');
        if (openBtnOzon) {
            ff2DebugLog('stock', 'OZON open button handler attached');
            openBtnOzon.addEventListener('click', function(event) {
                console.log('ff2: stock button OZON clicked');
                ff2DebugLog('stock', 'ff2 stock OZON clicked', {
                    activeTab: ff2State.activeTab,
                    marketplace: ff2GetHeaderState(ff2GetActiveScope()).marketplace
                });
                event.preventDefault();
                ff2OpenStockModal('ozon');
            });
            console.log('ff2InitStockHandlers: OZON handler attached OK');
        } else {
            console.error('ff2InitStockHandlers: OZON button NOT FOUND!');
        }

        // Кнопки закрытия
        document.querySelectorAll('[data-ff2-stock-close]').forEach(function(btn) {
            btn.addEventListener('click', ff2CloseStockModal);
        });

        // Закрытие по клику на overlay
        if (ff2StockElements.overlay) {
            ff2StockElements.overlay.addEventListener('click', function(event) {
                if (event.target === ff2StockElements.overlay) {
                    ff2CloseStockModal();
                }
            });
        }

        // Поиск
        if (ff2StockElements.searchBtn) {
            ff2StockElements.searchBtn.addEventListener('click', function() {
                ff2StockState.search = (ff2StockElements.searchInput.value || '').trim();
                ff2StockState.offset = 0;
                ff2LoadStockList();
            });
        }
        if (ff2StockElements.searchInput) {
            ff2StockElements.searchInput.addEventListener('keydown', function(event) {
                if (event.key === 'Enter') {
                    event.preventDefault();
                    ff2StockState.search = (ff2StockElements.searchInput.value || '').trim();
                    ff2StockState.offset = 0;
                    ff2LoadStockList();
                }
            });
        }

        // Сброс поиска
        if (ff2StockElements.resetBtn) {
            ff2StockElements.resetBtn.addEventListener('click', function() {
                ff2StockState.search = '';
                if (ff2StockElements.searchInput) {
                    ff2StockElements.searchInput.value = '';
                }
                ff2StockState.offset = 0;
                ff2LoadStockList();
            });
        }

        // Выбор в таблице (делегирование)
        if (ff2StockElements.tableBody) {
            ff2StockElements.tableBody.addEventListener('change', function(event) {
                var checkbox = event.target.closest('[data-stock-select]');
                if (checkbox) {
                    ff2HandleStockSelect(checkbox.getAttribute('data-stock-key'), checkbox.checked);
                }
            });
            ff2StockElements.tableBody.addEventListener('input', function(event) {
                var input = event.target.closest('[data-stock-qty]');
                if (input) {
                    ff2HandleStockQtyInput(input.getAttribute('data-stock-key'), input.value);
                }
            });
        }

        // Чекбокс в заголовке
        if (ff2StockElements.headerSelectAll) {
            ff2StockElements.headerSelectAll.addEventListener('change', function(event) {
                var filtered = ff2GetFilteredStockItems();
                if (event.target.checked) {
                    ff2SelectAllStockVisible(filtered);
                } else {
                    ff2ClearFilteredStockSelection(filtered);
                }
            });
        }

        // Применить
        if (ff2StockElements.applyBtn) {
            ff2StockElements.applyBtn.addEventListener('click', ff2ApplyStockSelection);
        }

        // Закрытие по Escape
        document.addEventListener('keydown', function(event) {
            if (event.key === 'Escape' && ff2StockElements.overlay && ff2StockElements.overlay.classList.contains('active')) {
                ff2CloseStockModal();
            }
        });
    }

    // ========================================
    // ЗАПУСК
    // ========================================

    document.addEventListener('DOMContentLoaded', function() {
        console.log('ff_brief_form_v2: initializing...');

        // Инициализируем обработчики таблицы
        ff2InitTableInteractions();

        // Инициализируем импорт Excel WB
        ff2InitImportHandlers();

        // Инициализируем модалку распределения по складам
        ff2InitDistributionHandlers();

        // Инициализируем модалку номенклатуры WB
        ff2InitNomenclatureHandlers();

        // Инициализируем модалку номенклатуры Ozon
        ff2InitNomenclatureOzonHandlers();

        // Инициализируем модалку предыдущих заявок
        ff2InitPreviousHandlers();

        // Перенос общих кнопок в активный таб
        ff2AttachCommonActions(ff2State.activeTab || 'wb');

        // Инициализируем модалку остатков склада
        ff2InitStockHandlers();

        // Инициализируем кнопки формы (сохранить/отправить)
        ff2InitFormButtons();

        // Первичный рендер пустых таблиц
        ff2RenderTable('wb');
        ff2RenderTable('ozon');

        // Если открыта существующая заявка — загрузим актуальные строки из API для активного таба
        var initialScope = ff2GetActiveScope();
        var initialBriefId = ff2GetBriefIdForScope(initialScope);
        if (initialBriefId) {
            ff2RefreshItemsFromServer(initialBriefId, [], initialScope).catch(function(err) {
                console.error('ff2: не удалось загрузить строки заявки', err);
            });
        }

        console.log('ff_brief_form_v2: ready. Use ff2FillDemoItems("wb") to load demo data.');
    });

})();
