(function () {
    'use strict';

    const supply = window.ffSupplyDetail;
    if (!supply) {
        return;
    }

    const root = document.querySelector('[data-pack-page]');
    if (!root) {
        return;
    }

    const supplyId = supply.id || supply.supply_number || 'default';
    const API_BASE = `/admin/ff/api/supplies/${supplyId}`;
    const CSRF_HEADER = { 'X-CSRF-Token': (window.csrfToken || '') };

    const EXPORT_FIELDS = [
        { id: 'box_code', label: 'Идентификатор короба', default: true },
        { id: 'ean', label: 'Штрихкод товара', default: true },
        { id: 'quantity', label: 'Количество', default: true },
        { id: 'time', label: 'Время скана', default: false },
        { id: 'box_status', label: 'Статус короба', default: false },
        { id: 'kiz', label: 'КИЗ / DataMatrix', default: false },
        { id: 'article', label: 'Артикул продавца', default: false },
        { id: 'nm_id', label: 'NM ID', default: false },
        { id: 'name', label: 'Наименование', default: false },
        { id: 'brand', label: 'Бренд', default: false },
        { id: 'subject', label: 'Предмет', default: false },
        { id: 'parameters', label: 'Параметры', default: false },
        { id: 'status', label: 'Статус строки', default: false },
        { id: 'source', label: 'Источник', default: false },
        { id: 'operator', label: 'Оператор', default: false },
        { id: 'comment', label: 'Комментарий', default: false },
        { id: 'supply_number', label: 'Номер поставки', default: false },
    ];
    const EXPORT_FORMATS = [
        { id: 'xlsx', label: 'Excel', hint: 'редактируемый файл' },
        { id: 'pdf',  label: 'PDF',   hint: 'для печати' },
        { id: 'html', label: 'HTML',  hint: 'для просмотра' },
        { id: 'wb',   label: 'WB',    hint: 'фиксированный файл для WB' },
    ];
    const WB_FIXED_COLUMNS = ['Баркод товара', 'Кол-во товаров', 'ШК короба', 'Номер короба'];
    const KIZ_REQUIRE_EAN_MESSAGE = 'Сначала сканируйте код товара, потом код маркировки.';

    /* Debug logging for forensics: enabled via ?debug=1, server flag, or window.FF_PACK_DEBUG=true */
    const DEBUG_ENABLED = (function() {
        const urlParams = new URLSearchParams(window.location.search);
        if (urlParams.get('debug') === '1') {
            return true;
        }
        if (window.FF_PACK_DEBUG === true) {
            return true;
        }
        return Boolean(window.ffSupplyDetail && window.ffSupplyDetail.debug_enabled);
    })();
    if (DEBUG_ENABLED) {
        window.FF_PACK_DEBUG = true;
    }

    function computeStateHash() {
        /* Simple hash for state comparison (FNV-1a 32-bit) */
        try {
            const str = JSON.stringify(state.boxes || []);
            let hash = 0x811c9dc5;
            for (let i = 0; i < str.length; i++) {
                hash ^= str.charCodeAt(i);
                hash = (hash * 0x01000193) >>> 0;
            }
            return hash.toString(16).padStart(8, '0');
        } catch (e) {
            return 'error';
        }
    }

    function countStateMetrics() {
        let eanCount = 0;
        let kizCount = 0;
        (state.boxes || []).forEach((box) => {
            (box.entries || []).forEach((entry) => {
                if (entry.type === 'ean') eanCount++;
                kizCount += (entry.kizSerials || []).length;
            });
        });
        return { eanCount, kizCount };
    }

    function sendDebugEvent(eventName, extraData) {
        if (!DEBUG_ENABLED) return;
        try {
            const metrics = countStateMetrics();
            const payload = {
                event: eventName,
                supply_id: supplyId,
                state_ean_count: metrics.eanCount,
                state_kiz_count: metrics.kizCount,
                state_hash: computeStateHash(),
                ts: new Date().toISOString(),
                ...extraData
            };
            fetch('/admin/ff/api/debug/client_event', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...CSRF_HEADER },
                body: JSON.stringify(payload)
            }).catch(() => { /* silent fail */ });
            console.log('[DEBUG]', eventName, payload);
        } catch (e) {
            console.warn('[DEBUG] sendDebugEvent error:', e);
        }
    }

    function truncateScanDebugValue(value, maxLen = 24) {
        const normalized = String(value || '').trim();
        if (!normalized) {
            return '';
        }
        if (normalized.length <= maxLen) {
            return normalized;
        }
        return `${normalized.slice(0, maxLen)}...`;
    }

    function mapScanErrorToUiMessage(errorCode, fallbackMessage) {
        const code = String(errorCode || '').trim();
        if (code === 'operator_not_found') {
            return 'Оператор не найден (проверьте выбор оператора)';
        }
        if (code === 'operator_required') {
            return 'Выберите оператора';
        }
        if (code === 'box_required') {
            return 'Выберите/создайте короб';
        }
        if (code === 'box_not_found') {
            return 'Короб не найден (код короба не совпал/удалён)';
        }
        if (code) {
            return `Ошибка сканирования: ${code}`;
        }
        return fallbackMessage || 'Ошибка сканирования';
    }

    function buildScanDiagMarker(meta) {
        const requestId = meta && meta.requestId ? meta.requestId : '-';
        const status = meta && meta.status != null ? String(meta.status) : '-';
        const error = meta && meta.error ? String(meta.error) : '-';
        const operatorId = meta && meta.operatorId != null ? String(meta.operatorId) : '-';
        const boxCode = meta && meta.boxCode ? String(meta.boxCode) : '-';
        return `[status=${status} error=${error} request_id=${requestId} operator_id=${operatorId} box_code=${boxCode}]`;
    }

    function resolveScanRequestId(response, data) {
        const headerId = response && response.headers ? (response.headers.get('x-request-id') || response.headers.get('X-Request-Id')) : '';
        if (headerId) {
            return headerId;
        }
        if (data && (data.request_id || data.requestId)) {
            return data.request_id || data.requestId;
        }
        return null;
    }

    function playScanError(eventKey) {
        if (typeof FFUISound === 'undefined') {
            return;
        }
        if (!FFUISound.play(eventKey)) {
            FFUISound.play('scanner.scan_error');
        }
    }

    /* DOM references */
    const PRINT_MODAL_TPL = document.querySelector('#ff-print-modal');
    const LS_PRINT_PRESET_KEY = 'ff/print/preset';
    const scannerInput = root.querySelector('[data-scanner-input]');
    const operatorSelect = root.querySelector('[data-operator-select]');
    const feedbackEl = root.querySelector('[data-feedback]');
    const boxesListEl = root.querySelector('[data-boxes-list]');
    const boxCountTotalEl = root.querySelector('[data-box-count-total]');
    const boxCountOpenEl = root.querySelector('[data-box-count-open]');
    const boxCountSealedEl = root.querySelector('[data-box-count-sealed]');
    const summaryScansEl = root.querySelector('[data-summary-scans]');
    const summaryKizEl = root.querySelector('[data-summary-kiz]');
    const summaryPositionsEl = root.querySelector('[data-summary-positions]');
    const activeStatusEl = root.querySelector('[data-active-status]');
    const tableBodyEl = root.querySelector('[data-entries-body]');
    const logStripEl = root.querySelector('[data-log-strip]');
    const toastContainer = document.querySelector('[data-toast-container]');
    const selectionInfoEl = root.querySelector('[data-selection-info]');
    const selectionInfoWrap = root.querySelector('[data-selection-info-wrap]');
    const selectionInfoPopup = root.querySelector('[data-selection-info-popup]');
    const scannerPanelEl = root.querySelector('[data-scanner-panel]');
    const scannerCollapseToggle = root.querySelector('[data-scanner-collapse-toggle]');
    const packagingStatusEl = root.querySelector('[data-pack-status]');
    const packagingBannerEl = document.querySelector('[data-pack-done-banner]');
    const packagingBannerClose = packagingBannerEl ? packagingBannerEl.querySelector('[data-pack-done-close]') : null;
    const sendToMpBtn = root.querySelector('[data-pack-send-mp]');
    const eanSummaryBodyEl = root.querySelector('[data-ean-summary-body]');

    /* Flagged KIZ indicator elements */
    const flaggedKizChip = root.querySelector('[data-flagged-kiz-chip]');
    const flaggedKizCount = root.querySelector('[data-flagged-kiz-count]');
    const flaggedKizToggle = root.querySelector('[data-flagged-kiz-toggle]');
    const flaggedKizPopover = root.querySelector('[data-flagged-kiz-popover]');
    const flaggedKizList = root.querySelector('[data-flagged-kiz-list]');

    const inlinePanels = new Map();
    root.querySelectorAll('[data-inline-panel]').forEach((panel) => {
        inlinePanels.set(panel.dataset.inlinePanel, panel);
    });

    /* ===== LAYOUT DEBUG: измерение высот элементов ===== */
    if (new URLSearchParams(window.location.search).get('layout_debug') === '1') {
        setTimeout(function() {
            const workspace = document.querySelector('.ff-pack-workspace');
            if (!workspace) return;

            const selectors = [
                '.ff-pack-workspace',
                '.ff-pack-inline-panels',
                '.ff-pack-distribution',
                '.ff-instructions-wrap',
                '.ff-pack-feedback',
                '.ff-pack-table-bar',
                '.ff-pack-ean-summary',
                '.ff-pack-table-wrap',
                '.ff-pack-log'
            ];

            console.group('%c[LAYOUT DEBUG] Высоты элементов внутри workspace', 'background:#f00;color:#fff;padding:4px 8px;');
            selectors.forEach(function(sel) {
                const el = document.querySelector(sel);
                if (el) {
                    const rect = el.getBoundingClientRect();
                    const style = window.getComputedStyle(el);
                    console.log(
                        '%c' + sel + '%c → height: %c' + Math.round(rect.height) + 'px%c | ' +
                        'padding: ' + style.paddingTop + '/' + style.paddingBottom + ' | ' +
                        'margin: ' + style.marginTop + '/' + style.marginBottom + ' | ' +
                        'display: ' + style.display,
                        'color:#00f;font-weight:bold', '', 'color:#f00;font-weight:bold', ''
                    );
                } else {
                    console.log('%c' + sel + '%c → НЕ НАЙДЕН (условный или скрыт)', 'color:#999', '');
                }
            });
            console.groupEnd();

            // Также выведем общую высоту workspace и сумму детей
            const children = workspace.children;
            let totalChildrenHeight = 0;
            console.group('%c[LAYOUT DEBUG] Прямые дети workspace', 'background:#00f;color:#fff;padding:4px 8px;');
            for (let i = 0; i < children.length; i++) {
                const child = children[i];
                const rect = child.getBoundingClientRect();
                totalChildrenHeight += rect.height;
                console.log(
                    '%c[' + i + '] ' + (child.className.split(' ')[0] || child.tagName) + '%c → ' + Math.round(rect.height) + 'px',
                    'color:#080', ''
                );
            }
            console.log('%cСумма детей: ' + Math.round(totalChildrenHeight) + 'px', 'font-weight:bold');
            console.log('%cВысота workspace: ' + Math.round(workspace.getBoundingClientRect().height) + 'px', 'font-weight:bold');
            console.log('%cРазница (потенциальная пустота): ' + Math.round(workspace.getBoundingClientRect().height - totalChildrenHeight) + 'px', 'font-weight:bold;color:#f00');
            console.groupEnd();
        }, 500);
    }

    const boxFilterInputs = new Map();
    root.querySelectorAll('[data-box-filter]').forEach((input) => {
        boxFilterInputs.set(input.dataset.boxFilter, input);
    });

    /* Items dictionary */
    const itemsById = new Map();
    const itemsByGtin = new Map();
    let itemOverpackMap = new Map();

    let persistTimer = null;
    let persistInFlight = false;
    let pendingPersist = false;
    // Guard against out-of-order server responses overwriting newer local state
    let persistSeq = 0;
    let lastAppliedSeq = 0;
    let exportModal = null;
    let activePrintModal = null;
    let hasCelebrationPlayed = false;
    let isFullyPackedCached = false;
    let boxUuidIndex = new Map();
    let boxUuidLoading = false;
    let warehouseFallbackMap = new Map();

    const PACKAGING_SUCCESS_SOUND_ENABLED = false;

    /* Collect unique MP warehouses from supply items distribution */
    function collectDistributionWarehouses() {
        const warehouses = new Set();
        const items = supply.items || [];
        items.forEach((item) => {
            const dist = item.distribution;
            if (dist && typeof dist === 'object') {
                Object.keys(dist).forEach((wh) => warehouses.add(wh));
            }
        });
        return Array.from(warehouses).sort();
    }
    const mpWarehouses = collectDistributionWarehouses();

    function normalizeDigits(value) {
        return (value || '').toString().replace(/\D+/g, '');
    }

    function normalizeUuid(value) {
        return (value || '').toString().trim().toLowerCase();
    }

    function normalizeWarehouseLabel(value) {
        const trimmed = (value || '').toString().trim();
        if (!trimmed) {
            return '';
        }
        if (trimmed.toUpperCase() === 'PACK') {
            return '';
        }
        return trimmed;
    }

    function normalizeActiveProductContext(raw) {
        if (!raw || typeof raw !== 'object') {
            return null;
        }
        const itemId = Number(raw.item_id != null ? raw.item_id : raw.itemId);
        const gtin = String(raw.gtin || raw.ean || raw.displayCode || '').trim();
        if (!Number.isInteger(itemId) || itemId <= 0 || !gtin) {
            return null;
        }
        const entryId = raw.entry_id != null ? raw.entry_id : raw.entryId;
        const updatedAt = raw.updated_at != null ? raw.updated_at : raw.updatedAt;
        return {
            item_id: itemId,
            gtin,
            entry_id: entryId ? String(entryId) : null,
            updated_at: updatedAt ? String(updatedAt) : null,
        };
    }

    function getBoxActiveProductContext(box) {
        if (!box || typeof box !== 'object') {
            return null;
        }
        return normalizeActiveProductContext(box.activeProductContext || box.active_product_context);
    }

    function setBoxActiveProductContext(box, entry, gtinOverride = null) {
        if (!box || !entry || !entry.itemId) {
            return null;
        }
        const gtin = String(gtinOverride || entry.gtin || entry.displayCode || '').trim();
        if (!gtin) {
            return null;
        }
        const nextContext = {
            item_id: Number(entry.itemId),
            gtin,
            entry_id: entry.id ? String(entry.id) : null,
            updated_at: new Date().toISOString(),
        };
        box.activeProductContext = nextContext;
        return nextContext;
    }

    function clearBoxActiveProductContext(box) {
        if (!box || typeof box !== 'object') {
            return;
        }
        delete box.activeProductContext;
        delete box.active_product_context;
    }

    function buildClientUid() {
        return `scan-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    }

    function markEntrySyncPending(entry) {
        if (!entry) {
            return null;
        }
        const clientUid = buildClientUid();
        entry.client_uid = clientUid;
        entry.sync_status = 'pending';
        entry.sync_error = '';
        entry.server_ts = null;
        entry.backing_scan_ids = collectEntryScanIds(entry);
        return clientUid;
    }

    function findEntryByClientUid(clientUid) {
        if (!clientUid) {
            return null;
        }
        for (const box of state.boxes) {
            const entries = Array.isArray(box.entries) ? box.entries : [];
            const match = entries.find((entry) => entry.client_uid === clientUid);
            if (match) {
                return match;
            }
        }
        return null;
    }

    function applyEntrySyncResult(clientUid, payload, ok) {
        const entry = findEntryByClientUid(clientUid);
        if (!entry) {
            return;
        }
        if (ok) {
            entry.sync_status = 'confirmed';
            entry.scan_id = payload && payload.scan_id != null ? payload.scan_id : null;
            entry.server_ts = payload && payload.timestamp ? payload.timestamp : null;
            entry.sync_error = '';
            const existingIds = collectEntryScanIds(entry);
            if (entry.scan_id != null && !existingIds.includes(entry.scan_id)) {
                existingIds.push(entry.scan_id);
            }
            entry.backing_scan_ids = existingIds;
        } else {
            const message = payload && (payload.message || payload.error) ? (payload.message || payload.error) : 'Ошибка синхронизации';
            entry.sync_status = 'failed';
            entry.sync_error = message;
        }
        renderEntries();
        renderBoxes();
        updateSummary();
        updatePackagingCompletion();
        saveBoxesState();
        // Refresh flagged KIZ indicator after scan sync
        loadFlaggedKiz();
    }

    function persistScanEntry(payload, clientUid) {
        const requestUrl = `${API_BASE}/scan`;
        const operatorId = payload && payload.operator_id != null ? Number(payload.operator_id) : null;
        const boxCode = payload && payload.box_code ? String(payload.box_code).trim() : '';
        const activeBox = state && state.activeBoxId ? state.activeBoxId : null;
        const rawScanInput = payload && (payload.serial || payload.raw_kiz || payload.gtin || payload.ean || payload.scan_code) ? (payload.serial || payload.raw_kiz || payload.gtin || payload.ean || payload.scan_code) : '';
        const scanInputPreview = truncateScanDebugValue(rawScanInput, 24);
        const requestMeta = {
            supply_id: supplyId,
            operator_id: operatorId,
            box_code: boxCode,
            active_box: activeBox,
            scan_input: scanInputPreview,
            request_url: requestUrl,
            host: window.location.host,
            csrf_present: Boolean(CSRF_HEADER && CSRF_HEADER['X-CSRF-Token']),
        };
        if (DEBUG_ENABLED) {
            console.log('[PACK_SCAN][request]', requestMeta);
        }
        sendDebugEvent('pack_scan_request', requestMeta);

        const scanFetch = fetch(requestUrl, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json', ...CSRF_HEADER },
            body: JSON.stringify(payload),
        });
        return (window.FFNetChip ? window.FFNetChip.observe(scanFetch) : scanFetch).then(async (response) => {
            const responseText = await response.text().catch(() => '');
            let data = {};
            if (responseText) {
                try {
                    data = JSON.parse(responseText);
                } catch (e) {
                    data = {};
                }
            }
            const ok = response.ok && (data.ok === true || data.success === true);
            const responseError = data && data.error ? String(data.error) : '';
            const responseMessage = data && data.message ? String(data.message) : '';
            const requestId = resolveScanRequestId(response, data);
            const responseMeta = {
                status: response.status,
                error: responseError || null,
                message: responseMessage || null,
                requestId: requestId || null,
                operatorId,
                boxCode,
                response_text: responseText ? truncateScanDebugValue(responseText, 240) : '',
            };
            if (DEBUG_ENABLED) {
                console.log('[PACK_SCAN][response]', responseMeta);
            }
            sendDebugEvent('pack_scan_response', {
                ...requestMeta,
                ...responseMeta,
            });
            if (!ok) {
                const mappedMessage = mapScanErrorToUiMessage(responseError, responseMessage || 'Ошибка синхронизации');
                const diagMarker = buildScanDiagMarker({
                    status: response.status,
                    error: responseError || 'unknown',
                    requestId,
                    operatorId,
                    boxCode,
                });
                const uiMessage = `${mappedMessage} ${diagMarker}`.trim();
                applyEntrySyncResult(clientUid, { ...data, message: uiMessage }, false);
                showFeedback(uiMessage, 'error');
                pushToast(uiMessage, 'error');
                return;
            }
            applyEntrySyncResult(clientUid, data, true);
            if (payload && payload.type === 'kiz') {
                refreshAuthoritativeState().catch(() => {});
            }
        }).catch(() => {
            const diagMarker = buildScanDiagMarker({
                status: 'network',
                error: 'network_error',
                requestId: null,
                operatorId,
                boxCode,
            });
            const uiMessage = `Ошибка сети при сканировании ${diagMarker}`;
            if (DEBUG_ENABLED) {
                console.log('[PACK_SCAN][network_error]', {
                    ...requestMeta,
                    status: 'network',
                });
            }
            sendDebugEvent('pack_scan_network_error', {
                ...requestMeta,
                status: 'network',
                error: 'network_error',
            });
            applyEntrySyncResult(clientUid, { message: uiMessage, error: 'network_error' }, false);
            showFeedback(uiMessage, 'error');
            pushToast(uiMessage, 'error');
        });
    }

    function persistKizScanEntry(payload) {
        const kizScanFetch = fetch(`${API_BASE}/scan`, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json', ...CSRF_HEADER },
            body: JSON.stringify(payload),
        });
        return (window.FFNetChip ? window.FFNetChip.observe(kizScanFetch) : kizScanFetch).then(async (response) => {
            const data = await response.json().catch(() => ({}));
            if (!response.ok || !(data && (data.ok === true || data.success === true))) {
                throw new Error(mapScanErrorToUiMessage(data.error, data.message || 'Ошибка сканирования КИЗ'));
            }
            return data;
        });
    }

    function deleteKizScans(serials, boxCode) {
        const list = Array.isArray(serials)
            ? serials.map((val) => String(val || '').trim()).filter(Boolean)
            : [];
        if (!list.length) {
            return Promise.resolve({ success: true, deleted: 0 });
        }
        const payload = { serials: list };
        if (boxCode) {
            payload.box_code = boxCode;
        }
        return fetch(`${API_BASE}/scan/delete`, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json', ...CSRF_HEADER },
            body: JSON.stringify(payload),
        }).then(async (response) => {
            if (!response.ok) {
                const text = await response.text();
                let message = 'Не удалось удалить КИЗ из БД';
                if (text) {
                    try {
                        const data = JSON.parse(text);
                        if (data && data.message) {
                            message = data.message;
                        }
                    } catch (error) {
                        message = text;
                    }
                }
                throw new Error(message);
            }
            return response.json().catch(() => ({ success: true, deleted: 0 }));
        }).catch((error) => {
            pushToast(error.message || 'Не удалось удалить КИЗ из БД', 'error');
            return { success: false, deleted: 0 };
        });
    }

    function collectEntryScanIds(entry) {
        if (!entry || typeof entry !== 'object') {
            return [];
        }
        const rawIds = Array.isArray(entry.backing_scan_ids)
            ? entry.backing_scan_ids
            : Array.isArray(entry.backingScanIds)
                ? entry.backingScanIds
                : entry.scan_id != null
                    ? [entry.scan_id]
                    : entry.scanId != null
                        ? [entry.scanId]
                        : [];
        const seen = new Set();
        const result = [];
        rawIds.forEach((rawValue) => {
            const scanId = Number(rawValue);
            if (!Number.isInteger(scanId) || scanId <= 0 || seen.has(scanId)) {
                return;
            }
            seen.add(scanId);
            result.push(scanId);
        });
        return result;
    }

    function collectEntryKizScanIds(entry) {
        if (!entry || typeof entry !== 'object') {
            return [];
        }
        const rawIds = Array.isArray(entry.kiz_scan_ids)
            ? entry.kiz_scan_ids
            : Array.isArray(entry.kizScanIds)
                ? entry.kizScanIds
                : [];
        const seen = new Set();
        const result = [];
        rawIds.forEach((rawValue) => {
            const scanId = Number(rawValue);
            if (!Number.isInteger(scanId) || scanId <= 0 || seen.has(scanId)) {
                return;
            }
            seen.add(scanId);
            result.push(scanId);
        });
        return result;
    }

    function collectRowScanIds(entry) {
        const ids = [];
        collectEntryScanIds(entry).forEach((scanId) => {
            if (!ids.includes(scanId)) {
                ids.push(scanId);
            }
        });
        collectEntryKizScanIds(entry).forEach((scanId) => {
            if (!ids.includes(scanId)) {
                ids.push(scanId);
            }
        });
        return ids;
    }

    function isPersistedEanEntry(entry) {
        return Boolean(
            entry
            && entry.type === 'ean'
            && collectEntryScanIds(entry).length > 0
        );
    }

    function pruneSelectionAgainstState() {
        const existingIds = new Set();
        state.boxes.forEach((box) => {
            (box.entries || []).forEach((entry) => {
                if (entry && entry.id) {
                    existingIds.add(entry.id);
                }
            });
        });
        Array.from(state.selectedEntries).forEach((entryId) => {
            if (!existingIds.has(entryId)) {
                state.selectedEntries.delete(entryId);
            }
        });
    }

    function applyServerState(serverState, options = {}) {
        const { render = true } = options || {};
        if (!serverState || typeof serverState !== 'object') {
            return;
        }
        const serverBoxes = mapBoxes(serverState.boxes || []);
        const localByCode = new Map();
        state.boxes.forEach((box) => {
            const key = (box.code || '').toUpperCase();
            if (key) {
                localByCode.set(key, box);
            }
        });
        state.boxes = serverBoxes.map((serverBox) => {
            const key = (serverBox.code || '').toUpperCase();
            const localBox = key ? localByCode.get(key) : null;
            if (localBox && !serverBox.comment && localBox.comment) {
                serverBox.comment = localBox.comment;
            }
            const localContext = localBox ? normalizeActiveProductContext(localBox.activeProductContext) : null;
            if (localContext && !normalizeActiveProductContext(serverBox.activeProductContext)) {
                const matches = (serverBox.entries || []).filter((entry) => entry
                    && entry.type === 'ean'
                    && Number(entry.itemId) === Number(localContext.item_id)
                    && canonicalGtin(entry.gtin || entry.displayCode || '') === canonicalGtin(localContext.gtin));
                if (matches.length === 1) {
                    serverBox.activeProductContext = {
                        ...localContext,
                        entry_id: matches[0].id ? String(matches[0].id) : localContext.entry_id,
                    };
                }
            }
            return serverBox;
        });
        state.activeBoxId = serverState.active_box_id || state.activeBoxId || null;
        state.selectedOperatorId = serverState.selected_operator_id || state.selectedOperatorId || null;
        state.selectedOperatorLabel = null;
        hydrateExistingEntries();
        pruneSelectionAgainstState();
        if (render) {
            renderBoxes();
            renderEntries();
            updateSummary();
            updateSelectionInfo();
            restoreOperatorSelection();
        }
    }

    function mutateEanScans(action, scanIds) {
        const ids = Array.isArray(scanIds)
            ? scanIds.map((value) => Number(value)).filter((value) => Number.isInteger(value) && value > 0)
            : [];
        if (!ids.length) {
            return Promise.reject(new Error('Нет scan_id для EAN-операции.'));
        }
        return fetch(`${API_BASE}/scan/ean-action`, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json', ...CSRF_HEADER },
            body: JSON.stringify({ action, scan_ids: ids }),
        }).then(async (response) => {
            const payload = await response.json().catch(() => ({}));
            if (!response.ok) {
                throw new Error(payload.message || 'Не удалось сохранить изменение EAN.');
            }
            return payload;
        });
    }

    function movePersistedScans(scanIds, targetBoxCode) {
        const ids = Array.isArray(scanIds)
            ? scanIds.map((value) => Number(value)).filter((value) => Number.isInteger(value) && value > 0)
            : [];
        const target = String(targetBoxCode || '').trim();
        if (!ids.length) {
            return Promise.reject(new Error('Нет scan_id для переноса.'));
        }
        if (!target) {
            return Promise.reject(new Error('Не указан короб назначения.'));
        }
        return fetch(`${API_BASE}/scan/move`, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json', ...CSRF_HEADER },
            body: JSON.stringify({ scan_ids: ids, target_box_code: target }),
        }).then(async (response) => {
            const payload = await response.json().catch(() => ({}));
            if (!response.ok) {
                throw new Error(payload.message || 'Не удалось перенести строки.');
            }
            return payload;
        });
    }

    function renderAuthoritativeState() {
        renderBoxes();
        renderEntries();
        updateSummary();
        updateSelectionInfo();
        restoreOperatorSelection();
    }

    async function refreshAuthoritativeState(options = {}) {
        const { targetBoxCode = null } = options || {};
        const loaded = await loadStateFromServer();
        if (!loaded) {
            throw new Error('Не удалось перечитать состояние упаковки.');
        }
        if (targetBoxCode) {
            const targetBox = findBoxByCode(targetBoxCode);
            if (targetBox) {
                state.activeBoxId = targetBox.id;
            }
        }
        renderAuthoritativeState();
        return true;
    }

    function findEanEntriesForProduct(box, itemId, gtin) {
        if (!box || !itemId || !gtin) {
            return [];
        }
        const canonicalTarget = canonicalGtin(gtin);
        return (box.entries || []).filter((entry) => entry
            && entry.type === 'ean'
            && Number(entry.itemId) === Number(itemId)
            && canonicalGtin(entry.gtin || entry.displayCode || '') === canonicalTarget);
    }

    function resolveActiveProductEntry(box) {
        const context = getBoxActiveProductContext(box);
        if (!context) {
            return { context: null, entry: null };
        }
        const matches = findEanEntriesForProduct(box, context.item_id, context.gtin);
        if (matches.length === 1) {
            const entry = matches[0];
            if (context.entry_id !== entry.id) {
                setBoxActiveProductContext(box, entry, context.gtin);
                saveBoxesState();
            }
            return { context: getBoxActiveProductContext(box), entry };
        }
        clearBoxActiveProductContext(box);
        saveBoxesState();
        return { context: null, entry: null };
    }

    function resolveDeterministicKizFallback(box, gtin) {
        const item = findItemByGtin(gtin);
        if (!item) {
            return { item: null, entry: null, ambiguous: false };
        }
        const matches = findEanEntriesForProduct(box, item.id, gtin);
        if (matches.length === 1) {
            return { item, entry: matches[0], ambiguous: false };
        }
        return { item, entry: null, ambiguous: matches.length > 1 };
    }

    function normalizeHydratedEntryType(rawType) {
        return rawType === 'kiz' ? 'kiz' : (rawType || 'ean');
    }

    function escapeHtml(value) {
        if (value === null || value === undefined) {
            return '';
        }
        return String(value).replace(/[&<>"']/g, (char) => {
            switch (char) {
                case '&':
                    return '&amp;';
                case '<':
                    return '&lt;';
                case '>':
                    return '&gt;';
                case '"':
                    return '&quot;';
                case '\'':
                    return '&#39;';
                default:
                    return char;
            }
        });
    }

    function canonicalGtin(value) {
        const digits = normalizeDigits(value);
        return digits.replace(/^0+/, '') || digits;
    }

    function loadPrintPreset() {
        try {
            const raw = localStorage.getItem(LS_PRINT_PRESET_KEY);
            if (!raw) return { printer: 'xprinter_tspl_203', label: '58x40', format: 'code128', mode: 'browser' };
            const obj = JSON.parse(raw);
            return {
                printer: obj && obj.printer ? String(obj.printer) : 'xprinter_tspl_203',
                label: obj && obj.label ? String(obj.label) : '58x40',
                format: 'code128',
                mode: obj && obj.mode ? String(obj.mode) : 'browser',
            };
        } catch (e) {
            return { printer: 'xprinter_tspl_203', label: '58x40', format: 'code128', mode: 'browser' };
        }
    }

    function savePrintPreset(preset) {
        try { localStorage.setItem(LS_PRINT_PRESET_KEY, JSON.stringify(preset)); } catch (e) { /* no-op */ }
    }

    function playPackagingSuccessSound() {
        if (!PACKAGING_SUCCESS_SOUND_ENABLED) {
            return;
        }
        // Play packaging completion sound via FFUISound
        if (typeof FFUISound !== 'undefined') {
            FFUISound.play('packaging.completed');
        }
    }

    function triggerConfetti() {
        const canvas = document.createElement('canvas');
        canvas.className = 'ff-pack-confetti-canvas';
        document.body.appendChild(canvas);
        const ctx = canvas.getContext('2d');
        const colors = ['#60a5fa', '#34d399', '#f472b6', '#facc15', '#a78bfa'];
        const particles = [];

        function resize() {
            canvas.width = window.innerWidth;
            canvas.height = window.innerHeight;
        }
        resize();
        window.addEventListener('resize', resize, { passive: true });

        for (let i = 0; i < 120; i += 1) {
            particles.push({
                x: Math.random() * canvas.width,
                y: Math.random() * -canvas.height * 0.2,
                r: 4 + Math.random() * 6,
                color: colors[Math.floor(Math.random() * colors.length)],
                vx: -3 + Math.random() * 6,
                vy: 2 + Math.random() * 4,
                ay: 0.08 + Math.random() * 0.08,
                life: 120 + Math.random() * 60,
            });
        }

        function step() {
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            particles.forEach((p) => {
                p.x += p.vx;
                p.y += p.vy;
                p.vy += p.ay;
                p.life -= 1;
                if (p.x < 0) p.x = canvas.width;
                if (p.x > canvas.width) p.x = 0;
                ctx.beginPath();
                ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
                ctx.fillStyle = p.color;
                ctx.fill();
            });
            for (let i = particles.length - 1; i >= 0; i -= 1) {
                if (particles[i].life <= 0 || particles[i].y > canvas.height + 50) {
                    particles.splice(i, 1);
                }
            }
            if (particles.length) {
                window.requestAnimationFrame(step);
            } else {
                window.removeEventListener('resize', resize);
                canvas.remove();
            }
        }
        step();
    }

    function runPackagingCelebration() {
        triggerConfetti();
        playPackagingSuccessSound();
        showPackagingDoneBanner();
    }

    function showPackagingDoneBanner() {
        if (!packagingBannerEl) {
            return;
        }
        packagingBannerEl.hidden = false;
        window.setTimeout(() => {
            packagingBannerEl.classList.add('is-visible');
        }, 20);
        window.setTimeout(() => {
            if (packagingBannerEl) {
                packagingBannerEl.hidden = true;
            }
        }, 8000);
    }

    function hidePackagingDoneBanner() {
        if (!packagingBannerEl) {
            return;
        }
        packagingBannerEl.classList.remove('is-visible');
        packagingBannerEl.hidden = true;
    }

    function updatePackagingStatusIndicator(isDone) {
        if (!packagingStatusEl) {
            return;
        }
        if (isDone) {
            packagingStatusEl.hidden = false;
        } else {
            packagingStatusEl.hidden = true;
        }
    }

    function updateSendToMpButton(isDone) {
        if (!sendToMpBtn) {
            return;
        }
        const isAlreadyShipped = String(supply.raw_status || supply.brief_status || '').trim() === 'shipped_to_wb';
        if (isDone && !isAlreadyShipped) {
            sendToMpBtn.hidden = false;
            sendToMpBtn.disabled = false;
        } else {
            sendToMpBtn.hidden = true;
            sendToMpBtn.disabled = true;
        }
    }

    function collectItemPackedStats(boxesOverride) {
        const sourceBoxes = Array.isArray(boxesOverride) ? boxesOverride : state.boxes;
        const totals = new Map();
        const issues = new Map();
        sourceBoxes.forEach((box) => {
            const entries = Array.isArray(box.entries) ? box.entries : [];
            entries.forEach((entry) => {
                if (isEntryFailed(entry)) {
                    return;
                }
                if (!entry || !entry.itemId) {
                    return;
                }
                const key = String(entry.itemId);
                const qty = Number(entry.quantity) || 1;
                const status = String(entry.status || 'ok').toLowerCase();
                totals.set(key, (totals.get(key) || 0) + qty);
                if (status && status !== 'ok' && status !== 'success') {
                    issues.set(key, (issues.get(key) || 0) + qty);
                }
            });
        });
        return { totals, issues };
    }

    function resolveItemTarget(item) {
        if (!item) {
            return 0;
        }
        const limit = getItemPackingLimit(item);
        if (Number.isFinite(limit) && limit > 0) {
            return limit;
        }
        const accepted = Number(item.accepted_qty ?? item.acceptedQty);
        if (Number.isFinite(accepted) && accepted > 0) {
            return accepted;
        }
        const declared = Number(item.declared_qty ?? item.declaredQty ?? item.qty);
        if (Number.isFinite(declared) && declared > 0) {
            return declared;
        }
        return 0;
    }

    function isSupplyFullyPacked(packagingState) {
        const boxesSource = packagingState && Array.isArray(packagingState.boxes)
            ? packagingState.boxes
            : undefined;
        const { totals, issues } = collectItemPackedStats(boxesSource);
        let hasItems = false;
        let complete = true;
        itemsById.forEach((item) => {
            const target = resolveItemTarget(item);
            if (target <= 0) {
                return;
            }
            hasItems = true;
            const key = String(item.id);
            const packed = Number(totals.get(key) || 0);
            const issueQty = Number(issues.get(key) || 0);
            const effectivePacked = Math.max(packed - issueQty, 0);
            if (effectivePacked < target) {
                complete = false;
            }
        });
        return hasItems && complete;
    }

    function updatePackagingCompletion(options = {}) {
        const { suppressCelebration = false } = options;
        const prev = isFullyPackedCached;
        const current = isSupplyFullyPacked();
        isFullyPackedCached = current;
        updatePackagingStatusIndicator(current);
        updateSendToMpButton(current);
        if (current && !hasCelebrationPlayed && !suppressCelebration && prev === false) {
            hasCelebrationPlayed = true;
            runPackagingCelebration();
        }
        if (current && suppressCelebration) {
            hasCelebrationPlayed = true;
        }
        if (!current) {
            hidePackagingDoneBanner();
        }
    }

    function findOperatorOptionByValue(value) {
        if (!operatorSelect || typeof value !== 'string') {
            return null;
        }
        return Array.from(operatorSelect.options).find((option) => option.value === value) || null;
    }

    function setOperatorState(option) {
        if (!option || !option.value) {
            state.selectedOperatorId = null;
            state.selectedOperatorLabel = null;
            schedulePersist();
            return;
        }
        state.selectedOperatorId = option.value;
        state.selectedOperatorLabel = option.dataset.operatorLabel
            ? option.dataset.operatorLabel.trim()
            : option.textContent.trim();
        schedulePersist();
    }

    function restoreOperatorSelection() {
        if (!operatorSelect) {
            return;
        }
        if (state.selectedOperatorId) {
            const storedOption = findOperatorOptionByValue(String(state.selectedOperatorId));
            if (storedOption) {
                operatorSelect.value = storedOption.value;
                state.selectedOperatorId = storedOption.value;
                state.selectedOperatorLabel = storedOption.dataset.operatorLabel
                    ? storedOption.dataset.operatorLabel.trim()
                    : storedOption.textContent.trim();
                return;
            }
        }
        const decision = window.ffDecision || null;
        if (decision && decision.operator_id) {
            const decisionOption = findOperatorOptionByValue(String(decision.operator_id));
            if (decisionOption) {
                operatorSelect.value = decisionOption.value;
                setOperatorState(decisionOption);
                return;
            }
        }
        const currentOption = operatorSelect.value ? findOperatorOptionByValue(operatorSelect.value) : null;
        if (currentOption) {
            setOperatorState(currentOption);
            return;
        }
        setOperatorState(null);
    }

    function handleOperatorChange() {
        if (!operatorSelect) {
            return;
        }
        const { value } = operatorSelect;
        if (!value) {
            setOperatorState(null);
            return;
        }
        const option = findOperatorOptionByValue(value);
        if (!option) {
            setOperatorState(null);
            return;
        }
        setOperatorState(option);
    }

    function registerItem(item) {
        if (!item || !item.id) {
            return;
        }
        const availableRaw = Number(item.available_for_packing ?? item.availableForPacking);
        item._ffAvailableForPacking = Number.isFinite(availableRaw) ? Math.max(0, availableRaw) : null;
        item._ffAvailableFromRealAcceptance = Boolean(item.available_from_real_acceptance ?? item.availableFromRealAcceptance);
        itemsById.set(item.id, item);
        const ean = normalizeDigits(item.ean);
        if (!ean) {
            return;
        }
        const stripped = canonicalGtin(ean);
        itemsByGtin.set(ean, item);
        itemsByGtin.set(stripped, item);
        if (ean.length === 12) {
            itemsByGtin.set(ean.padStart(13, '0'), item);
        }
        if (ean.length === 13) {
            itemsByGtin.set(ean.padStart(14, '0'), item);
        }
    }

    if (Array.isArray(supply.items)) {
        supply.items.forEach(registerItem);
    }

    function mapBoxes(rawBoxes) {
        if (!Array.isArray(rawBoxes)) {
            return [];
        }
        return rawBoxes.map((box) => ({
            id: box.id || `${box.kind || 'wb'}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
            code: box.code || box.number || box.label || 'WB_UNKNOWN',
            kind: box.kind || 'wb',
            status: String(box.status || 'open').toLowerCase() === 'closed' ? 'sealed' : (box.status || 'open'),
            updatedAt: box.updatedAt ? new Date(box.updatedAt) : new Date(),
            entries: Array.isArray(box.entries) ? box.entries.slice() : [],
            targetWarehouse: box.targetWarehouse || box.target_warehouse || null,
            comment: box.comment || '',
            activeProductContext: normalizeActiveProductContext(box.activeProductContext || box.active_product_context),
        }));
    }

    const state = {
        boxes: mapBoxes(supply.boxes),
        activeBoxId: null,
        filters: { search: '', status: '', source: '' },
        kizIndex: new Map(),
        log: [],
        dropdownBoxId: null,
        selectedEntries: new Set(),
        highlightEntryId: null,
        undoStack: [],
        selectedOperatorId: null,
        selectedOperatorLabel: null,
    };

    async function fetchSupplyBoxes() {
        const response = await fetch(`${API_BASE}/boxes`, { credentials: 'same-origin' });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) {
            const message = payload && (payload.message || payload.error) ? (payload.message || payload.error) : 'Не удалось получить список коробов';
            throw new Error(message);
        }
        const boxes = Array.isArray(payload.boxes) ? payload.boxes : [];
        const missing = Array.isArray(payload.missing_codes) ? payload.missing_codes : [];
        return { boxes, missing };
    }

    async function resolveDbBoxIdByCode(code) {
        const trimmed = (code || '').trim();
        if (!trimmed) {
            return null;
        }
        try {
            const { boxes } = await fetchSupplyBoxes();
            const target = trimmed.toUpperCase();
            const match = boxes.find((box) => (box.box_code || '').trim().toUpperCase() === target);
            return match ? match.box_id : null;
        } catch (error) {
            pushToast(error.message || 'Не удалось загрузить короба', 'error');
            return null;
        }
    }

    async function ensureBoxUuidIndex() {
        if (boxUuidLoading) {
            return null;
        }
        boxUuidLoading = true;
        try {
            const { boxes, missing } = await fetchSupplyBoxes();
            const nextIndex = new Map();
            state.boxes.forEach((box) => {
                const uuid = normalizeUuid(box.uuid);
                if (uuid) {
                    nextIndex.set(uuid, box.id);
                }
            });
            boxes.forEach((box) => {
                const uuid = normalizeUuid(box && box.uuid);
                const code = (box && box.box_code) ? String(box.box_code).trim() : '';
                if (!uuid || nextIndex.has(uuid)) {
                    return;
                }
                const stateBox = code ? findBoxByCode(code) : null;
                if (stateBox) {
                    nextIndex.set(uuid, stateBox.id);
                }
            });
            boxUuidIndex = nextIndex;
            if (missing.length) {
                pushToast(`Короба из упаковки без записи в БД: ${missing.join(', ')}`, 'info');
            }
            return boxes;
        } catch (error) {
            pushToast(error.message || 'Не удалось загрузить короба', 'error');
            return null;
        } finally {
            boxUuidLoading = false;
        }
    }

    function scrollBoxIntoView(boxId) {
        if (!boxesListEl || !boxId) {
            return;
        }
        window.requestAnimationFrame(() => {
            const card = boxesListEl.querySelector(`[data-box-id="${boxId}"]`);
            if (card && card.scrollIntoView) {
                card.scrollIntoView({ block: 'center', behavior: 'smooth' });
            }
        });
    }

    function resolvePrintCodes(boxes, target) {
        const list = Array.isArray(boxes) ? boxes : [];
        if (!target) {
            const codes = list
                .map((box) => (box && box.uuid ? `FFB-${box.uuid}` : null))
                .filter(Boolean);
            return { codes, error: codes.length ? null : 'Нет коробов с UUID для печати.' };
        }
        const targetId = target && target.boxId != null ? String(target.boxId) : null;
        const targetCode = target && target.boxCode ? String(target.boxCode).trim().toUpperCase() : null;
        let match = null;
        if (targetId) {
            match = list.find((box) => String(box.box_id) === targetId) || null;
        }
        if (!match && targetCode) {
            match = list.find((box) => (box && box.box_code ? String(box.box_code).trim().toUpperCase() : '') === targetCode) || null;
        }
        if (!match) {
            return { codes: [], error: 'Короб не найден для печати.' };
        }
        if (!match.uuid) {
            return { codes: [], error: 'У короба нет UUID для печати.' };
        }
        return { codes: [`FFB-${match.uuid}`], error: null };
    }

    function collectUiWarehouseMap() {
        const map = new Map();
        state.boxes.forEach((box) => {
            const code = (box && box.code ? String(box.code).trim() : '');
            const warehouse = normalizeWarehouseLabel(box && box.targetWarehouse ? String(box.targetWarehouse) : '');
            if (code && warehouse) {
                map.set(code.toUpperCase(), warehouse);
            }
        });
        return map;
    }

    function buildWarehousePayload(boxes, target) {
        const list = Array.isArray(boxes) ? boxes : [];
        const uiMap = collectUiWarehouseMap();
        const payload = {};
        let available = false;
        const targetId = target && target.boxId != null ? String(target.boxId) : null;
        const targetCode = target && target.boxCode ? String(target.boxCode).trim().toUpperCase() : null;
        list.forEach((box) => {
            if (!box || !box.uuid) {
                return;
            }
            if (targetId && String(box.box_id) !== targetId) {
                return;
            }
            if (targetCode && !targetId && String(box.box_code || '').trim().toUpperCase() !== targetCode) {
                return;
            }
            // Prefer UI selection ("куда везем"); fallback to FFBox.target_warehouse only if UI empty.
            const uiWarehouse = uiMap.get(String(box.box_code || '').trim().toUpperCase());
            let warehouse = uiWarehouse || '';
            if (!warehouse) {
                warehouse = normalizeWarehouseLabel(box.target_warehouse || '');
            }
            if (warehouse) {
                payload[String(box.uuid).trim()] = warehouse;
                available = true;
            }
        });
        return { payload, available };
    }

    async function loadWarehouseFallbacks() {
        try {
            const { boxes } = await fetchSupplyBoxes();
            const dbMap = new Map();
            (boxes || []).forEach((box) => {
                const code = (box && box.box_code ? String(box.box_code).trim().toUpperCase() : '');
                const warehouse = normalizeWarehouseLabel(box && box.target_warehouse ? String(box.target_warehouse) : '');
                if (code && warehouse) {
                    dbMap.set(code, warehouse);
                }
            });
            warehouseFallbackMap = dbMap;
        } catch (e) {
            // Non-blocking; UI fallback still shows local selection.
        }
    }

    // Compute next local box code based on existing boxes to avoid duplicates
    function getNextLocalBoxCode() {
        let max = 0;
        try {
            (state.boxes || []).forEach((b) => {
                const code = (b.code || '').toString().trim().toUpperCase();
                const m = /^LOCAL_(\d{3})$/.exec(code);
                if (m) {
                    const n = parseInt(m[1], 10);
                    if (Number.isFinite(n) && n > max) max = n;
                }
            });
        } catch (e) {}
        const next = (max + 1).toString().padStart(3, '0');
        return `LOCAL_${next}`;
    }

    function compareBoxesByDisplayCode(left, right) {
        const leftCode = (left && left.code ? String(left.code) : '').trim().toUpperCase();
        const rightCode = (right && right.code ? String(right.code) : '').trim().toUpperCase();
        const leftMatch = /^(LOCAL|BOX|WB)[-_](\d+)$/.exec(leftCode);
        const rightMatch = /^(LOCAL|BOX|WB)[-_](\d+)$/.exec(rightCode);
        if (leftMatch && rightMatch) {
            const familyOrder = { LOCAL: 0, BOX: 1, WB: 2 };
            const familyDiff = (familyOrder[leftMatch[1]] ?? 9) - (familyOrder[rightMatch[1]] ?? 9);
            if (familyDiff !== 0) {
                return familyDiff;
            }
            const numberDiff = parseInt(leftMatch[2], 10) - parseInt(rightMatch[2], 10);
            if (numberDiff !== 0) {
                return numberDiff;
            }
        } else if (leftMatch || rightMatch) {
            return leftMatch ? -1 : 1;
        }
        return leftCode.localeCompare(rightCode, 'ru');
    }
    let importBatchCounter = 0;
    let importInFlight = false;

    function serializeBoxes() {
        return state.boxes.map((box) => ({
            id: box.id,
            code: box.code,
            kind: box.kind,
            status: box.status,
            updatedAt: box.updatedAt instanceof Date ? box.updatedAt.toISOString() : box.updatedAt,
            targetWarehouse: box.targetWarehouse || null,
            comment: box.comment || '',
            activeProductContext: normalizeActiveProductContext(box.activeProductContext),
            entries: Array.isArray(box.entries) ? box.entries.map((entry) => ({
                ...entry,
                timestamp: entry.timestamp instanceof Date ? entry.timestamp.toISOString() : entry.timestamp,
            })) : [],
        }));
    }

    function saveBoxesState() {
        schedulePersist();
    }

    function saveActiveBox() {
        schedulePersist();
    }

    function getPersistPayload() {
        return {
            boxes: serializeBoxes(),
            active_box_id: state.activeBoxId,
            selected_operator_id: state.selectedOperatorId,
        };
    }

    function schedulePersist() {
        if (persistTimer) {
            window.clearTimeout(persistTimer);
        }
        persistTimer = window.setTimeout(() => {
            persistTimer = null;
            persistPackagingState();
        }, 350);
    }

    function persistPackagingState() {
        if (persistInFlight) {
            pendingPersist = true;
            return;
        }
        persistInFlight = true;
        pendingPersist = false;
        const seq = ++persistSeq;
        const payload = getPersistPayload();
        fetch(`${API_BASE}/packaging`, {
            method: 'PUT',
            headers: {
                'Content-Type': 'application/json',
                'X-CSRF-Token': window.csrfToken || '',
            },
            credentials: 'same-origin',
            body: JSON.stringify(payload),
        })
            .then(async (response) => {
                if (!response.ok) {
                    const text = await response.text();
                    throw new Error(text || 'Server error');
                }
                return response.json();
            })
            .then((data) => {
                // Apply only if this response matches the latest request sequence
                if (data && data.state && seq >= lastAppliedSeq) {
                    lastAppliedSeq = seq;
                    applyServerState(data.state);
                }
            })
            .catch((error) => {
                console.warn('FF packaging: failed to sync state', error);
            })
            .finally(() => {
            persistInFlight = false;
            if (pendingPersist) {
                pendingPersist = false;
                persistPackagingState();
            }
        });
    }

    async function loadStateFromServer() {
        try {
            const response = await fetch(`${API_BASE}/packaging`, { credentials: 'same-origin' });
            if (!response.ok) {
                return false;
            }
            const data = await response.json();
            if (!data || typeof data !== 'object') {
                return false;
            }
            applyServerState(data, { render: false });

            if (!state.activeBoxId && state.boxes.length) {
                state.activeBoxId = state.boxes[0].id;
            }

            return true;
        } catch (error) {
            console.warn('FF packaging: failed to load state from server', error);
            return false;
        }
    }

    function focusScanner() {
        if (!scannerInput || scannerInput.disabled) {
            return;
        }
        window.requestAnimationFrame(() => {
            scannerInput.focus({ preventScroll: true });
            scannerInput.select();
        });
    }

    function initScannerPanelCollapse() {
        if (!scannerPanelEl || !scannerCollapseToggle) {
            return;
        }
        const labelEl = scannerCollapseToggle.querySelector('[data-collapse-label]');
        const applyState = (collapsed) => {
            scannerPanelEl.classList.toggle('ff-pack-topbar--collapsed', collapsed);
            scannerCollapseToggle.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
            if (labelEl) {
                labelEl.textContent = collapsed ? 'Развернуть' : 'Свернуть';
            }
        };
        scannerCollapseToggle.addEventListener('click', (event) => {
            event.preventDefault();
            const nextState = !scannerPanelEl.classList.contains('ff-pack-topbar--collapsed');
            applyState(nextState);
            focusScanner();
        });
        applyState(scannerPanelEl.classList.contains('ff-pack-topbar--collapsed'));
    }

    function showFeedback(message, type) {
        if (!feedbackEl) {
            return;
        }
        feedbackEl.textContent = message || '';
        feedbackEl.classList.remove('ff-pack-feedback--success', 'ff-pack-feedback--error');
        if (type === 'success') {
            feedbackEl.classList.add('ff-pack-feedback--success');
        } else if (type === 'error') {
            feedbackEl.classList.add('ff-pack-feedback--error');
        }
    }

    function pushToast(message, type = 'info') {
        if (!toastContainer) {
            return;
        }
        const toast = document.createElement('div');
        toast.className = 'ff-pack-toast';
        if (type === 'error') {
            toast.classList.add('ff-pack-toast--error');
        }
        if (type === 'success') {
            toast.classList.add('ff-pack-toast--success');
        }
        toast.textContent = message;
        toastContainer.appendChild(toast);
        window.setTimeout(() => {
            toast.remove();
        }, 4000);
    }

    function pushLog(entry) {
        state.log.unshift({
            status: entry.status,
            message: entry.message,
            code: entry.code,
            timestamp: entry.timestamp || new Date(),
        });
        if (state.log.length > 40) {
            state.log.pop();
        }
        renderLogStrip();
    }

    function renderLogStrip() {
        if (!logStripEl) {
            return;
        }
        if (!state.log.length) {
            logStripEl.innerHTML = '<li>Журнал сканирования появится здесь.</li>';
            return;
        }
        const items = state.log.slice(0, 12).map((entry) => {
            const time = entry.timestamp.toLocaleTimeString('ru-RU', {
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
            });
            return `<li>${time} · ${entry.message} · <span class="ff-pack-log-code">${entry.code}</span></li>`;
        }).join('');
        logStripEl.innerHTML = items;
    }

    function formatDateTime(date) {
        return date.toLocaleTimeString('ru-RU', {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
        });
    }

    function resolveItemPhoto(item) {
        if (!item) {
            return '';
        }
        const raw = item.photo_url || item.photoUrl || '';
        if (!raw) {
            return '';
        }
        if (raw.startsWith('http://') || raw.startsWith('https://') || raw.startsWith('/')) {
            return raw;
        }
        if (item.id) {
            return `/admin/ff/items/${item.id}/photo`;
        }
        return raw;
    }

    // Photo hover and modal
    var photoModal = document.getElementById('ff-photo-modal');
    var photoModalImg = document.getElementById('ff-photo-modal-img');
    var photoHoverPreview = document.getElementById('ff-photo-hover-preview');
    var photoHoverPreviewImg = photoHoverPreview ? photoHoverPreview.querySelector('img') : null;

    function openPhotoModal(src) {
        if (!photoModal || !photoModalImg || !src) return;
        photoModalImg.src = src;
        photoModal.removeAttribute('hidden');
    }

    function closePhotoModal() {
        if (!photoModal || !photoModalImg) return;
        photoModalImg.src = '';
        photoModal.setAttribute('hidden', 'hidden');
    }

    function showPhotoHover(src, thumbEl) {
        if (!photoHoverPreview || !photoHoverPreviewImg || !src) return;
        photoHoverPreviewImg.src = src;
        var rect = thumbEl.getBoundingClientRect();
        var left = rect.right + 12;
        var top = rect.top;
        if (left + 260 > window.innerWidth) {
            left = rect.left - 260;
        }
        if (top + 260 > window.innerHeight) {
            top = window.innerHeight - 265;
        }
        if (top < 5) top = 5;
        photoHoverPreview.style.left = left + 'px';
        photoHoverPreview.style.top = top + 'px';
        photoHoverPreview.removeAttribute('hidden');
    }

    function hidePhotoHover() {
        if (!photoHoverPreview) return;
        photoHoverPreview.setAttribute('hidden', 'hidden');
        if (photoHoverPreviewImg) photoHoverPreviewImg.src = '';
    }

    if (photoModal) {
        photoModal.addEventListener('click', function(event) {
            if (event.target === photoModal || event.target.classList.contains('ff-photo-modal__close')) {
                closePhotoModal();
            }
        });
    }

    function renderItemPhoto(item) {
        const src = resolveItemPhoto(item);
        if (src) {
            return `<div class="ff-pack-photo"><img src="${escapeHtml(src)}" alt="" loading="lazy" class="ff-pack-photo-thumb" data-photo-src="${escapeHtml(src)}"></div>`;
        }
        return '<div class="ff-pack-photo ff-pack-photo--empty">Нет фото</div>';
    }

    function formatItemRow(item) {
        if (!item) {
            return '—';
        }
        return `${item.brand || '—'} · ${item.name || item.subject || '—'}`;
    }

    function formatParameters(item) {
        if (!item) {
            return '—';
        }
        const params = [];
        if (item.size) {
            params.push(`Размер: ${item.size}`);
        }
        if (item.color) {
            params.push(`Цвет: ${item.color}`);
        }
        return params.length ? params.join(' · ') : '—';
    }

    function getStatusBadge(status) {
        switch (status) {
            case 'duplicate':
                return '<span class="ff-pack-badge ff-pack-badge--duplicate">Дубликат</span>';
            case 'issue':
                return '<span class="ff-pack-badge ff-pack-badge--issue">Проблема</span>';
            default:
                return '<span class="ff-pack-badge ff-pack-badge--ok">OK</span>';
        }
    }

    function renderSyncBadge(entry) {
        const status = entry && entry.sync_status ? String(entry.sync_status) : '';
        if (status === 'pending') {
            return '<span class="ff-pack-sync-badge ff-pack-sync-badge--pending" title="Ожидает подтверждения">⏳</span>';
        }
        if (status === 'failed') {
            const message = entry && entry.sync_error ? escapeHtml(entry.sync_error) : 'Ошибка синхронизации';
            return `<span class="ff-pack-sync-badge ff-pack-sync-badge--failed" title="${message}">⚠</span>`;
        }
        return '';
    }

    function getSourceLabel(source) {
        switch (source) {
            case 'import':
                return 'Импорт WB';
            case 'paste':
                return 'Ручной список';
            default:
                return 'Сканер';
        }
    }

    function toggleInlinePanel(name, forceOpen) {
        const panel = inlinePanels.get(name);
        if (!panel) {
            return;
        }
        const shouldOpen = typeof forceOpen === 'boolean' ? forceOpen : !panel.classList.contains('is-open');
        inlinePanels.forEach((other) => {
            if (other !== panel) {
                other.classList.remove('is-open');
            }
        });
        if (shouldOpen) {
            panel.classList.add('is-open');
            const textarea = panel.querySelector('textarea');
            if (textarea) {
                setTimeout(() => textarea.focus(), 40);
            }
        } else {
            panel.classList.remove('is-open');
        }
    }

    function closeAllInlinePanels() {
        inlinePanels.forEach((panel) => panel.classList.remove('is-open'));
    }

    function getFilteredBoxes() {
        return state.boxes.filter((box) => {
            const matchesSearch = state.filters.search
                ? box.code.toLowerCase().includes(state.filters.search)
                : true;
            const matchesStatus = state.filters.status
                ? (state.filters.status === 'active'
                    ? box.id === state.activeBoxId
                    : box.status === state.filters.status)
                : true;
            const matchesSource = state.filters.source
                ? box.kind === state.filters.source
                : true;
            return matchesSearch && matchesStatus && matchesSource;
        }).sort(compareBoxesByDisplayCode);
    }

    function updateBoxCounters() {
        boxCountTotalEl.textContent = state.boxes.length;
        boxCountOpenEl.textContent = state.boxes.filter((box) => box.status === 'open').length;
        boxCountSealedEl.textContent = state.boxes.filter((box) => box.status === 'sealed').length;
    }

    function formatBoxMenu(box) {
        return `
            <div class="ff-pack-box-dropdown${state.dropdownBoxId === box.id ? ' is-open' : ''}" data-box-menu="${box.id}">
                <button type="button" data-box-command="open" data-box-id="${box.id}">Открыть</button>
                <button type="button" data-box-command="seal" data-box-id="${box.id}">Закрыть</button>
                <button type="button" data-box-command="rename" data-box-id="${box.id}">Переименовать</button>
                <button type="button" data-box-command="comment" data-box-id="${box.id}">Комментарий</button>
                <button type="button" data-box-command="print" data-box-id="${box.id}">Печать ШК</button>
                <button type="button" data-box-command="revalidate" data-box-id="${box.id}">Перепроверить</button>
                <button type="button" data-box-command="export" data-box-id="${box.id}">Экспорт содержимого</button>
                <button type="button" data-box-command="delete" data-box-id="${box.id}">Удалить (если пустой)</button>
            </div>`;
    }

    function renderBoxes() {
        updateBoxCounters();
        const boxes = getFilteredBoxes();
        if (!boxes.length) {
            boxesListEl.innerHTML = '<p class="ff-pack-box-empty">По условиям фильтра ничего не найдено.</p>';
            return;
        }
        const fragment = boxes.map((box) => {
            const stats = getBoxStats(box);
            const isActive = box.id === state.activeBoxId;
            const statusChip = box.status === 'sealed'
                ? '<span class="ff-pack-chip ff-pack-chip--sealed">Закрыт</span>'
                : '<span class="ff-pack-chip ff-pack-chip--open">Открыт</span>';
            const sourceChip = box.kind === 'wb'
                ? '<span class="ff-pack-chip ff-pack-chip--wb">WB</span>'
                : '<span class="ff-pack-chip ff-pack-chip--local">Local</span>';
            const updatedLabel = box.updatedAt ? box.updatedAt.toLocaleString('ru-RU', {
                month: '2-digit',
                day: '2-digit',
                hour: '2-digit',
                minute: '2-digit',
            }) : '—';
            const commentHtml = box.comment ? `<div class=\"ff-pack-box-comment\" title=\"${escapeHtml(box.comment)}\">${escapeHtml(box.comment)}</div>` : '';
            const currentWarehouse = normalizeWarehouseLabel(box.targetWarehouse || '');
            const fallbackWarehouse = !currentWarehouse
                ? (warehouseFallbackMap.get((box.code || '').toString().trim().toUpperCase()) || '')
                : '';
            const displayWarehouse = currentWarehouse || fallbackWarehouse;
            const warehouseLabel = displayWarehouse ? `<div class="ff-pack-box-warehouse">Склад: ${escapeHtml(displayWarehouse)}</div>` : '';
            const warehouseWarning = (box.status === 'sealed' && !currentWarehouse) ? ' ff-pack-box-card--no-wh' : '';
            const warehouseOptions = mpWarehouses.length
                ? mpWarehouses.map((wh) => `<option value="${escapeHtml(wh)}"${currentWarehouse === wh ? ' selected' : ''}>${escapeHtml(wh)}</option>`).join('')
                : '';
            const warehouseSelect = mpWarehouses.length
                ? `<select class="ff-pack-box-wh-select" data-box-warehouse="${box.id}" title="Склад МП">
                       <option value="">Куда везём</option>
                       ${warehouseOptions}
                   </select>`
                : '';
            return `
                <article class="ff-pack-box-card${isActive ? ' is-active' : ''}${warehouseWarning}" data-box-id="${box.id}" tabindex="0">
                    <div class="ff-pack-box-card__meta">
                        <div class="ff-pack-box-code">
                            <strong>${box.code}</strong>
                            ${statusChip}
                            ${sourceChip}
                        </div>
                        ${warehouseLabel}
                        ${warehouseSelect}
                        <div class="ff-pack-box-stats">
                            <span><strong>${stats.positions}</strong> поз</span>
                            <span><strong>${stats.kiz}</strong> KIZ</span>
                            <span><strong>${stats.scans}</strong> скан</span>
                        </div>
                        <div class="ff-pack-box-stats">
                            <span>Изм.: ${updatedLabel}</span>
                        </div>
                        ${commentHtml}
                    </div>
                    <div class="ff-pack-box-menu">
                        <button type="button" data-box-menu-trigger="${box.id}" aria-label="Действия по коробу">⋮</button>
                        ${formatBoxMenu(box)}
                    </div>
                </article>`;
        }).join('');
        boxesListEl.innerHTML = fragment;
    }

    function isEntryFailed(entry) {
        return entry && entry.sync_status === 'failed';
    }

    function getBoxStats(box) {
        const stats = { scans: 0, kiz: 0, positions: 0 };
        if (!box) {
            return stats;
        }
        const positions = new Set();
        box.entries.forEach((entry) => {
            if (isEntryFailed(entry)) {
                return;
            }
            const quantity = Number(entry.quantity) || 1;
            stats.scans += quantity;
            const serials = Array.isArray(entry.kizSerials)
                ? entry.kizSerials.length
                : entry.kizSerial ? 1 : 0;
            stats.kiz += serials;
            if (entry.itemId) {
                positions.add(entry.itemId);
            }
        });
        stats.positions = positions.size;
        return stats;
    }

    function updateDistributionCounters() {
        const chips = document.querySelectorAll('[data-warehouse-packed]');
        if (!chips.length) return;
        const totals = {};
        state.boxes.forEach(function (box) {
            const wh = box.targetWarehouse || 'Без склада';
            const entries = Array.isArray(box.entries) ? box.entries : [];
            entries.forEach(function (entry) {
                if (!entry || isEntryFailed(entry)) return;
                totals[wh] = (totals[wh] || 0) + (Number(entry.quantity) || 1);
            });
        });
        chips.forEach(function (chip) {
            const wh = chip.getAttribute('data-warehouse-packed');
            const packed = totals[wh] || 0;
            const strong = chip.querySelector('strong');
            if (strong) strong.textContent = packed;
            const planChip = document.querySelector('[data-warehouse="' + wh + '"]');
            const planText = planChip ? (planChip.querySelector('strong') || {}).textContent : null;
            const plan = planText ? Number(planText) : 0;
            chip.classList.remove('ff-pack-distribution__chip--done', 'ff-pack-distribution__chip--warn', 'ff-pack-distribution__chip--empty');
            if (wh === 'Без склада') {
                chip.classList.add('ff-pack-distribution__chip--warn');
                chip.title = 'Эти единицы в коробах без склада. Назначьте склад или перенесите товар.';
            } else if (plan > 0 && packed >= plan) {
                chip.classList.add('ff-pack-distribution__chip--done');
                chip.title = 'Готово! Все ' + plan + ' шт. для этого склада упакованы.';
            } else if (packed > 0 && plan > 0) {
                chip.title = 'Упаковано ' + packed + ' из ' + plan + '. Осталось ' + (plan - packed) + ' шт.';
            } else if (plan > 0) {
                chip.classList.add('ff-pack-distribution__chip--empty');
                chip.title = 'Ещё ничего не упаковано. Нужно ' + plan + ' шт.';
            }
        });
    }

    function updateSummary() {
        const box = findBox(state.activeBoxId);
        if (!box) {
            summaryScansEl.textContent = '0';
            summaryKizEl.textContent = '0';
            summaryPositionsEl.textContent = '0';
            activeStatusEl.textContent = '—';
            updateDistributionCounters();
            return;
        }
        const stats = getBoxStats(box);
        summaryScansEl.textContent = stats.scans;
        summaryKizEl.textContent = stats.kiz;
        summaryPositionsEl.textContent = stats.positions;
        activeStatusEl.textContent = box.status === 'sealed' ? 'Закрыт' : 'В работе';
        updateDistributionCounters();
    }

    function findBox(boxId) {
        if (!boxId) {
            return null;
        }
        return state.boxes.find((box) => box.id === boxId) || null;
    }

    function updateSelectionInfo() {
        if (!selectionInfoEl) {
            return;
        }
        const count = state.selectedEntries.size;
        selectionInfoEl.textContent = count ? `Выбрано строк: ${count}.` : 'Строки не выбраны.';
    }

    async function markShippedFromPackaging() {
        const decision = (supply.decision || null);
        const isApproved = Boolean(decision && decision.status === 'in_progress');
        const hasRealAcceptance = Boolean(supply.has_real_acceptance);
        const briefStatus = String(supply.brief_status || supply.raw_status || '').trim();
        const alreadyShipped = briefStatus === 'shipped_to_wb';

        if (alreadyShipped) {
            pushToast('Поставка уже отправлена на МП.', 'info');
            return;
        }
        if (!isApproved) {
            pushToast('Нельзя отправить на МП: заявка не принята менеджером.', 'error');
            return;
        }
        if (!hasRealAcceptance) {
            pushToast('Нельзя отправить на МП: приёмка не проведена.', 'error');
            return;
        }
        if (!isFullyPackedCached) {
            pushToast('Нельзя отправить на МП: упаковка ещё не завершена.', 'error');
            return;
        }
        if (['draft', 'submitted'].includes(briefStatus)) {
            pushToast('Нельзя отправить на МП из статуса черновика/согласования.', 'error');
            return;
        }

        try {
            if (sendToMpBtn) {
                sendToMpBtn.disabled = true;
            }
            const resp = await fetch(`/admin/ff/supplies/${supplyId}/mark_shipped`, {
                method: 'POST',
                headers: { 'X-CSRF-Token': window.csrfToken || '' },
            });
            const data = await resp.json().catch(() => ({}));
            if (!resp.ok) {
                throw new Error((data && data.message) || 'Ошибка отметки отгрузки');
            }
            pushToast('Поставка отмечена как отгруженная.', 'success');
            window.setTimeout(() => {
                window.location.href = `/admin/ff/supplies/${supplyId}`;
            }, 600);
        } catch (error) {
            if (sendToMpBtn) {
                sendToMpBtn.disabled = false;
            }
            pushToast(error.message || 'Не удалось отправить на МП.', 'error');
        }
    }

    function renderEntries() {
        const box = findBox(state.activeBoxId);
        recomputeItemOverpackInfo();
        if (!box || !box.entries.length) {
            tableBodyEl.innerHTML = '<tr class="ff-pack-empty"><td colspan="15">Пока нет строк. Просканируйте код или импортируйте данные.</td></tr>';
            renderEanSummary(box);
            updatePackagingCompletion();
            return;
        }
        const usage = collectKizUsage();
        const duplicateKiz = new Set();
        usage.forEach((info, serial) => {
            if (info.count > 1) {
                duplicateKiz.add(serial);
            }
        });
        const rows = box.entries.slice().reverse().map((entry, index) => {
            const item = itemsById.get(entry.itemId);
            const orderedIndex = box.entries.length - index;
            const quantity = Number(entry.quantity) || 1;
            const kizList = Array.isArray(entry.kizSerials)
                ? entry.kizSerials
                : entry.kizSerial ? [{ serial: entry.kizSerial }] : [];
            const kizSerialsOnly = kizList.map((s) => (s && typeof s === 'object') ? s.serial : s).filter(Boolean);
            const isDuplicate = kizSerialsOnly.some((serial) => duplicateKiz.has(serial));
            const status = isDuplicate ? 'duplicate' : (entry.status || 'ok');
            const classes = [];
            if (state.highlightEntryId === entry.id) {
                classes.push('ff-pack-row--highlight');
            }
            if (status === 'duplicate') {
                classes.push('ff-pack-row--error');
            } else if (status === 'issue') {
                classes.push('ff-pack-row--warning');
            }
            const overpackInfo = getItemOverpackInfo(entry.itemId);
            let statusNote = '';
            if (overpackInfo && overpackInfo.overLimit) {
                statusNote = `<div class="ff-pack-status-note">Упаковано больше, чем принято на приёмке (${overpackInfo.packed} > ${overpackInfo.limit}).</div>`;
            } else if (overpackInfo && overpackInfo.packed === overpackInfo.limit) {
                statusNote = `<div class="ff-pack-status-note ff-pack-status-note--done">Позиция закрыта: ${overpackInfo.packed} из ${overpackInfo.limit}</div>`;
            }
            const syncBadge = renderSyncBadge(entry);
            if (overpackInfo && overpackInfo.overLimit) {
                classes.push('ff-pack-row--overlimit');
            }
            const selected = state.selectedEntries.has(entry.id) ? ' data-entry-selected="true"' : '';
            const kizCell = kizSerialsOnly.length
                ? kizSerialsOnly.map((serial) => escapeHtml(serial)).join('<br>')
                : '—';
            return `
                <tr data-entry-id="${entry.id}" class="${classes.join(' ')}"${selected}>
                    <td>${formatDateTime(entry.timestamp)}</td>
                    <td class="ff-pack-log-code">${escapeHtml(entry.displayCode || entry.gtin || '—')}</td>
                    <td>${item ? (item.seller_article || item.vendorCode || '—') : '—'}</td>
                    <td>${formatParameters(item)}</td>
                    <td>${quantity}</td>
                    <td>${getStatusBadge(status)}${syncBadge}${statusNote}</td>
                    <td class="ff-pack-log-code">${kizCell}</td>
                    <td>${orderedIndex}</td>
                    <td>${item ? (item.nmID || item.nmid || '—') : '—'}</td>
                    <td>${renderItemPhoto(item)}</td>
                    <td>${formatItemRow(item)}</td>
                    <td>${getSourceLabel(entry.source)}</td>
                    <td>${entry.operator || '—'}</td>
                    <td>${entry.comment ? escapeHtml(entry.comment) : '—'}</td>
                    <td>
                        <div class="ff-pack-actions-cell">
                            <button type="button" class="ff-pack-btn" data-entry-command="comment" data-entry-id="${entry.id}">Комментарий</button>
                            <button type="button" class="ff-pack-btn" data-entry-command="remove-kiz" data-entry-id="${entry.id}">Минус КИЗ</button>
                            <button type="button" class="ff-pack-btn" data-entry-command="decrement" data-entry-id="${entry.id}">Минус 1 шт</button>
                            <button type="button" class="ff-pack-btn ff-pack-btn--danger" data-entry-command="remove-row" data-entry-id="${entry.id}">Удалить строку</button>
                            <button type="button" class="ff-pack-btn" data-entry-command="move" data-entry-id="${entry.id}">Перенести</button>
                        </div>
                    </td>
                </tr>`;
        }).join('');
        tableBodyEl.innerHTML = rows;
        state.highlightEntryId = null;
        updateSelectionInfo();
        updatePackagingCompletion();
        renderEanSummary(box);
    }

    function renderEanSummary(box) {
        if (!eanSummaryBodyEl) {
            return;
        }
        if (!box) {
            eanSummaryBodyEl.innerHTML = '<div class="ff-pack-ean-summary__empty">Выберите короб слева, чтобы увидеть сводку.</div>';
            return;
        }
        const entries = Array.isArray(box.entries) ? box.entries : [];
        const eanRows = entries.filter((entry) => entry && entry.type === 'ean');
        if (!eanRows.length) {
            eanSummaryBodyEl.innerHTML = '<div class="ff-pack-ean-summary__empty">Нет отсканированных ШК.</div>';
            return;
        }
        const MAX_ROWS_PER_COL = 5;
        const columns = [];
        for (let idx = 0; idx < eanRows.length; idx += MAX_ROWS_PER_COL) {
            const slice = eanRows.slice(idx, idx + MAX_ROWS_PER_COL);
            const rowsHtml = slice.map((entry) => {
                const code = entry.displayCode || entry.gtin || '—';
                const qty = Number(entry.quantity) || 1;
                return `<div class="ff-pack-ean-summary__row"><span class="ff-pack-ean-summary__code">${escapeHtml(code)}</span><span class="ff-pack-ean-summary__sep">—</span><span class="ff-pack-ean-summary__qty">${qty}</span></div>`;
            }).join('');
            columns.push(`<div class="ff-pack-ean-summary__col">${rowsHtml}</div>`);
        }
        eanSummaryBodyEl.innerHTML = columns.join('');
    }

    function collectKizUsage() {
        const usage = new Map();
        state.boxes.forEach((box) => {
            box.entries.forEach((entry) => {
                if (isEntryFailed(entry)) {
                    return;
                }
                const serials = Array.isArray(entry.kizSerials)
                    ? entry.kizSerials
                    : entry.kizSerial
                        ? [{ serial: entry.kizSerial }]
                        : [];
                serials.forEach((s) => {
                    const serial = (s && typeof s === 'object') ? s.serial : s;
                    if (!serial) {
                        return;
                    }
                    if (!usage.has(serial)) {
                        usage.set(serial, { count: 0, boxIds: new Set(), boxCodes: new Set() });
                    }
                    const info = usage.get(serial);
                    info.count += 1;
                    info.boxIds.add(box.id);
                    info.boxCodes.add(box.code);
                });
            });
        });
        return usage;
    }

    function collectEntryKizSerials(entry) {
        const serials = Array.isArray(entry.kizSerials)
            ? entry.kizSerials
            : entry.kizSerial ? [entry.kizSerial] : [];
        const normalized = [];
        serials.forEach((serial) => {
            if (!serial) {
                return;
            }
            if (typeof serial === 'object') {
                if (serial.serial) {
                    normalized.push(serial.serial);
                }
                return;
            }
            normalized.push(serial);
        });
        return normalized;
    }

    function collectItemPackedTotals() {
        const totals = new Map();
        state.boxes.forEach((box) => {
            const entries = Array.isArray(box.entries) ? box.entries : [];
            entries.forEach((entry) => {
                if (isEntryFailed(entry)) {
                    return;
                }
                if (!entry || !entry.itemId) {
                    return;
                }
                const qty = Number(entry.quantity) || 1;
                totals.set(entry.itemId, (totals.get(entry.itemId) || 0) + qty);
            });
        });
        return totals;
    }

    function collectItemKizTotals() {
        const totals = new Map();
        state.boxes.forEach((box) => {
            const entries = Array.isArray(box.entries) ? box.entries : [];
            entries.forEach((entry) => {
                if (isEntryFailed(entry)) {
                    return;
                }
                if (!entry || !entry.itemId) {
                    return;
                }
                const count = collectEntryKizSerials(entry).length;
                if (!count) {
                    return;
                }
                totals.set(entry.itemId, (totals.get(entry.itemId) || 0) + count);
            });
        });
        return totals;
    }

    function hasEanForItem(itemId) {
        let found = false;
        state.boxes.forEach((box) => {
            const entries = Array.isArray(box.entries) ? box.entries : [];
            entries.forEach((entry) => {
                if (found || isEntryFailed(entry)) {
                    return;
                }
                if (entry && entry.itemId === itemId && entry.type === 'ean') {
                    found = true;
                }
            });
        });
        return found;
    }

    function getItemPackingLimit(item) {
        if (!item) {
            return null;
        }
        const raw = Number(item._ffAvailableForPacking);
        if (!Number.isFinite(raw) || raw < 0) {
            return null;
        }
        return raw;
    }

    function canPackMoreUnits(item) {
        const limit = getItemPackingLimit(item);
        if (limit === null) {
            return true;
        }
        const totals = collectItemPackedTotals();
        const currentPacked = Number(totals.get(item.id) || 0);
        return currentPacked + 1 <= limit;
    }

    function canAddKiz(item) {
        const limit = getItemPackingLimit(item);
        if (limit === null) {
            return true;
        }
        const totals = collectItemKizTotals();
        const currentKiz = Number(totals.get(item.id) || 0);
        return currentKiz + 1 <= limit;
    }

    function recomputeItemOverpackInfo() {
        const totals = collectItemPackedTotals();
        const next = new Map();
        totals.forEach((packed, itemId) => {
            const item = itemsById.get(itemId);
            if (!item) {
                return;
            }
            const limit = getItemPackingLimit(item);
            if (!Number.isFinite(limit)) {
                return;
            }
            next.set(itemId, {
                packed,
                limit,
                overLimit: packed > limit,
            });
        });
        itemOverpackMap = next;
    }

    function getItemOverpackInfo(itemId) {
        if (!itemId) {
            return null;
        }
        return itemOverpackMap.get(itemId) || null;
    }

    async function attachKizSerial(box, entry, serial, gtin, rawKiz) {
        if (!entry || !serial) {
            return;
        }
        const operatorId = state.selectedOperatorId ? Number(state.selectedOperatorId) : null;
        if (!operatorId || !Number.isFinite(operatorId) || operatorId <= 0) {
            throw new Error('Выберите оператора смены перед сканированием.');
        }
        await persistKizScanEntry({
            box_code: box.code,
            item_id: entry.itemId || null,
            type: 'kiz',
            serial,
            gtin: gtin || entry.gtin || null,
            raw_kiz: rawKiz || null,
            operator_id: operatorId,
        });
        state.highlightEntryId = entry.id;
        state.undoStack.push({ type: 'kiz', boxId: box.id, entryId: entry.id, serial });
        await refreshAuthoritativeState({ targetBoxCode: box.code });
    }

    function addBox(code, kind, options) {
        const trimmed = (code || '').trim();
        if (!trimmed) {
            return null;
        }
        const upper = trimmed.toUpperCase();
        const existing = state.boxes.find((box) => box.code.toUpperCase() === upper);
        if (existing) {
            return existing;
        }
        const box = {
            id: `${kind}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
            code: trimmed,
            kind,
            status: options?.status || 'open',
            updatedAt: new Date(),
            entries: [],
        };
        state.boxes.push(box);
        saveBoxesState();
        // Ensure server-side FFBox exists
        try {
            fetch(`${API_BASE}/box`, {
                method: 'POST', credentials: 'same-origin',
                headers: { 'Content-Type': 'application/json', ...CSRF_HEADER },
                body: JSON.stringify({ code })
            }).catch(() => {});
        } catch (e) {}
        return box;
    }

    function findBoxByCode(code) {
        if (!code) {
            return null;
        }
        const upper = code.trim().toUpperCase();
        return state.boxes.find((box) => box.code.toUpperCase() === upper) || null;
    }

    function updateBoxTimestamp(box) {
        if (box) {
            box.updatedAt = new Date();
        }
    }

    function setActiveBox(boxId) {
        const box = findBox(boxId);
        if (!box) {
            state.activeBoxId = null;
            state.selectedEntries.clear();
            renderEntries();
            renderBoxes();
            updateSummary();
            updateSelectionInfo();
            saveActiveBox();
            return;
        }
        state.activeBoxId = box.id;
        state.selectedEntries.clear();
        renderEntries();
        renderBoxes();
        updateSummary();
        updateSelectionInfo();
        saveActiveBox();
        focusScanner();
        showFeedback(`Короб ${box.code} активирован.`, 'success');
    }

    function appendEntry(box, item, payload) {
        const now = new Date();
        if (payload.type === 'ean') {
            const canonicalScan = canonicalGtin(payload.gtin);
            const existing = box.entries.find((entry) => entry.type === 'ean'
                && entry.itemId === item.id
                && canonicalGtin(entry.gtin) === canonicalScan);
            if (existing) {
                existing.quantity = (Number(existing.quantity) || 1) + 1;
                existing.timestamp = now;
                existing.displayCode = payload.display;
                if (!Array.isArray(existing.kizSerials)) {
                    existing.kizSerials = [];
                }
                state.highlightEntryId = existing.id;
                updateBoxTimestamp(box);
                state.undoStack.push({ type: 'increment', boxId: box.id, entryId: existing.id });
                saveBoxesState();
                return { entry: existing, created: false };
            }
        }
        const entry = {
            id: `entry-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
            boxId: box.id,
            itemId: item.id,
            type: payload.type,
            displayCode: payload.display,
            kizSerial: payload.serial || null,
            gtin: payload.gtin,
            quantity: 1,
            status: 'ok',
            source: payload.source || 'scan',
            operator: payload.operator || supply.user || 'Смена',
            comment: '',
            timestamp: now,
            kizSerials: [],
            backing_scan_ids: [],
            client_uid: null,
            sync_status: '',
            sync_error: '',
            scan_id: null,
            server_ts: null,
        };
        box.entries.push(entry);
        if (payload.type === 'kiz' && payload.serial) {
            state.kizIndex.set(payload.serial, { boxId: box.id, entryId: entry.id });
        }
        state.highlightEntryId = entry.id;
        updateBoxTimestamp(box);
        state.undoStack.push({ type: 'append', boxId: box.id, entryId: entry.id });
        saveBoxesState();
        return { entry, created: true };
    }

    function normalizeKizSerial(value) {
        if (!value) {
            return '';
        }
        if (typeof value === 'object') {
            return String(value.serial || '').trim();
        }
        return String(value || '').trim();
    }

    async function removeEntryKiz(entryId) {
        const box = findBox(state.activeBoxId);
        if (!box) {
            return;
        }
        const entry = box.entries.find((row) => row.id === entryId);
        if (!entry) {
            return;
        }
        if (!Array.isArray(entry.kizSerials) || entry.kizSerials.length === 0) {
            pushToast('В строке нет КИЗ.', 'info');
            return;
        }
        const serials = collectEntryKizSerials(entry);
        const serial = normalizeKizSerial(serials[serials.length - 1]);
        if (!serial) {
            pushToast('Не удалось определить КИЗ для удаления.', 'error');
            showFeedback('Не удалось определить КИЗ для удаления.', 'error');
            return;
        }
        const result = await deleteKizScans([serial], box.code);
        if (!result || result.success === false) {
            showFeedback('Не удалось удалить КИЗ.', 'error');
            return;
        }
        if (!result.deleted) {
            pushToast('КИЗ не найден в БД для удаления.', 'error');
            showFeedback('КИЗ не найден в БД для удаления.', 'error');
            return;
        }
        try {
            await refreshAuthoritativeState();
            showFeedback('КИЗ удалён.', 'success');
            pushLog({ status: 'success', message: 'КИЗ удалён', code: serial });
        } catch (error) {
            pushToast(error.message || 'Не удалось обновить состояние упаковки.', 'error');
            showFeedback(error.message || 'Не удалось обновить состояние упаковки.', 'error');
        }
    }

    async function removeEntryRow(entryId) {
        const box = findBox(state.activeBoxId);
        if (!box) {
            return;
        }
        const entry = box.entries.find((row) => row.id === entryId);
        if (!entry) {
            return;
        }
        if (entry.type === 'ean' && !collectEntryScanIds(entry).length && !collectEntryKizSerials(entry).length) {
            pushToast('EAN строка ещё не синхронизирована с сервером.', 'error');
            showFeedback('EAN строка ещё не синхронизирована с сервером.', 'error');
            return;
        }
        if (isPersistedEanEntry(entry)) {
            try {
                const serials = collectEntryKizSerials(entry);
                if (serials.length) {
                    const kizResult = await deleteKizScans(serials, box.code);
                    if (!kizResult || kizResult.success === false) {
                        throw new Error('Не удалось удалить КИЗ строки.');
                    }
                }
                const payload = await mutateEanScans('delete', collectEntryScanIds(entry));
                applyServerState(payload.state);
                showFeedback('Строка удалена.', 'success');
                pushLog({ status: 'success', message: 'EAN строка удалена', code: entry.gtin || entry.displayCode });
            } catch (error) {
                pushToast(error.message || 'Не удалось удалить строку EAN.', 'error');
                showFeedback(error.message || 'Не удалось удалить строку EAN.', 'error');
            }
            return;
        }
        const serials = collectEntryKizSerials(entry);
        if (serials.length) {
            const result = await deleteKizScans(serials, box.code);
            if (!result || result.success === false) {
                showFeedback('Не удалось удалить строку КИЗ.', 'error');
                return;
            }
            if (!result.deleted) {
                pushToast('Строка КИЗ не найдена в БД для удаления.', 'error');
                showFeedback('Строка КИЗ не найдена в БД для удаления.', 'error');
                return;
            }
            try {
                await refreshAuthoritativeState();
                showFeedback('Строка удалена.', 'success');
                pushLog({ status: 'success', message: 'Строка удалена', code: entry.gtin || entry.displayCode });
            } catch (error) {
                pushToast(error.message || 'Не удалось обновить состояние упаковки.', 'error');
                showFeedback(error.message || 'Не удалось обновить состояние упаковки.', 'error');
            }
            return;
        }
        pushToast('Для этой строки нет persisted scan_id.', 'error');
        showFeedback('Для этой строки нет persisted scan_id.', 'error');
    }

    async function decrementEntry(entryId) {
        const box = findBox(state.activeBoxId);
        if (!box) {
            return;
        }
        const entry = box.entries.find((row) => row.id === entryId);
        if (!entry) {
            return;
        }
        if (entry.type === 'ean' && !collectEntryScanIds(entry).length && !collectEntryKizSerials(entry).length) {
            pushToast('EAN строка ещё не синхронизирована с сервером.', 'error');
            showFeedback('EAN строка ещё не синхронизирована с сервером.', 'error');
            return;
        }
        if (isPersistedEanEntry(entry)) {
            const currentQty = Number(entry.quantity) || collectEntryScanIds(entry).length || 1;
            try {
                const serials = collectEntryKizSerials(entry);
                if (serials.length && serials.length >= currentQty) {
                    const serial = serials[serials.length - 1];
                    const kizResult = await deleteKizScans([serial], box.code);
                    if (!kizResult || kizResult.success === false || !kizResult.deleted) {
                        throw new Error('Не удалось уменьшить КИЗ внутри товарной строки.');
                    }
                }
                const payload = await mutateEanScans('decrement', collectEntryScanIds(entry));
                applyServerState(payload.state);
                if (currentQty <= 1) {
                    showFeedback('Строка удалена.', 'success');
                    pushLog({ status: 'success', message: 'EAN строка удалена', code: entry.gtin || entry.displayCode });
                } else {
                    showFeedback(`EAN ${entry.gtin || entry.displayCode} уменьшен. Осталось ${Math.max(currentQty - 1, 0)}.`, 'success');
                    pushLog({ status: 'success', message: 'EAN уменьшен', code: entry.gtin || entry.displayCode });
                }
            } catch (error) {
                pushToast(error.message || 'Не удалось уменьшить EAN.', 'error');
                showFeedback(error.message || 'Не удалось уменьшить EAN.', 'error');
            }
            return;
        }
        pushToast('Строка ещё не синхронизирована с сервером.', 'error');
        showFeedback('Строка ещё не синхронизирована с сервером.', 'error');
    }

    function removeEntry(entryId, options = {}) {
        const box = findBox(state.activeBoxId);
        if (!box) {
            return;
        }
        const idx = box.entries.findIndex((entry) => entry.id === entryId);
        if (idx === -1) {
            return;
        }
        const entry = box.entries[idx];
        const currentQty = Number(entry.quantity) || 1;
        if (entry.type === 'ean' && currentQty > 1 && !options.force) {
            entry.quantity = currentQty - 1;
            entry.timestamp = new Date();
            updateSummary();
            renderEntries();
            renderBoxes();
            showFeedback(`EAN ${entry.gtin} уменьшен. Осталось ${entry.quantity}.`, 'success');
            pushLog({ status: 'success', message: 'EAN уменьшен', code: entry.gtin });
            saveBoxesState();
            return;
        }
        const serials = collectEntryKizSerials(entry);
        box.entries.splice(idx, 1);
        serials.forEach((serial) => state.kizIndex.delete(serial));
        if (serials.length) {
            deleteKizScans(serials, box.code);
        }
        updateSummary();
        renderEntries();
        renderBoxes();
        showFeedback('Строка удалена.', 'success');
        pushLog({ status: 'success', message: 'Строка удалена', code: entry.gtin || entry.displayCode });
        updateSelectionInfo();
        saveBoxesState();
    }

    function clearBoxEntries(box) {
        if (!box || !Array.isArray(box.entries)) {
            return;
        }
        const serials = [];
        box.entries.forEach((entry) => {
            const entrySerials = collectEntryKizSerials(entry);
            entrySerials.forEach((serial) => state.kizIndex.delete(serial));
            serials.push(...entrySerials);
        });
        box.entries = [];
        if (serials.length) {
            deleteKizScans(serials, box.code);
        }
    }

    function handleUndo() {
        const payload = state.undoStack.pop();
        if (!payload) {
            pushToast('Отменять нечего.', 'info');
            return;
        }
        const box = findBox(payload.boxId);
        if (!box) {
            return;
        }
        if (payload.type === 'append') {
            const idx = box.entries.findIndex((entry) => entry.id === payload.entryId);
            if (idx !== -1) {
                const [removed] = box.entries.splice(idx, 1);
                const serials = collectEntryKizSerials(removed);
                serials.forEach((serial) => state.kizIndex.delete(serial));
                if (serials.length) {
                    deleteKizScans(serials, box.code);
                }
            }
        }
        if (payload.type === 'increment') {
            const entry = box.entries.find((item) => item.id === payload.entryId);
            if (entry) {
                entry.quantity = Math.max(1, (Number(entry.quantity) || 1) - 1);
            }
        }
        if (payload.type === 'kiz') {
            const entry = box.entries.find((item) => item.id === payload.entryId);
            if (entry && Array.isArray(entry.kizSerials)) {
                entry.kizSerials = entry.kizSerials.filter((serial) => serial !== payload.serial);
                state.kizIndex.delete(payload.serial);
                deleteKizScans([payload.serial], box.code);
            }
        }
        renderEntries();
        renderBoxes();
        updateSummary();
        saveBoxesState();
        showFeedback('Последнее действие отменено.', 'success');
    }

    function parseGS1(value) {
        const cleaned = value.replace(/\s+/g, '');
        const withoutPrefix = cleaned.startsWith(']d2') ? cleaned.slice(3) : cleaned;
        const result = {};
        let index = 0;
        while (index < withoutPrefix.length) {
            if (withoutPrefix[index] === '(') {
                const end = withoutPrefix.indexOf(')', index);
                if (end === -1) {
                    break;
                }
                const ai = withoutPrefix.slice(index + 1, end);
                index = end + 1;
                let data = '';
                while (index < withoutPrefix.length) {
                    const charCode = withoutPrefix.charCodeAt(index);
                    if (withoutPrefix[index] === '(' || charCode === 29) {
                        if (charCode === 29) {
                            index += 1;
                        }
                        break;
                    }
                    data += withoutPrefix[index];
                    index += 1;
                }
                if (data) {
                    result[ai] = data;
                }
                continue;
            }
            if (/\d/.test(withoutPrefix[index])) {
                const ai = withoutPrefix.slice(index, index + 2);
                if (!/\d{2}/.test(ai)) {
                    break;
                }
                index += 2;
                let data = '';
                const fixedLength = ai === '01' ? 14 : null;
                if (fixedLength !== null) {
                    data = withoutPrefix.slice(index, index + fixedLength);
                    index += fixedLength;
                } else {
                    while (index < withoutPrefix.length) {
                        const charCode = withoutPrefix.charCodeAt(index);
                        if (charCode === 29 || withoutPrefix[index] === '(') {
                            if (charCode === 29) {
                                index += 1;
                            }
                            break;
                        }
                        data += withoutPrefix[index];
                        index += 1;
                    }
                }
                if (data) {
                    result[ai] = data;
                }
                continue;
            }
            if (withoutPrefix.charCodeAt(index) === 29) {
                index += 1;
                continue;
            }
            index += 1;
        }
        if (result['01'] && result['21']) {
            return { gtin: result['01'], serial: result['21'] };
        }
        return null;
    }

    function parseScannerValue(raw) {
        const value = (raw || '').trim();
        if (!value) {
            return null;
        }
        const boxUuid = value.match(/^FFB[-_]?([A-Za-z0-9-]+)$/i);
        if (boxUuid) {
            return { type: 'box_uuid', uuid: boxUuid[1] };
        }
        const boxCode = value.match(/^WB[_-]?(\d{7,})$/i);
        if (boxCode) {
            return { type: 'box', code: `WB_${boxCode[1]}` };
        }
        const numeric = value.match(/^[0-9]{12,14}$/);
        if (numeric) {
            return { type: 'ean', gtin: numeric[0], display: numeric[0] };
        }
        const digitsOnly = value.replace(/\D+/g, '');
        if (digitsOnly.length >= 12 && digitsOnly.length <= 14) {
            return { type: 'ean', gtin: digitsOnly, display: digitsOnly };
        }
        const parsed = parseGS1(value);
        if (parsed) {
            return { type: 'kiz', gtin: parsed.gtin, serial: parsed.serial, display: value };
        }
        return null;
    }

    async function handleBoxUuidScan(uuid) {
        const normalized = normalizeUuid(uuid);
        if (!normalized) {
            return;
        }
        let boxId = boxUuidIndex.get(normalized);
        if (!boxId) {
            await ensureBoxUuidIndex();
        }
        boxId = boxUuidIndex.get(normalized);
        if (!boxId) {
            showFeedback('Короб не найден в этой поставке.', 'error');
            pushToast('Короб не найден', 'error');
            pushLog({ status: 'error', message: 'Короб не найден', code: `FFB-${uuid}` });
            playScanError('scanner.error.code_unrecognized');
            return;
        }
        const uiBox = findBox(boxId);
        if (!uiBox) {
            showFeedback('Короб есть в БД, но не найден в списке. Обновите страницу.', 'error');
            pushToast('Короб не найден в списке', 'error');
            pushLog({ status: 'error', message: 'Короб не найден в списке', code: `FFB-${uuid}` });
            return;
        }
        setActiveBox(uiBox.id);
        scrollBoxIntoView(uiBox.id);
        pushToast(`Короб ${uiBox.code} активирован`, 'success');
        pushLog({ status: 'success', message: 'Короб активирован', code: uiBox.code });
        if (typeof FFUISound !== 'undefined') FFUISound.play('scanner.scan_ok');
    }

    function findItemByGtin(gtin) {
        if (!gtin) {
            return null;
        }
        var result = itemsByGtin.get(gtin) || itemsByGtin.get(canonicalGtin(gtin)) || null;
        if (result) {
            return result;
        }
        // GTIN-14: strip indicator digit → lookup as 13-digit EAN
        var digits = normalizeDigits(gtin);
        if (digits.length === 14) {
            var base13 = digits.slice(1);
            result = itemsByGtin.get(base13) || itemsByGtin.get(canonicalGtin(base13)) || null;
        }
        return result;
    }

    async function processScan(rawValue, extra = {}) {
        const parsed = parseScannerValue(rawValue);
        if (!parsed) {
            showFeedback('Код не читается. Проверьте, что сканируете правильную этикетку.', 'error');
            pushToast('Код не читается. Проверьте, что сканируете правильную этикетку.', 'error');
            pushLog({ status: 'error', message: 'Не распознан', code: rawValue || '—' });
            playScanError('scanner.error.item_not_found');
            return;
        }

        if (parsed.type === 'box_uuid') {
            await handleBoxUuidScan(parsed.uuid);
            return;
        }

        if (parsed.type === 'box') {
            const normalized = parsed.code.toUpperCase();
            const existingBox = findBoxByCode(normalized);
            if (existingBox) {
                setActiveBox(existingBox.id);
                renderBoxes();
                saveActiveBox();
                showFeedback(`Короб ${existingBox.code} активирован.`, 'success');
                pushToast(`Короб ${existingBox.code} активирован`, 'success');
                pushLog({ status: 'success', message: 'Короб активирован', code: existingBox.code });
                return;
            }
            const createdBox = addBox(normalized, 'wb', { status: 'open' });
            if (createdBox) {
                setActiveBox(createdBox.id);
                renderBoxes();
                saveBoxesState();
                saveActiveBox();
                showFeedback(`Короб ${createdBox.code} добавлен и выбран.`, 'success');
                pushToast(`Короб ${createdBox.code} добавлен`, 'success');
                pushLog({ status: 'success', message: 'Короб добавлен', code: createdBox.code });
            } else {
                showFeedback('Не удалось добавить короб.', 'error');
                pushToast('Короб не добавлен', 'error');
            }
            return;
        }

        const box = findBox(state.activeBoxId);
        if (!box) {
            showFeedback('Сначала выберите короб слева.', 'error');
            pushToast('Сначала выберите короб слева.', 'error');
            pushLog({ status: 'error', message: 'Нет активного короба', code: parsed.display });
            if (typeof FFUISound !== 'undefined') FFUISound.play('scanner.scan_error');
            return;
        }
        if (box.status === 'sealed') {
            showFeedback('Этот короб закрыт. Используйте другой.', 'error');
            pushToast('Этот короб закрыт. Используйте другой.', 'error');
            pushLog({ status: 'error', message: 'Короб закрыт', code: parsed.display });
            if (typeof FFUISound !== 'undefined') FFUISound.play('scanner.scan_error');
            return;
        }

        let item = findItemByGtin(parsed.gtin);
        if (!item && parsed.type !== 'kiz') {
            showFeedback('Этого кода нет в поставке.', 'error');
            pushToast('Этого кода нет в поставке.', 'error');
            pushLog({ status: 'error', message: 'Товар не найден', code: parsed.display });
            if (typeof FFUISound !== 'undefined') FFUISound.play('scanner.scan_error');
            return;
        }

        if (parsed.type === 'kiz') {
            // Guard: reject KIZ with Cyrillic characters (wrong keyboard layout)
            if (/[А-Яа-яЁё]/.test(parsed.serial)) {
                showFeedback('КИЗ должен быть в латинице. Переключите раскладку на EN и повторите скан.', 'error');
                pushToast('Найдена кириллица в коде. Переключите раскладку.', 'error');
                pushLog({ status: 'error', message: 'Кириллица в КИЗ', code: parsed.serial });
                playScanError('scanner.error.kiz_cyrillic');
                return;
            }

            if (state.kizIndex.has(parsed.serial)) {
                showFeedback('Этот код уже был в этой поставке.', 'error');
                pushToast('Этот код уже был в этой поставке.', 'error');
                pushLog({ status: 'error', message: 'Дубликат КИЗ', code: parsed.display });
                playScanError('scanner.error.kiz_duplicate');
                return;
            }

            const activeResolution = resolveActiveProductEntry(box);
            let targetEntry = activeResolution.entry;
            let activeContext = activeResolution.context;

            // KIZ GTIN не обязан совпадать с EAN товара в поставке.
            // EAN определяет тип товара, KIZ — уникальная маркировка единицы.
            // Если есть активный контекст (оператор сканировал EAN), КИЗ
            // прикрепляется к активному товару без валидации GTIN.
            if (targetEntry && activeContext) {
                item = itemsById.get(activeContext.item_id) || findItemByGtin(activeContext.gtin) || null;
            }
            if (!targetEntry) {
                const fallback = resolveDeterministicKizFallback(box, parsed.gtin);
                if (fallback.entry && fallback.item) {
                    targetEntry = fallback.entry;
                    item = fallback.item;
                    setBoxActiveProductContext(box, targetEntry, fallback.entry.gtin || parsed.gtin);
                    saveBoxesState();
                    activeContext = getBoxActiveProductContext(box);
                } else {
                    sendDebugEvent('client_blocked_scan', {
                        reason: fallback.ambiguous ? 'ambiguous_kiz_parent' : 'missing_active_product_context',
                        scan_type: 'kiz',
                        kiz_serial: parsed.serial,
                        gtin: parsed.gtin,
                        box_code: box ? box.code : null,
                        box_entries_count: box ? (box.entries || []).length : 0,
                    });
                    showFeedback(KIZ_REQUIRE_EAN_MESSAGE, 'error');
                    pushToast(KIZ_REQUIRE_EAN_MESSAGE, 'error');
                    pushLog({ status: 'error', message: fallback.ambiguous ? 'Неоднозначный родитель для КИЗ' : 'Нет активного товара для КИЗ', code: parsed.serial });
                    playScanError('scanner.error.workflow');
                    return;
                }
            }

            if (!item || !targetEntry) {
                sendDebugEvent('client_blocked_scan', {
                    reason: 'no_item_for_kiz',
                    scan_type: 'kiz',
                    kiz_serial: parsed.serial,
                    gtin: parsed.gtin,
                    box_code: box ? box.code : null,
                    box_entries_count: box ? (box.entries || []).length : 0,
                });
                showFeedback(KIZ_REQUIRE_EAN_MESSAGE, 'error');
                pushToast(KIZ_REQUIRE_EAN_MESSAGE, 'error');
                pushLog({ status: 'error', message: 'Нет EAN для КИЗ', code: parsed.serial });
                playScanError('scanner.error.workflow');
                return;
            }

            // NOTE: Removed hasEanForItem(item.id) check - server validates EAN via ff_scans table
            // Client-side state.boxes is unreliable due to race conditions (debounced PUT, tab close)
            if (!canAddKiz(item)) {
                sendDebugEvent('client_blocked_scan', {
                    reason: 'kiz_limit_exceeded',
                    scan_type: 'kiz',
                    item_id: item.id,
                    item_ean: item.ean,
                    can_add_kiz_result: canAddKiz(item),
                    kiz_serial: parsed.serial,
                    box_code: box ? box.code : null,
                });
                const msg = 'Превышен лимит КИЗ для товара';
                showFeedback(msg, 'error');
                pushToast(msg, 'error');
                pushLog({ status: 'error', message: msg, code: parsed.serial });
                playScanError('scanner.error.workflow');
                return;
            }

            if (!collectEntryScanIds(targetEntry).length) {
                showFeedback('Сначала дождитесь сохранения строки товара, затем сканируйте КИЗ.', 'error');
                pushToast('Строка товара ещё сохраняется. Повторите скан через секунду.', 'error');
                pushLog({ status: 'error', message: 'Товарная строка ещё не сохранена', code: parsed.serial });
                playScanError('scanner.error.workflow');
                return;
            }

            try {
                await attachKizSerial(
                    box,
                    targetEntry,
                    parsed.serial,
                    activeContext ? activeContext.gtin : (targetEntry.gtin || parsed.gtin || null),
                    rawValue,
                );
                showFeedback(`КИЗ ${parsed.serial} добавлен в ${box.code}.`, 'success');
                pushToast(`КИЗ ${parsed.serial} добавлен.`, 'success');
                pushLog({ status: 'success', message: 'КИЗ добавлен', code: parsed.serial });
                if (typeof FFUISound !== 'undefined') FFUISound.play('scanner.scan_ok');
            } catch (error) {
                pushToast(error.message || 'Не удалось сохранить КИЗ.', 'error');
                showFeedback(error.message || 'Не удалось сохранить КИЗ.', 'error');
                pushLog({ status: 'error', message: error.message || 'КИЗ не сохранён', code: parsed.serial });
                playScanError('scanner.error.workflow');
            }
            return;
        }

        if (!canPackMoreUnits(item)) {
            const _lim = getItemPackingLimit(item);
            const _packed = Number((collectItemPackedTotals()).get(item.id) || 0);
            const _msg = `Упаковано ${_packed} из ${_lim}. Лимит из приёмки. Увеличьте число в приёмке, чтобы продолжить.`;
            showFeedback(_msg, 'error');
            pushToast(_msg, 'error');
            pushLog({ status: 'error', message: 'Превышен лимит упаковки', code: parsed.display || parsed.gtin });
            if (typeof FFUISound !== 'undefined') FFUISound.play('scanner.scan_error');
            return;
        }

        const { entry, created } = appendEntry(box, item, { ...parsed, source: extra.source || 'scan', operator: extra.operator });
        setBoxActiveProductContext(box, entry, parsed.gtin || entry.gtin || entry.displayCode || null);
        const clientUid = markEntrySyncPending(entry);
        renderEntries();
        renderBoxes();
        updateSummary();
        saveBoxesState();
        // Persist EAN to server (best effort). Operator is required on backend.
        const operatorId = state.selectedOperatorId ? Number(state.selectedOperatorId) : null;
        if (!operatorId || !Number.isFinite(operatorId) || operatorId <= 0) {
            const msg = 'Выберите оператора смены перед сканированием.';
            showFeedback(msg, 'error');
            pushToast(msg, 'error');
            pushLog({ status: 'error', message: 'Оператор смены не выбран', code: parsed.gtin || parsed.display || '' });
            return;
        }
        try {
            const gtin = parsed.gtin;
            persistScanEntry({
                box_code: box.code,
                item_id: entry.itemId || (item && item.id) || null,
                type: 'ean',
                ean: gtin,
                gtin,
                operator_id: operatorId,
            }, clientUid);
        } catch (e) {}
        const quantity = Number(entry.quantity) || 1;
        if (created) {
            showFeedback(`EAN ${parsed.gtin} добавлен в ${box.code}.`, 'success');
            pushToast(`EAN ${parsed.gtin} добавлен.`, 'success');
            pushLog({ status: 'success', message: 'EAN добавлен', code: parsed.gtin });
        } else {
            showFeedback(`EAN ${parsed.gtin} повторно сканирован. Количество: ${quantity}.`, 'success');
            pushToast(`EAN ${parsed.gtin}: ${quantity} шт.`, 'success');
            pushLog({ status: 'success', message: `EAN увеличен (${quantity})`, code: parsed.gtin });
        }
        if (typeof FFUISound !== 'undefined') FFUISound.play('scanner.scan_ok');
    }

    function submitPastePanel() {
        const panel = inlinePanels.get('paste');
        if (!panel) {
            return;
        }
        const textarea = panel.querySelector('[data-paste-input]');
        if (!textarea) {
            return;
        }
        const lines = textarea.value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
        if (!lines.length) {
            showFeedback('Список пуст — нечего добавлять.', 'error');
            return;
        }
        const added = [];
        lines.forEach((line) => {
            const normalized = line.replace(/\s+/g, '').toUpperCase();
            if (!normalized) {
                return;
            }
            const finalCode = normalized.startsWith('WB') ? normalized : `WB_${normalized}`;
            const box = addBox(finalCode, 'wb', { status: 'open' });
            if (box && !added.includes(box)) {
                added.push(box);
            }
        });
        textarea.value = '';
        closeAllInlinePanels();
        renderBoxes();
        if (added.length) {
            setActiveBox(added[0].id);
            showFeedback(`Добавлено ${added.length} коробов из списка.`, 'success');
            pushToast(`Добавлено ${added.length} коробов`, 'success');
        } else {
            showFeedback('Новые номера не найдены — возможно, они уже были добавлены.', 'error');
            pushToast('Короба уже существуют', 'error');
        }
        saveBoxesState();
    }

    function upsertPackageBox(pkg) {
        if (!pkg || typeof pkg !== 'object') {
            return null;
        }
        const rawCode = (pkg.code || pkg.packageCode || pkg.label || '').toString().trim();
        if (!rawCode) {
            return null;
        }
        let box = findBoxByCode(rawCode);
        const isNew = !box;
        if (!box) {
            box = addBox(rawCode, 'wb', { status: 'open' });
        } else {
            box.kind = 'wb';
            box.status = 'open';
        }
        if (!box) {
            return null;
        }

        clearBoxEntries(box);

        const barcodes = Array.isArray(pkg.barcodes) ? pkg.barcodes : [];
        const unmatched = [];
        let matched = 0;

        barcodes.forEach((record) => {
            const rawValue = (record && typeof record === 'object')
                ? (record.barcode ?? record.code ?? record.value)
                : record;
            const displayCode = String(rawValue || '').trim();
            if (!displayCode) {
                return;
            }
            const canonical = canonicalGtin(displayCode);
            const fallback = normalizeDigits(displayCode);
            let relatedItem = null;
            if (canonical) {
                relatedItem = itemsByGtin.get(canonical);
            }
            if (!relatedItem && fallback) {
                relatedItem = itemsByGtin.get(fallback);
            }
            if (!relatedItem) {
                unmatched.push(displayCode);
                return;
            }
            const qtyRaw = record && typeof record === 'object' ? record.quantity : null;
            let qty = Number(qtyRaw);
            if (!Number.isFinite(qty) || qty <= 0) {
                qty = 1;
            }
            const { entry, created } = appendEntry(box, relatedItem, {
                type: 'ean',
                gtin: canonical || fallback || displayCode,
                display: displayCode,
                source: 'wb-import',
                operator: state.selectedOperatorLabel || null,
            });
            if (!entry) {
                unmatched.push(displayCode);
                return;
            }
            if (created) {
                entry.quantity = qty;
            } else {
                const current = Number(entry.quantity) || 1;
                entry.quantity = current - 1 + qty;
            }
            entry.source = 'wb-import';
            entry.timestamp = new Date();
            matched += qty;
        });

        updateBoxTimestamp(box);

        return {
            box,
            added: isNew,
            matched,
            unmatched,
        };
    }

    async function submitImportPanel() {
        if (importInFlight) {
            return;
        }
        importInFlight = true;
        showFeedback('Импортируем короба из WB...', 'info');
        try {
            const response = await fetch(`${API_BASE}/package/import`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'X-CSRF-Token': window.csrfToken || '',
                },
                credentials: 'same-origin',
                body: JSON.stringify({ batch: importBatchCounter + 1 }),
            });

            let data = null;
            try {
                data = await response.json();
            } catch (error) {
                console.warn('FF packaging: WB import returned invalid JSON', error);
            }

            if (!response.ok || !data || data.status !== 'ok') {
                const errorMessage = data && data.message
                    ? data.message
                    : 'Не удалось импортировать короба из WB.';
                showFeedback(errorMessage, 'error');
                pushToast(errorMessage, 'error');
                return;
            }

            const packages = Array.isArray(data.packages) ? data.packages : [];
            if (!packages.length) {
                closeAllInlinePanels();
                showFeedback('WB вернул пустой список коробов.', 'error');
                pushToast('Новые короба не найдены', 'error');
                return;
            }

            const newBoxes = [];
            const touchedBoxes = [];
            const unmatchedLog = [];
            let totalMatched = 0;

            packages.forEach((pkg) => {
                const result = upsertPackageBox(pkg);
                if (!result || !result.box) {
                    return;
                }
                touchedBoxes.push(result.box.id);
                if (result.added) {
                    newBoxes.push(result.box.id);
                }
                totalMatched += result.matched;
                if (result.unmatched.length) {
                    unmatchedLog.push({
                        code: result.box.code,
                        barcodes: result.unmatched,
                    });
                }
            });

            if (!touchedBoxes.length) {
                closeAllInlinePanels();
                showFeedback('Короба из WB уже были добавлены.', 'info');
                pushToast('Короба WB уже в списке', 'info');
                return;
            }

            closeAllInlinePanels();
            state.selectedEntries.clear();
            if (newBoxes.length) {
                state.activeBoxId = newBoxes[0];
            } else if (!state.activeBoxId) {
                state.activeBoxId = touchedBoxes[0];
            }
            renderBoxes();
            renderEntries();
            updateSummary();
            updateSelectionInfo();
            saveBoxesState();
            focusScanner();

            importBatchCounter += 1;

            showFeedback(`Импортировано коробов: ${touchedBoxes.length}.`, 'success');
            pushToast(`Импортировано коробов: ${touchedBoxes.length}`, 'success');
            pushLog({
                status: 'success',
                message: `WB импорт: ${totalMatched} шт.`,
                code: data.supply_number || 'WB',
            });
            unmatchedLog.forEach((entry) => {
                pushLog({
                    status: 'warning',
                    message: `Не найдены позиции для ${entry.code}`,
                    code: entry.barcodes.join(', '),
                });
            });
        } catch (error) {
            console.error('FF packaging: WB import failed', error);
            showFeedback('Не удалось импортировать короба из WB.', 'error');
            pushToast('Импорт WB завершился ошибкой', 'error');
        } finally {
            importInFlight = false;
        }
    }

    async function sealBox(boxId) {
        const box = findBox(boxId);
        if (!box || box.status === 'sealed') {
            return;
        }
        const usage = collectKizUsage();
        const conflicts = [];
        usage.forEach((info, serial) => {
            if (info.count > 1 && info.boxIds.has(box.id)) {
                conflicts.push({ serial, codes: Array.from(info.boxCodes) });
            }
        });
        if (conflicts.length) {
            const details = conflicts.map((conflict) => `${conflict.serial} → ${conflict.codes.join(', ')}`).join('; ');
            showFeedback(`Нельзя закрыть короб. Дубликаты КИЗ: ${details}.`, 'error');
            pushToast('Обнаружены дубликаты КИЗ', 'error');
            pushLog({ status: 'error', message: 'Дубликат КИЗ при закрытии', code: conflicts.map((conflict) => conflict.serial).join(', ') });
            return;
        }
        const dbBoxId = await resolveDbBoxIdByCode(box.code);
        if (!dbBoxId) {
            showFeedback('Короб не найден в базе. Обновите страницу упаковки.', 'error');
            pushToast('Короб не найден в БД', 'error');
            return;
        }
        try {
            const resp = await fetch(`/api/boxes/${encodeURIComponent(dbBoxId)}/close`, {
                method: 'POST',
                headers: CSRF_HEADER,
                credentials: 'same-origin',
            });
            if (resp.status === 409) {
                const data = await resp.json();
                const blockers = (data && data.blocking_issues) ? data.blocking_issues.join('; ') : 'Есть блокирующие ошибки';
                showFeedback(`Нельзя закрыть короб. ${blockers}`, 'error');
                pushToast('Короб не закрыт', 'error');
                return;
            }
            if (!resp.ok) {
                const text = await resp.text();
                showFeedback(text || 'Не удалось закрыть короб.', 'error');
                pushToast('Ошибка закрытия короба', 'error');
                return;
            }
            box.status = 'sealed';
            updateBoxTimestamp(box);
            renderBoxes();
            updateSummary();
            showFeedback(`Короб ${box.code} закрыт.`, 'success');
            pushToast(`Короб ${box.code} закрыт`, 'success');
            saveBoxesState();
        } catch (error) {
            showFeedback('Не удалось закрыть короб.', 'error');
            pushToast('Ошибка закрытия короба', 'error');
        }
    }

    async function openBox(boxId) {
        const box = findBox(boxId);
        if (!box) {
            return;
        }
        const dbBoxId = await resolveDbBoxIdByCode(box.code);
        if (!dbBoxId) {
            showFeedback('Короб не найден в базе. Обновите страницу упаковки.', 'error');
            pushToast('Короб не найден в БД', 'error');
            return;
        }
        try {
            const resp = await fetch(`/api/boxes/${encodeURIComponent(dbBoxId)}/reopen`, {
                method: 'POST',
                headers: CSRF_HEADER,
                credentials: 'same-origin',
            });
            if (!resp.ok) {
                const text = await resp.text();
                showFeedback(text || 'Не удалось открыть короб.', 'error');
                pushToast('Ошибка открытия короба', 'error');
                return;
            }
            box.status = 'open';
            updateBoxTimestamp(box);
            renderBoxes();
            updateSummary();
            showFeedback(`Короб ${box.code} открыт.`, 'success');
            pushToast(`Короб ${box.code} открыт`, 'success');
            saveBoxesState();
        } catch (error) {
            showFeedback('Не удалось открыть короб.', 'error');
            pushToast('Ошибка открытия короба', 'error');
        }
    }

    function deleteBox(boxId) {
        const index = state.boxes.findIndex((box) => box.id === boxId);
        if (index === -1) {
            return;
        }
        const box = state.boxes[index];
        if (box.entries.length) {
            showFeedback('Короб не пустой — удаление запрещено.', 'error');
            pushToast('Короб содержит позиции', 'error');
            return;
        }
        state.boxes.splice(index, 1);
        if (state.activeBoxId === boxId) {
            state.activeBoxId = null;
        }
        renderBoxes();
        renderEntries();
        updateSummary();
        saveBoxesState();
        saveActiveBox();
        showFeedback(`Короб ${box.code} удалён.`, 'success');
        pushToast(`Короб ${box.code} удалён`, 'success');
    }

    function createLocalBox() {
        const code = getNextLocalBoxCode();
        const box = addBox(code, 'local', { status: 'open' });
        if (box) {
            renderBoxes();
            setActiveBox(box.id);
            // Persist immediately to avoid UI confusion and race with older responses
            persistPackagingState();
        }
    }

    function toggleDropdown(boxId) {
        state.dropdownBoxId = state.dropdownBoxId === boxId ? null : boxId;
        renderBoxes();
    }

    function closeExportModal() {
        if (!exportModal) {
            return;
        }
        exportModal.remove();
        exportModal = null;
        document.removeEventListener('keydown', handleExportKeydown);
    }

    function handleExportKeydown(event) {
        if (event.key === 'Escape') {
            event.preventDefault();
            closeExportModal();
        }
    }

    function downloadPackagingExport(fields, boxId, format) {
        const payload = {
            fields,
            format: (format || 'xlsx').toLowerCase(),
        };
        if (boxId) {
            payload.box_id = boxId;
        }
        fetch(`${API_BASE}/export`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'X-CSRF-Token': window.csrfToken || '',
            },
            credentials: 'same-origin',
            body: JSON.stringify(payload),
        })
            .then(async (response) => {
                if (!response.ok) {
                    const text = await response.text();
                    let message = 'Не удалось выгрузить файл';
                    if (text) {
                        try {
                            const data = JSON.parse(text);
                            if (data && data.message) {
                                message = data.message;
                            }
                        } catch (error) {
                            message = text;
                        }
                    }
                    throw new Error(message);
                }
                return response.blob();
            })
            .then((blob) => {
                const url = window.URL.createObjectURL(blob);
                const link = document.createElement('a');
                const stamp = new Date().toISOString().replace(/[:.]/g, '-');
                const postfix = boxId ? `_box_${boxId}` : '';
                link.href = url;
                let ext = (format || 'xlsx').toLowerCase();
                if (ext === 'excel' || ext === 'wb') ext = 'xlsx';
                link.download = `supply_${supplyId}${postfix}_${stamp}.${ext}`;
                document.body.appendChild(link);
                link.click();
                link.remove();
                window.URL.revokeObjectURL(url);
                pushToast('Файл выгружен', 'success');
            })
            .catch((error) => {
                pushToast(error.message || 'Ошибка при выгрузке', 'error');
            });
    }

    function openExportModal(boxId) {
        closeExportModal();
        const overlay = document.createElement('div');
        overlay.className = 'ff-pack-export-overlay';

        const modal = document.createElement('div');
        modal.className = 'ff-pack-export-modal';

        const title = document.createElement('h2');
        title.textContent = boxId ? `Выгрузка короба ${boxId}` : 'Выгрузка поставки';
        modal.appendChild(title);

        // === Блок 1. Тип выгрузки (radio) ===
        const formatSection = document.createElement('div');
        formatSection.className = 'ff-pack-export-section ff-pack-export-section--format';
        const formatTitle = document.createElement('div');
        formatTitle.className = 'ff-pack-export-section__title';
        formatTitle.textContent = 'Тип файла';
        formatSection.appendChild(formatTitle);
        const formatList = document.createElement('div');
        formatList.className = 'ff-pack-export-formats';
        EXPORT_FORMATS.forEach((fmt, idx) => {
            const label = document.createElement('label');
            label.className = 'ff-pack-export-fmt';
            const radio = document.createElement('input');
            radio.type = 'radio';
            radio.name = 'ff-pack-export-fmt';
            radio.value = fmt.id;
            radio.checked = idx === 0;
            radio.dataset.exportFormat = fmt.id;
            label.appendChild(radio);
            const text = document.createElement('span');
            text.className = 'ff-pack-export-fmt__text';
            const nameEl = document.createElement('span');
            nameEl.className = 'ff-pack-export-fmt__name';
            nameEl.textContent = fmt.label;
            const hintEl = document.createElement('span');
            hintEl.className = 'ff-pack-export-fmt__hint';
            hintEl.textContent = fmt.hint ? ' — ' + fmt.hint : '';
            text.appendChild(nameEl);
            text.appendChild(hintEl);
            label.appendChild(text);
            formatList.appendChild(label);
        });
        formatSection.appendChild(formatList);
        modal.appendChild(formatSection);

        // === Блок 2. Визуальный разделитель ===
        const divider = document.createElement('div');
        divider.className = 'ff-pack-export-divider';
        modal.appendChild(divider);

        // === Блок 3. Содержимое файла (чекбоксы или WB-состав) ===
        const contentSection = document.createElement('div');
        contentSection.className = 'ff-pack-export-section ff-pack-export-section--content';
        const contentTitle = document.createElement('div');
        contentTitle.className = 'ff-pack-export-section__title';
        contentTitle.textContent = 'Содержимое файла';
        contentSection.appendChild(contentTitle);
        const contentBody = document.createElement('div');
        contentBody.className = 'ff-pack-export-content-body';
        contentSection.appendChild(contentBody);
        modal.appendChild(contentSection);

        function renderCheckboxes() {
            contentBody.innerHTML = '';
            const list = document.createElement('div');
            list.className = 'ff-pack-export-list';
            EXPORT_FIELDS.forEach((field) => {
                const id = `ff-pack-export-${field.id}`;
                const wrapper = document.createElement('label');
                wrapper.className = 'ff-pack-export-option';
                const checkbox = document.createElement('input');
                checkbox.type = 'checkbox';
                checkbox.value = field.id;
                checkbox.id = id;
                checkbox.checked = Boolean(field.default);
                checkbox.dataset.exportField = field.id;
                wrapper.appendChild(checkbox);
                const span = document.createElement('span');
                span.textContent = field.label;
                wrapper.appendChild(span);
                list.appendChild(wrapper);
            });
            contentBody.appendChild(list);
        }

        function renderWbInfo() {
            contentBody.innerHTML = '';
            const info = document.createElement('div');
            info.className = 'ff-pack-export-wbinfo';
            const lead = document.createElement('div');
            lead.className = 'ff-pack-export-wbinfo__lead';
            lead.textContent = 'Файл WB содержит фиксированные колонки:';
            info.appendChild(lead);
            const ul = document.createElement('ul');
            ul.className = 'ff-pack-export-wbinfo__list';
            WB_FIXED_COLUMNS.forEach((col) => {
                const li = document.createElement('li');
                li.textContent = col;
                ul.appendChild(li);
            });
            info.appendChild(ul);
            const note = document.createElement('div');
            note.className = 'ff-pack-export-wbinfo__note';
            note.textContent = 'Выбор полей недоступен для WB-формата.';
            info.appendChild(note);
            contentBody.appendChild(info);
        }

        function applyFormat(fmt) {
            if (fmt === 'wb') {
                renderWbInfo();
            } else {
                renderCheckboxes();
            }
        }

        formatList.querySelectorAll('input[type="radio"][data-export-format]').forEach((input) => {
            input.addEventListener('change', () => {
                if (input.checked) {
                    applyFormat(input.value);
                }
            });
        });
        applyFormat('xlsx');

        // === Блок 4. Actions ===
        const actions = document.createElement('div');
        actions.className = 'ff-pack-export-actions';

        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'ff-pack-btn';
        cancelBtn.textContent = 'Отмена';
        cancelBtn.addEventListener('click', () => closeExportModal());
        actions.appendChild(cancelBtn);

        const submitBtn = document.createElement('button');
        submitBtn.type = 'button';
        submitBtn.className = 'ff-pack-btn ff-pack-btn--primary';
        submitBtn.textContent = 'Скачать';
        submitBtn.addEventListener('click', () => {
            const fmtInput = modal.querySelector('input[type="radio"][data-export-format]:checked');
            const fmt = fmtInput ? fmtInput.value : 'xlsx';

            if (fmt === 'wb') {
                closeExportModal();
                downloadPackagingExport([], boxId, fmt);
                return;
            }

            const selected = [];
            modal.querySelectorAll('input[type="checkbox"][data-export-field]').forEach((input) => {
                if (input.checked) {
                    selected.push(input.value);
                }
            });
            if (!selected.length) {
                pushToast('Выберите хотя бы одно поле', 'error');
                return;
            }
            closeExportModal();
            downloadPackagingExport(selected, boxId, fmt);
        });
        actions.appendChild(submitBtn);

        modal.appendChild(actions);
        overlay.appendChild(modal);
        overlay.addEventListener('click', (event) => {
            if (event.target === overlay) {
                closeExportModal();
            }
        });

        document.body.appendChild(overlay);
        exportModal = overlay;
        document.addEventListener('keydown', handleExportKeydown);
        submitBtn.focus();
    }

    function closePrintModal() {
        if (!activePrintModal) {
            return;
        }
        document.body.removeChild(activePrintModal);
        activePrintModal = null;
        document.removeEventListener('keydown', handlePrintKeydown);
        document.body.style.overflow = '';
    }

    function handlePrintKeydown(event) {
        if (event.key === 'Escape') {
            closePrintModal();
        }
    }

    async function openBoxPrintModal(target) {
        if (!PRINT_MODAL_TPL) {
            try {
                const { boxes } = await fetchSupplyBoxes();
                const resolved = resolvePrintCodes(boxes, target);
                if (!resolved.codes.length) {
                    pushToast(resolved.error || 'Короб не найден для печати.', 'error');
                    return;
                }
                const codesParam = resolved.codes.length ? `&codes=${encodeURIComponent(resolved.codes.join(','))}` : '';
                const url = `/ff/print/barcodes?kind=box&supply_id=${encodeURIComponent(supplyId)}&format=code128&label=58x40&view=preview${codesParam}`;
                window.open(url, '_blank');
            } catch (error) {
                pushToast(error.message || 'Не удалось получить список коробов', 'error');
            }
            return;
        }
        closePrintModal();
        const modal = PRINT_MODAL_TPL.content.firstElementChild.cloneNode(true);
        const title = modal.querySelector('h2');
        const closeBtns = modal.querySelectorAll('[data-print-close], [data-print-cancel]');
        const confirmBtn = modal.querySelector('[data-print-confirm]');
        const printerSel = modal.querySelector('[data-print-field="printer"]');
        const labelSel = modal.querySelector('[data-print-field="label"]');
        const formatSel = modal.querySelector('[data-print-field="format"]');
        const modeInputs = Array.from(modal.querySelectorAll('input[name="print-mode"]'));
        const tsplWarn = modal.querySelector('[data-tspl-warning]');
        const warehouseWrap = modal.querySelector('[data-print-warehouse-wrap]');
        const warehouseCheckbox = modal.querySelector('[data-print-warehouse]');
        let warehousePayload = { payload: {}, available: false };
        if (title && target && target.boxCode) {
            title.textContent = `Печать ШК короба ${target.boxCode}`;
        }
        const preset = loadPrintPreset();
        if (printerSel) printerSel.value = preset.printer;
        if (labelSel) labelSel.value = preset.label;
        if (formatSel) {
            formatSel.value = 'code128';
            formatSel.disabled = true;
        }
        if (modeInputs.length) {
            const found = modeInputs.find(r => r.value === preset.mode);
            if (found) found.checked = true;
        }

        const printerAvailable = !!(window.ffPrinterConfig && window.ffPrinterConfig.send_enabled);
        function updateConfirmState() {
            const selected = modeInputs.find(r => r.checked)?.value || 'browser';
            if (selected === 'tspl_send' && !printerAvailable) {
                if (tsplWarn) tsplWarn.style.display = '';
                confirmBtn.disabled = true;
            } else {
                if (tsplWarn) tsplWarn.style.display = 'none';
                confirmBtn.disabled = false;
            }
        }
        modeInputs.forEach(r => r.addEventListener('change', updateConfirmState));
        updateConfirmState();

        if (warehouseWrap && warehouseCheckbox) {
            warehouseCheckbox.checked = false;
            warehouseCheckbox.disabled = true;
            fetchSupplyBoxes()
                .then(({ boxes }) => {
                    warehousePayload = buildWarehousePayload(boxes, target);
                    if (!warehousePayload.available) {
                        warehouseWrap.style.display = 'none';
                        return;
                    }
                    warehouseCheckbox.checked = true;
                    warehouseCheckbox.disabled = false;
                })
                .catch(() => {
                    warehouseWrap.style.display = 'none';
                });
        }

        confirmBtn.addEventListener('click', async () => {
            const nextPreset = {
                printer: (printerSel && printerSel.value) || 'xprinter_tspl_203',
                label: (labelSel && labelSel.value) || '58x40',
                format: 'code128',
                mode: (modeInputs.find(r => r.checked)?.value) || 'browser',
            };
            savePrintPreset(nextPreset);
            let boxesPayload;
            try {
                boxesPayload = await fetchSupplyBoxes();
            } catch (error) {
                pushToast(error.message || 'Не удалось получить список коробов', 'error');
                return;
            }
            const boxes = boxesPayload && Array.isArray(boxesPayload.boxes) ? boxesPayload.boxes : [];
            const missing = boxesPayload && Array.isArray(boxesPayload.missing) ? boxesPayload.missing : [];
            if (missing.length) {
                pushToast(`Короба из упаковки без записи в БД: ${missing.join(', ')}`, 'info');
            }
            if (!boxes.length) {
                pushToast('Короба не найдены для печати.', 'info');
                return;
            }
            const resolved = resolvePrintCodes(boxes, target);
            const codes = resolved.codes;
            if (!codes.length) {
                pushToast(resolved.error || 'Нет коробов с UUID для печати.', 'error');
                return;
            }
            if (!(warehousePayload && warehousePayload.available)) {
                warehousePayload = buildWarehousePayload(boxes, target);
            }
            const printWarehouse = warehouseCheckbox && !warehouseCheckbox.disabled && warehouseCheckbox.checked;
            const warehouseMap = printWarehouse ? warehousePayload.payload : {};
            const warehouseParam = printWarehouse && Object.keys(warehouseMap || {}).length
                ? `&print_warehouse=1&warehouse_map=${encodeURIComponent(JSON.stringify(warehouseMap))}`
                : '';
            if (nextPreset.mode === 'browser') {
                const codesParam = target ? `&codes=${encodeURIComponent(codes.join(','))}` : '';
                const url = `/ff/print/barcodes?kind=box&supply_id=${encodeURIComponent(supplyId)}`
                    + `&format=code128&label=${encodeURIComponent(nextPreset.label)}&view=preview${codesParam}${warehouseParam}`;
                window.open(url, '_blank');
            } else if (nextPreset.mode === 'tspl_file') {
                const url = `/ff/print/tspl?codes=${encodeURIComponent(codes.join(','))}`
                    + `&format=code128&label=${encodeURIComponent(nextPreset.label)}`;
                window.open(url, '_blank');
            } else if (nextPreset.mode === 'tspl_send') {
                try {
                    const resp = await fetch('/ff/print/tspl/send', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': window.csrfToken || '' },
                        body: JSON.stringify({ codes, format: 'code128', label: nextPreset.label })
                    });
                    const data = await resp.json();
                    if (!resp.ok || !data.ok) throw new Error((data && data.error) || 'Ошибка отправки на принтер');
                    pushToast(`Отправлено на принтер: ${data.printed || codes.length}`, 'success');
                } catch (err) {
                    pushToast((err && err.message) || 'Ошибка отправки на принтер', 'error');
                }
            }
            closePrintModal();
        });

        modal.addEventListener('click', (event) => {
            if (event.target === modal) {
                closePrintModal();
            }
        });
        closeBtns.forEach((b) => b.addEventListener('click', closePrintModal));

        document.body.appendChild(modal);
        activePrintModal = modal;
        document.addEventListener('keydown', handlePrintKeydown);
        document.body.style.overflow = 'hidden';
    }
    async function handleBoxCommand(command, boxId) {
        const box = findBox(boxId);
        if (!box) {
            return;
        }
        switch (command) {
            case 'open':
                await openBox(boxId);
                break;
            case 'seal':
                await sealBox(boxId);
                break;
            case 'rename':
                { const newName = window.prompt('Введите новый номер короба', box.code);
                    if (newName && newName.trim()) {
                        box.code = newName.trim();
                        updateBoxTimestamp(box);
                        renderBoxes();
                        showFeedback(`Короб переименован в ${box.code}.`, 'success');
                    }
                }
                break;
            case 'comment': {
                const current = box.comment || '';
                const value = window.prompt('Комментарий к коробу:', current);
                if (value !== null) {
                    box.comment = value.trim();
                    updateBoxTimestamp(box);
                    renderBoxes();
                    saveBoxesState();
                }
                break;
            }
            case 'print':
                openBoxPrintModal({ boxId: box.id, boxCode: box.code });
                break;
            case 'revalidate':
                pushToast('Перепроверка содержимого будет реализована позже.', 'info');
                break;
            case 'export':
                openExportModal(boxId);
                break;
            case 'delete':
                deleteBox(boxId);
                break;
            default:
                break;
        }
        state.dropdownBoxId = null;
        renderBoxes();
    }

    function handleSelectionToggle(row) {
        const entryId = row.dataset.entryId;
        if (!entryId) {
            return;
        }
        if (state.selectedEntries.has(entryId)) {
            state.selectedEntries.delete(entryId);
            row.removeAttribute('data-entry-selected');
        } else {
            state.selectedEntries.add(entryId);
            row.setAttribute('data-entry-selected', 'true');
        }
        // Переключить activeProductContext на выбранную EAN-строку,
        // чтобы следующие КИЗ шли к ней без повторного сканирования EAN.
        var box = findBox(state.activeBoxId);
        if (box) {
            var entry = (box.entries || []).find(function(e) { return e && e.id === entryId; });
            if (entry && entry.type === 'ean' && entry.itemId) {
                setBoxActiveProductContext(box, entry, entry.gtin || entry.displayCode || null);
                saveBoxesState();
            }
        }
        updateSelectionInfo();
    }

    async function removeSelectedEntries() {
        if (!state.selectedEntries.size) {
            pushToast('Строки не выбраны.', 'info');
            return;
        }
        let box = findBox(state.activeBoxId);
        if (!box) {
            return;
        }
        const ids = Array.from(state.selectedEntries);
        const selectedEntries = box.entries.filter((entry) => ids.includes(entry.id));
        const unsyncedEanEntries = selectedEntries.filter((entry) =>
            entry
            && entry.type === 'ean'
            && !collectEntryScanIds(entry).length
        );
        if (unsyncedEanEntries.length) {
            pushToast('Среди выбранных есть EAN строки без синхронизации с сервером.', 'error');
            showFeedback('Среди выбранных есть EAN строки без синхронизации с сервером.', 'error');
            return;
        }
        const eanEntries = selectedEntries.filter((entry) => isPersistedEanEntry(entry));
        const eanScanIds = [];
        eanEntries.forEach((entry) => {
            collectEntryScanIds(entry).forEach((scanId) => {
                if (!eanScanIds.includes(scanId)) {
                    eanScanIds.push(scanId);
                }
            });
        });
        const kizSerials = [];
        selectedEntries.forEach((entry) => {
            collectEntryKizSerials(entry).forEach((serial) => {
                if (serial && !kizSerials.includes(serial)) {
                    kizSerials.push(serial);
                }
            });
        });
        if (eanScanIds.length) {
            try {
                await mutateEanScans('delete', eanScanIds);
            } catch (error) {
                pushToast(error.message || 'Не удалось удалить выбранные EAN строки.', 'error');
                showFeedback(error.message || 'Не удалось удалить выбранные EAN строки.', 'error');
                return;
            }
        }
        if (kizSerials.length) {
            const result = await deleteKizScans(kizSerials, box.code);
            if (!result || result.success === false) {
                showFeedback('Не удалось удалить выбранные строки КИЗ.', 'error');
                return;
            }
            if (!result.deleted) {
                pushToast('Выбранные КИЗ не найдены в БД для удаления.', 'error');
                showFeedback('Выбранные КИЗ не найдены в БД для удаления.', 'error');
                return;
            }
        }
        try {
            await refreshAuthoritativeState();
            state.selectedEntries.clear();
            updateSelectionInfo();
            pushToast(`Удалено ${ids.length} строк.`, 'success');
            showFeedback(`Удалено ${ids.length} строк.`, 'success');
        } catch (error) {
            pushToast(error.message || 'Не удалось обновить состояние упаковки.', 'error');
            showFeedback(error.message || 'Не удалось обновить состояние упаковки.', 'error');
        }
    }

    async function handleMassMove(entryId = null) {
        const box = findBox(state.activeBoxId);
        if (!box) {
            return;
        }
        let entries = [];
        if (entryId) {
            const single = box.entries.find((entry) => entry && entry.id === entryId);
            if (single) {
                entries = [single];
            }
        } else if (state.selectedEntries.size) {
            entries = box.entries.filter((entry) => entry && state.selectedEntries.has(entry.id));
        }
        if (!entries.length) {
            pushToast('Строки не выбраны для переноса.', 'info');
            return;
        }
        const unsyncedEntries = entries.filter((entry) => !collectRowScanIds(entry).length);
        if (unsyncedEntries.length) {
            pushToast('Есть строки без persisted scan_id. Дождитесь синхронизации.', 'error');
            showFeedback('Есть строки без persisted scan_id. Дождитесь синхронизации.', 'error');
            return;
        }
        const targetRaw = window.prompt('Введите номер короба назначения:', '');
        const targetBoxCode = String(targetRaw || '').trim();
        if (!targetBoxCode) {
            return;
        }
        const currentCode = String(box.code || '').trim().toUpperCase();
        if (targetBoxCode.toUpperCase() === currentCode) {
            pushToast('Выбран текущий короб.', 'info');
            return;
        }
        const scanIds = [];
        entries.forEach((entry) => {
            collectRowScanIds(entry).forEach((scanId) => {
                if (!scanIds.includes(scanId)) {
                    scanIds.push(scanId);
                }
            });
        });
        try {
            const payload = await movePersistedScans(scanIds, targetBoxCode);
            applyServerState(payload.state, { render: false });
            const targetBox = findBoxByCode(payload.target_box_code || targetBoxCode);
            if (targetBox) {
                state.activeBoxId = targetBox.id;
            }
            state.selectedEntries.clear();
            renderAuthoritativeState();
            pushToast(`Перенесено строк: ${entries.length}.`, 'success');
            showFeedback(`Перенос в короб ${payload.target_box_code || targetBoxCode} выполнен.`, 'success');
        } catch (error) {
            pushToast(error.message || 'Не удалось перенести строки.', 'error');
            showFeedback(error.message || 'Не удалось перенести строки.', 'error');
        }
    }

    /**
     * Collect EAN/GTIN codes for printing from selected rows or active box.
     * I-1: Only selected rows or current box entries — never whole supply.
     */
    function collectPrintCodes() {
        var entries = [];
        if (state.selectedEntries.size) {
            // Use selected entries
            var activeBox = findBox(state.activeBoxId);
            if (activeBox && Array.isArray(activeBox.entries)) {
                entries = activeBox.entries.filter(function(e) {
                    return e && state.selectedEntries.has(e.id);
                });
            }
        } else {
            // Fallback: all entries of the active box
            var activeBox = findBox(state.activeBoxId);
            if (activeBox && Array.isArray(activeBox.entries)) {
                entries = activeBox.entries;
            }
        }
        // Collect unique EAN/GTIN from ean-type entries
        var seen = {};
        var codes = [];
        entries.forEach(function(e) {
            if (!e || e.type !== 'ean') return;
            var code = (e.gtin || e.displayCode || '').trim();
            if (code && code !== '—' && !seen[code]) {
                seen[code] = true;
                codes.push(code);
            }
        });
        return codes;
    }

    function openItemPrintPreview(withKiz) {
        var codes = collectPrintCodes();
        if (!codes.length) {
            pushToast('Выберите строки или откройте короб с товарами.', 'info');
            return;
        }
        var url = '/ff/print/barcodes?view=preview'
            + '&supply_id=' + encodeURIComponent(supplyId)
            + '&codes=' + encodeURIComponent(codes.join(','))
            + '&label=58x40&format=auto';
        if (withKiz) {
            url += '&with_kiz=1';
        }
        window.open(url, '_blank');
    }

    function handleSelectionPrint() {
        openItemPrintPreview(false);
    }

    function handleSelectionPrintKiz() {
        openItemPrintPreview(true);
    }

    async function handleClick(event) {
        // Close info popover on click outside
        if (selectionInfoPopup && !selectionInfoPopup.hidden) {
            const infoWrap = event.target.closest('[data-selection-info-wrap]');
            if (!infoWrap) {
                selectionInfoPopup.hidden = true;
            }
        }

        const actionButton = event.target.closest('[data-action]');
        if (actionButton) {
            const action = actionButton.dataset.action;
            switch (action) {
                case 'box-create':
                    createLocalBox();
                    break;
                case 'box-import':
                    toggleInlinePanel('import');
                    break;
                case 'box-paste':
                    toggleInlinePanel('paste');
                    break;
                case 'box-change':
                    toggleInlinePanel('import', false);
                    toggleInlinePanel('paste', false);
                    const searchInput = boxFilterInputs.get('search');
                    if (searchInput) {
                        searchInput.focus();
                    }
                    showFeedback('Введите номер или выберите короб слева.', 'info');
                    break;
                case 'box-print':
                    openBoxPrintModal();
                    break;
                case 'export-supply':
                    openExportModal(null);
                    break;
                case 'mark-shipped':
                    markShippedFromPackaging();
                    break;
                default:
                    break;
            }
            return;
        }

        const inlineClose = event.target.closest('[data-inline-close]');
        if (inlineClose) {
            toggleInlinePanel(inlineClose.dataset.inlineClose, false);
            return;
        }

        const inlineSubmit = event.target.closest('[data-inline-submit]');
        if (inlineSubmit) {
            const kind = inlineSubmit.dataset.inlineSubmit;
            if (kind === 'paste') {
                submitPastePanel();
            }
            if (kind === 'import') {
                submitImportPanel();
            }
            return;
        }

        const selectionAction = event.target.closest('[data-selection-action]');
        if (selectionAction) {
            const command = selectionAction.dataset.selectionAction;
            if (command === 'remove') {
                await removeSelectedEntries();
            }
            if (command === 'move') {
                await handleMassMove();
            }
            if (command === 'print') {
                handleSelectionPrint();
            }
            if (command === 'print-kiz') {
                handleSelectionPrintKiz();
            }
            return;
        }

        const infoToggle = event.target.closest('[data-selection-info-toggle]');
        if (infoToggle && selectionInfoPopup) {
            selectionInfoPopup.hidden = !selectionInfoPopup.hidden;
            return;
        }

        const boxCard = event.target.closest('[data-box-id]');
        if (boxCard && !event.target.closest('[data-box-menu-trigger]') && !event.target.closest('[data-box-menu]') && !event.target.closest('[data-box-warehouse]')) {
            setActiveBox(boxCard.dataset.boxId);
            return;
        }

        const menuTrigger = event.target.closest('[data-box-menu-trigger]');
        if (menuTrigger) {
            toggleDropdown(menuTrigger.dataset.boxMenuTrigger);
            return;
        }

        const menuCommand = event.target.closest('[data-box-command]');
        if (menuCommand) {
            await handleBoxCommand(menuCommand.dataset.boxCommand, menuCommand.dataset.boxId);
            return;
        }

        const entryCommand = event.target.closest('[data-entry-command]');
        if (entryCommand) {
            const entryId = entryCommand.dataset.entryId;
            if (entryCommand.dataset.entryCommand === 'remove-kiz') {
                await removeEntryKiz(entryId);
            }
            if (entryCommand.dataset.entryCommand === 'decrement') {
                await decrementEntry(entryId);
            }
            if (entryCommand.dataset.entryCommand === 'remove-row') {
                await removeEntryRow(entryId);
            }
            if (entryCommand.dataset.entryCommand === 'move') {
                await handleMassMove(entryId);
            }
            if (entryCommand.dataset.entryCommand === 'comment') {
                const box = findBox(state.activeBoxId);
                if (!box) return;
                const entry = box.entries.find((e) => e.id === entryId);
                if (!entry) return;
                const value = window.prompt('Комментарий к строке:', entry.comment || '');
                if (value !== null) {
                    entry.comment = value.trim();
                    renderEntries();
                    saveBoxesState();
                }
            }
            return;
        }

        const row = event.target.closest('tr[data-entry-id]');
        if (row && !event.target.closest('button') && !event.target.closest('.ff-pack-photo-thumb')) {
            handleSelectionToggle(row);
            return;
        }

        // Photo click opens modal
        const photoThumb = event.target.closest('.ff-pack-photo-thumb');
        if (photoThumb && photoThumb.dataset.photoSrc) {
            openPhotoModal(photoThumb.dataset.photoSrc);
            return;
        }

        state.dropdownBoxId = null;
        renderBoxes();

        if (selectionInfoPopup && selectionInfoWrap && !selectionInfoWrap.contains(event.target)) {
            selectionInfoPopup.hidden = true;
        }
    }

    function handleBoxFilters() {
        state.filters.search = (boxFilterInputs.get('search')?.value || '').trim().toLowerCase();
        state.filters.status = boxFilterInputs.get('status')?.value || '';
        state.filters.source = boxFilterInputs.get('source')?.value || '';
        renderBoxes();
    }

    // Минимальная длина serial для KIZ (AI 21 содержит ~13 символов до AI 91)
    var MIN_KIZ_SERIAL_LENGTH = 13;

    function handleScannerKeydown(event) {
        if (event.key !== 'Enter') {
            return;
        }
        // Блокируем Enter сразу (чтобы не создавал newline), но читаем value отложенно
        event.preventDefault();

        var keydownValueLen = (scannerInput.value || '').length;
        var keydownTimestamp = performance.now();

        // requestAnimationFrame даёт браузеру время обработать все pending input events
        // Это устраняет race condition когда keydown Enter приходит до последних символов
        window.requestAnimationFrame(function() {
            var value = scannerInput.value || '';
            var rafTimestamp = performance.now();

            // === DEBUG LOG для Enter (включен по умолчанию, выключить: localStorage.setItem('FF_SCAN_DEBUG','0')) ===
            if (localStorage.getItem('FF_SCAN_DEBUG') !== '0') {
                var hexFirst20 = value.slice(0, 20).split('').map(function(c) {
                    return c.charCodeAt(0).toString(16).padStart(2, '0');
                }).join(' ');
                var hexLast20 = value.slice(-20).split('').map(function(c) {
                    return c.charCodeAt(0).toString(16).padStart(2, '0');
                }).join(' ');
                console.log('[SCAN_DEBUG] Enter processing:', {
                    keydownValueLen: keydownValueLen,
                    rafValueLen: value.length,
                    deltaSinceKeydown: (rafTimestamp - keydownTimestamp).toFixed(2) + 'ms',
                    hexFirst20: hexFirst20 || '(empty)',
                    hexLast20: value.length > 20 ? hexLast20 : '(same)',
                    valueTruncated: value.length > 80 ? value.slice(0, 40) + '...' + value.slice(-40) : value
                });
            }
            // === END DEBUG ===

            // Очищаем input ТОЛЬКО после чтения финального value
            scannerInput.value = '';

            var parsed = parseScannerValue(value);
            var rawKiz = value || '';

            // Защита от коротких/неполных сканов KIZ
            if (parsed && parsed.type === 'kiz') {
                var serialLen = (parsed.serial || '').length;
                if (!rawKiz && serialLen < MIN_KIZ_SERIAL_LENGTH) {
                    var msg = 'Код считался не полностью. Сканируйте ещё раз.';
                    showFeedback(msg, 'error');
                    pushToast('Код неполный. Повторите скан.', 'error');
                    pushLog({ status: 'error', message: 'Неполный КИЗ: ' + serialLen + ' симв.', code: value.slice(0, 30) || '' });
                    playScanError('scanner.error.kiz_short');
                    focusScanner();
                    return;
                }
            }

            if (parsed && parsed.type === 'box_uuid') {
                processScan(value, {});
                focusScanner();
                return;
            }

            var operatorId = state.selectedOperatorId ? Number(state.selectedOperatorId) : null;
            if (!operatorId || !Number.isFinite(operatorId) || operatorId <= 0) {
                var msg = 'Выберите оператора смены перед сканированием.';
                showFeedback(msg, 'error');
                pushToast(msg, 'error');
                pushLog({ status: 'error', message: 'Оператор смены не выбран', code: value || '' });
                focusScanner();
                return;
            }

            var extra = {};
            if (state.selectedOperatorLabel) {
                extra.operator = state.selectedOperatorLabel;
            }
            processScan(value, extra);
            focusScanner();
        });
    }

    function handleGlobalKeydown(event) {
        if (event.key === 'Escape') {
            closeAllInlinePanels();
            state.dropdownBoxId = null;
            renderBoxes();
            focusScanner();
            return;
        }
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
            event.preventDefault();
            handleUndo();
            return;
        }
        if (event.key === 'Delete') {
            removeSelectedEntries();
            return;
        }
    }

    function hydrateExistingEntries() {
        state.kizIndex.clear();
        state.boxes.forEach((box) => {
            if (!Array.isArray(box.entries)) {
                box.entries = [];
                return;
            }
            box.entries = box.entries.map((entry) => {
                const serials = Array.isArray(entry.kizSerials)
                    ? entry.kizSerials
                    : entry.kizSerial
                        ? [{ serial: entry.kizSerial }]
                        : entry.serial
                            ? [{ serial: entry.serial }]
                            : [];
                const hydrated = {
                    id: entry.id || `entry-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
                    boxId: box.id,
                    itemId: entry.itemId || entry.goodsId || entry.itemID || null,
                    type: normalizeHydratedEntryType(entry.type),
                    displayCode: entry.displayCode || entry.gtin || entry.barcode || '—',
                    gtin: entry.gtin || entry.barcode || null,
                    quantity: Number(entry.quantity) || 1,
                    status: entry.status || 'ok',
                    source: entry.source || 'import',
                    operator: entry.operator || supply.user || 'Смена',
                    comment: entry.comment || '',
                    timestamp: entry.timestamp ? new Date(entry.timestamp) : new Date(),
                    kizSerials: serials.map((s) => (s && typeof s === 'object') ? { serial: s.serial, gtin: s.gtin || entry.gtin || null } : { serial: s, gtin: entry.gtin || null }),
                    backing_scan_ids: collectEntryScanIds(entry),
                    kiz_scan_ids: collectEntryKizScanIds(entry),
                    row_scan_ids: Array.isArray(entry.row_scan_ids)
                        ? entry.row_scan_ids.slice()
                        : Array.isArray(entry.rowScanIds)
                            ? entry.rowScanIds.slice()
                            : collectRowScanIds(entry),
                    client_uid: entry.client_uid || entry.clientUid || null,
                    sync_status: entry.sync_status || entry.syncStatus || (entry.scan_id || entry.scanId ? 'confirmed' : ''),
                    sync_error: entry.sync_error || entry.syncError || '',
                    scan_id: entry.scan_id || entry.scanId || null,
                    server_ts: entry.server_ts || entry.serverTs || null,
                };
                hydrated.kizSerials.forEach((s) => {
                    const serial = s && typeof s === 'object' ? s.serial : s;
                    if (serial) state.kizIndex.set(serial, { boxId: box.id, entryId: hydrated.id });
                });
                return hydrated;
            });
        });
    }

    /* ===== FLAGGED KIZ INDICATOR ===== */
    let flaggedKizData = { total: 0, items: [], summary: [] };

    async function loadFlaggedKiz() {
        if (!flaggedKizChip) return;
        try {
            const response = await fetch(`${API_BASE}/flagged-kiz`, {
                credentials: 'same-origin',
                headers: { ...CSRF_HEADER },
            });
            if (!response.ok) {
                console.warn('[FlaggedKIZ] Failed to load:', response.status);
                return;
            }
            const data = await response.json();
            flaggedKizData = data || { total: 0, items: [], summary: [] };
            renderFlaggedKizIndicator();
        } catch (err) {
            console.warn('[FlaggedKIZ] Error loading:', err);
        }
    }

    function renderFlaggedKizIndicator() {
        if (!flaggedKizChip || !flaggedKizCount) return;

        const total = flaggedKizData.total || 0;
        if (total === 0) {
            flaggedKizChip.hidden = true;
            return;
        }

        flaggedKizChip.hidden = false;
        flaggedKizCount.textContent = total;

        // Render summary list
        if (flaggedKizList) {
            const summary = flaggedKizData.summary || [];
            if (summary.length === 0) {
                flaggedKizList.innerHTML = '<div class="ff-pack-flagged-reason"><span class="ff-pack-flagged-reason__label">Нет подробностей</span></div>';
            } else {
                flaggedKizList.innerHTML = summary.map(item =>
                    `<div class="ff-pack-flagged-reason">
                        <span class="ff-pack-flagged-reason__label">${escapeHtml(item.label)}</span>
                        <span class="ff-pack-flagged-reason__count">${item.count}</span>
                    </div>`
                ).join('');
            }
        }
    }

    function toggleFlaggedKizPopover() {
        if (!flaggedKizPopover) return;
        flaggedKizPopover.hidden = !flaggedKizPopover.hidden;
    }

    function closeFlaggedKizPopover(event) {
        if (!flaggedKizPopover || flaggedKizPopover.hidden) return;
        // Close if clicking outside the chip
        if (flaggedKizChip && !flaggedKizChip.contains(event.target)) {
            flaggedKizPopover.hidden = true;
        }
    }

    async function init() {
        // Initialize UI sounds (async, won't block)
        if (typeof FFUISound !== 'undefined') {
            FFUISound.init();
        }
        await loadStateFromServer();
        await loadWarehouseFallbacks();
        hydrateExistingEntries();
        if (!state.activeBoxId || !findBox(state.activeBoxId)) {
            state.activeBoxId = state.boxes.length ? state.boxes[0].id : null;
        }
        renderBoxes();
        renderEntries();
        renderLogStrip();
        updateSummary();
        updateSelectionInfo();
        updatePackagingCompletion({ suppressCelebration: true });
        // Load flagged KIZ indicator (non-blocking)
        loadFlaggedKiz();
        // Setup flagged KIZ popover toggle
        if (flaggedKizToggle) {
            flaggedKizToggle.addEventListener('click', (e) => {
                e.stopPropagation();
                toggleFlaggedKizPopover();
            });
        }
        // Close popover on outside click
        document.addEventListener('click', closeFlaggedKizPopover);
        if (scannerInput) {
            scannerInput.addEventListener('keydown', handleScannerKeydown);

            // === SCAN DEBUG: выключить детальный лог: localStorage.setItem('FF_SCAN_DEBUG','0') ===
            if (localStorage.getItem('FF_SCAN_DEBUG') !== '0') {
                console.log('[SCAN_DEBUG] Debug mode ENABLED (выключить: localStorage.setItem("FF_SCAN_DEBUG","0"))');
                const debugEvents = ['keydown', 'keypress', 'keyup', 'input', 'paste', 'beforeinput'];
                debugEvents.forEach(evtType => {
                    scannerInput.addEventListener(evtType, (e) => {
                        const val = scannerInput.value || '';
                        const hexFirst20 = val.slice(0, 20).split('').map(c =>
                            c.charCodeAt(0).toString(16).padStart(2, '0')
                        ).join(' ');
                        const hexLast20 = val.slice(-20).split('').map(c =>
                            c.charCodeAt(0).toString(16).padStart(2, '0')
                        ).join(' ');

                        console.log('[SCAN_DEBUG]', {
                            event: e.type,
                            key: e.key || null,
                            keyCode: e.keyCode || null,
                            charCode: e.charCode || null,
                            valueLen: val.length,
                            timestamp: performance.now().toFixed(2),
                            hexFirst20: hexFirst20 || '(empty)',
                            hexLast20: val.length > 20 ? hexLast20 : '(same)',
                            valueTruncated: val.length > 80 ? val.slice(0, 40) + '...' + val.slice(-40) : val
                        });
                    }, true); // capture phase — срабатывает до основного handler
                });
            }
            // === END SCAN DEBUG ===
        }
        if (operatorSelect) {
            operatorSelect.addEventListener('change', handleOperatorChange);
            restoreOperatorSelection();
        }
        if (packagingBannerClose) {
            packagingBannerClose.addEventListener('click', hidePackagingDoneBanner);
        }
        root.addEventListener('click', handleClick);
        document.addEventListener('keydown', handleGlobalKeydown);

        // Photo hover delegation
        document.addEventListener('mouseenter', function(event) {
            const thumb = event.target.closest('.ff-pack-photo-thumb');
            if (thumb && thumb.dataset.photoSrc) {
                showPhotoHover(thumb.dataset.photoSrc, thumb);
            }
        }, true);
        document.addEventListener('mouseleave', function(event) {
            if (event.target.classList && event.target.classList.contains('ff-pack-photo-thumb')) {
                hidePhotoHover();
            }
        }, true);
        boxFilterInputs.forEach((input) => {
            input.addEventListener('input', handleBoxFilters);
            input.addEventListener('change', handleBoxFilters);
        });
        /* Handle warehouse select change via delegation */
        boxesListEl.addEventListener('change', (event) => {
            const whSelect = event.target.closest('[data-box-warehouse]');
            if (whSelect) {
                const boxId = whSelect.dataset.boxWarehouse;
                const box = findBox(boxId);
                if (box) {
                    box.targetWarehouse = whSelect.value || null;
                    saveBoxesState();
                    renderBoxes();
                    if (whSelect.value) {
                        showFeedback(`Короб ${box.code} → ${whSelect.value}`, 'success');
                    }
                }
            }
        });
        /* Prevent warehouse select click from activating box */
        boxesListEl.addEventListener('click', (event) => {
            if (event.target.closest('[data-box-warehouse]')) {
                event.stopPropagation();
            }
        });
        initScannerPanelCollapse();
        focusScanner();
    }

    init();
})();
