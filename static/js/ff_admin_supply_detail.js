(function () {
    'use strict';

    // LEGACY_ACCEPTANCE_FLOW:
    // Логика кнопки "Закрыть приёмку" и модалки итогов приёмки
    // оставлена для совместимости со старым контуром.
    // Кнопка скрыта в UI, основной сценарий закрытия/остатков идёт через
    // /real-acceptance → /admin/ff/real-stock → /admin/ff/api/real-stock/mark-paid-storage → /ff/storage.

    const rawSupply = window.ffSupplyDetail;
    const supply = rawSupply
        ? (typeof structuredClone === 'function'
            ? structuredClone(rawSupply)
            : JSON.parse(JSON.stringify(rawSupply)))
        : null;
    if (!supply) {
        return;
    }

    const tableHead = document.querySelector('[data-table-head]');
    const tableBody = document.querySelector('[data-table-body]');
    const tableScroll = document.querySelector('[data-table-scroll]');
    const stateBlocks = Array.from(document.querySelectorAll('[data-state]'));
    const searchInput = document.querySelector('#ff-supply-search');
    const downloadBtn = document.querySelector('[data-action="download-table"]');
    const columnsToggleBtn = document.querySelector('[data-action="toggle-columns"]');
    const columnsPanel = document.querySelector('[data-columns-panel]');
    const columnsList = document.querySelector('[data-columns-list]');
    const columnsCloseBtn = document.querySelector('[data-columns-close]');
    const columnsResetBtn = document.querySelector('[data-columns-reset]');
    const manageColumnsBtn = document.querySelector('[data-action="manage-columns"]');
    const manageColumnsTemplate = document.querySelector('#ff-supply-manage-columns-template');
    const columnsGuideBtn = document.querySelector('[data-action="columns-guide"]');
    const columnsGuideTemplate = document.querySelector('#ff-supply-columns-guide-template');
    const cardsContainer = document.querySelector('[data-cards]');
    const closeAcceptanceBtn = document.querySelector('[data-action="close-acceptance"]');
    const markShippedBtn = document.querySelector('[data-action="mark-shipped"]');
    const reopenAcceptanceBtn = document.querySelector('[data-action="reopen-acceptance"]');
    const acceptanceModalTpl = document.querySelector('#ff-acceptance-close-modal');

    const supplyId = supply.id || supply.supply_number || 'default';
    const API_BASE = `/admin/ff/api/supplies/${supplyId}`;
    const ACTION_BASE = `/admin/ff/supplies/${supplyId}`;
    const PRINT_ALL_BTN = document.getElementById('btn-print-all');
    const PRINT_MODAL_TPL = document.querySelector('#ff-print-modal');
    const LS_PRINT_PRESET_KEY = 'ff/print/preset';
    const LS_COLUMNS_KEY = `supplies/${supplyId}/columns`;
    const kizWrapper = document.querySelector('[data-kiz-wrapper]');
    const decisionPanel = document.querySelector('[data-decision-panel]');
    const decisionButtons = decisionPanel ? Array.from(decisionPanel.querySelectorAll('[data-decision-action]')) : [];
    const decisionOperatorSelect = decisionPanel ? decisionPanel.querySelector('[data-decision-operator-select]') : null;
    const decisionModalTpl = document.querySelector('#ff-decision-comment-modal');
    const decisionConfig = window.ffSupplyDecisionConfig || {};
    const decisionCommentRequired = new Set(Array.isArray(decisionConfig.commentRequired) ? decisionConfig.commentRequired : []);
    const decisionButtonState = new WeakMap();
    const decisionButtonBaseState = new WeakMap();
    const decisionSelectBaseDisabled = decisionOperatorSelect ? decisionOperatorSelect.disabled : false;
    const DECISION_ENDPOINT = decisionConfig.briefId ? `/admin/ff/briefs/${decisionConfig.briefId}/decision` : null;

    const BASE_COLUMNS = [
        { id: 'print', label: 'ШК', type: 'print', field: null, locked: false, visible: true, source: 'base' },
        { id: 'photo', label: 'Фото', type: 'photo', field: 'photo_url', locked: true, visible: true, source: 'base' },
        { id: 'subject', label: 'Предмет', type: 'text', field: 'name', locked: true, visible: true, source: 'base' },
        { id: 'ean', label: 'Баркод (EAN)', type: 'text', field: 'ean', locked: true, visible: true, source: 'base' },
        { id: 'brand', label: 'Бренд', type: 'text', field: 'brand', locked: true, visible: true, source: 'base' },
        { id: 'wb_article', label: 'Артикул WB', type: 'text', field: 'wb_article', locked: true, visible: true, source: 'base' },
        { id: 'seller_article', label: 'Артикул продавца', type: 'text', field: 'seller_article', locked: true, visible: true, source: 'base' },
        { id: 'size', label: 'Размер', type: 'text', field: 'size', locked: true, visible: true, source: 'base' },
        { id: 'color', label: 'Цвет', type: 'text', field: 'color', locked: true, visible: true, source: 'base' },
        { id: 'declared_qty', label: 'Кол-во заявленное', type: 'number', field: 'declared_qty', locked: true, visible: true, source: 'base' },
        { id: 'accepted_qty', label: 'Кол-во принятое', type: 'number', field: 'accepted_qty', locked: true, visible: true, source: 'base' },
        { id: 'packed_qty', label: 'Упаковано', type: 'number', field: 'packed_qty', locked: true, visible: true, source: 'base' },
        { id: 'distribution', label: 'План МП', type: 'distribution', field: 'distribution', locked: false, visible: true, source: 'base' },
    ];

    const COLUMN_TYPE_TITLES = {
        text: 'Текст',
        number: 'Число',
        date: 'Дата',
        checkbox: 'Чекбокс',
        status: 'Статус',
        note: 'Заметка',
        photo: 'Фото',
        distribution: 'План МП'
    };

    const COLUMN_TYPE_OPTIONS = ['text', 'number', 'date', 'checkbox', 'note', 'status'];
    const DECISION_MESSAGES = {
        in_progress: 'Поставка переведена в работу.',
        needs_revision: 'Отправлено на доработку.',
        return_goods: 'Зафиксирован возврат товара.',
        cancelled: 'Поставка отменена.',
    };

    function showDecisionToast(message, tone = 'info') {
        if (!message) {
            return;
        }
        if (window.Toastify) {
            window.Toastify({
                text: message,
                duration: tone === 'error' ? 3200 : 2200,
                gravity: 'top',
                backgroundColor: tone === 'error' ? '#dc2626' : '#2563eb',
            }).showToast();
            return;
        }
        window.alert(message);
    }

    function toggleDecisionButtonsBusy(isBusy) {
        if (!decisionButtons.length) {
            return;
        }
        decisionButtons.forEach((btn) => {
            if (isBusy) {
                decisionButtonState.set(btn, btn.disabled);
                btn.disabled = true;
                btn.classList.add('is-loading');
            } else {
                if (decisionButtonState.has(btn)) {
                    const previous = decisionButtonState.get(btn);
                    btn.disabled = typeof previous === 'boolean' ? previous : false;
                    decisionButtonState.delete(btn);
                }
                btn.classList.remove('is-loading');
            }
        });
    }

    function executeDecision(action, comment) {
        if (!action) {
            return Promise.reject(new Error('Не выбрано действие.'));
        }
        if (!DECISION_ENDPOINT) {
            return Promise.reject(new Error('Решения недоступны для этой поставки.'));
        }
        const payload = { action };
        const operatorId = resolveDecisionOperatorId();
        if (operatorId) {
            payload.operator_id = operatorId;
        }
        const trimmedComment = typeof comment === 'string' ? comment.trim() : '';
        if (trimmedComment) {
            payload.comment = trimmedComment;
        }
        toggleDecisionButtonsBusy(true);
        return fetch(DECISION_ENDPOINT, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'X-CSRF-Token': window.csrfToken || '',
            },
            body: JSON.stringify(payload),
        })
            .then(async (response) => {
                const data = await response.json().catch(() => ({}));
                if (!response.ok || data.status !== 'ok') {
                    const message = data && data.message ? data.message : 'Не удалось сохранить решение.';
                    throw new Error(message);
                }
                return data;
            })
            .finally(() => {
                toggleDecisionButtonsBusy(false);
            });
    }

    function completeDecision(action, comment, options = {}) {
        return executeDecision(action, comment)
            .then((data) => {
                const message = (data && data.message) || DECISION_MESSAGES[action] || 'Решение сохранено.';
                if (typeof options.onSuccess === 'function') {
                    options.onSuccess();
                }
                showDecisionToast(message);
                window.location.reload();
                return data;
            })
            .catch((error) => {
                showDecisionToast(error.message || 'Ошибка при сохранении решения.', 'error');
                throw error;
        });
    }

    function resolveDecisionOperatorId() {
        if (decisionOperatorSelect) {
            const value = decisionOperatorSelect.value;
            if (value) {
                return value;
            }
        }
        if (decisionPanel) {
            const value = decisionPanel.dataset.decisionOperatorId;
            if (value) {
                return value;
            }
        }
        return null;
    }

    function updateDecisionControls() {
        if (!decisionPanel) {
            return;
        }
        const status = decisionPanel.dataset.decisionStatus || '';
        const isInProgress = status === 'in_progress';
        const hasManager = Boolean(resolveDecisionOperatorId());
        if (decisionOperatorSelect) {
            decisionOperatorSelect.disabled = decisionSelectBaseDisabled || isInProgress;
            decisionPanel.dataset.decisionOperatorId = decisionOperatorSelect.value || '';
        }
        decisionButtons.forEach((btn) => {
            const baseDisabled = decisionButtonBaseState.get(btn) || false;
            btn.disabled = baseDisabled || isInProgress || !hasManager;
        });
    }

    function openDecisionModal(action, labelText) {
        if (!action) {
            return;
        }
        if (!decisionModalTpl) {
            const fallback = window.prompt(labelText || 'Комментарий', '');
            if (fallback === null) {
                return;
            }
            const trimmed = fallback.trim();
            if (!trimmed) {
                showDecisionToast('Комментарий обязателен для этого действия.', 'error');
                return;
            }
            completeDecision(action, trimmed).catch(() => {});
            return;
        }
        const modal = decisionModalTpl.content.firstElementChild.cloneNode(true);
        const titleEl = modal.querySelector('[data-modal-title]');
        const descriptionEl = modal.querySelector('[data-modal-description]');
        const confirmBtn = modal.querySelector('[data-modal-confirm]');
        const cancelBtn = modal.querySelector('[data-modal-cancel]');
        const closeBtn = modal.querySelector('[data-modal-close]');
        const commentInput = modal.querySelector('[data-modal-comment]');
        if (titleEl) {
            titleEl.textContent = labelText || 'Комментарий';
        }
        if (descriptionEl) {
            let description = 'Опишите причину отмены — её увидит клиент.';
            if (action === 'needs_revision') {
                description = 'Укажите, что нужно поправить перед повторной приёмкой.';
            } else if (action === 'return_goods') {
                description = 'Опишите причину возврата товара.';
            }
            descriptionEl.textContent = description;
        }
        if (confirmBtn) {
            if (action === 'cancelled') {
                confirmBtn.textContent = 'Отменить';
            } else if (action === 'return_goods') {
                confirmBtn.textContent = 'Подтвердить';
            } else {
                confirmBtn.textContent = 'Отправить';
            }
        }
        function closeModal() {
            modal.remove();
        }
        if (closeBtn) {
            closeBtn.addEventListener('click', closeModal);
        }
        if (cancelBtn) {
            cancelBtn.addEventListener('click', closeModal);
        }
        modal.addEventListener('click', (event) => {
            if (event.target === modal) {
                closeModal();
            }
        });
        if (commentInput) {
            commentInput.focus();
            commentInput.addEventListener('input', () => commentInput.classList.remove('is-invalid'));
        }
        if (confirmBtn && commentInput) {
            confirmBtn.addEventListener('click', () => {
                const value = commentInput.value.trim();
                if (!value) {
                    commentInput.classList.add('is-invalid');
                    commentInput.focus();
                    return;
                }
                confirmBtn.disabled = true;
                commentInput.disabled = true;
                completeDecision(action, value, { onSuccess: closeModal })
                    .catch(() => {
                        confirmBtn.disabled = false;
                        commentInput.disabled = false;
                    });
            });
        }
        document.body.appendChild(modal);
    }

    if (decisionButtons.length) {
        decisionButtons.forEach((btn) => {
            decisionButtonBaseState.set(btn, btn.dataset.decisionBaseDisabled === '1');
        });
        decisionButtons.forEach((button) => {
            button.addEventListener('click', (event) => {
                event.preventDefault();
                if (button.disabled) {
                    return;
                }
                const action = button.dataset.decisionAction;
                if (!action) {
                    return;
                }
                if (decisionCommentRequired.has(action)) {
                    openDecisionModal(action, button.dataset.decisionLabel || button.textContent?.trim() || '');
                    return;
                }
                completeDecision(action).catch(() => {});
            });
        });
    }
    if (decisionOperatorSelect) {
        decisionOperatorSelect.addEventListener('change', () => {
            updateDecisionControls();
        });
    }
    if (decisionButtons.length || decisionOperatorSelect) {
        updateDecisionControls();
    }


    function cloneCustomColumn(column) {
        return {
            id: column.id,
            label: column.label || column.id,
            type: column.type || 'text',
            visible: column.visible !== false,
            locked: Boolean(column.locked),
            source: 'custom',
            options: Array.isArray(column.options) ? [...column.options] : []
        };
    }

    function generateCustomColumnId() {
        return `custom_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    }

    const state = {
        search: '',
        columns: [],
        visibility: new Map(),
        items: Array.isArray(supply.items) ? supply.items.map((item) => ({ ...item, custom: { ...(item.custom || {}) } })) : [],
        activeEditor: null,
        activeHighlightMenu: null,
        originalCustomColumns: Array.isArray(supply.custom_columns)
            ? supply.custom_columns.map((col) => cloneCustomColumn(col))
            : [],
    };

    let manageColumnsModal = null;
    let activePrintModal = null;

    function loadPrintPreset() {
        try {
            const raw = localStorage.getItem(LS_PRINT_PRESET_KEY);
            if (!raw) return { printer: 'xprinter_tspl_203', label: '58x40', format: 'auto', mode: 'browser' };
            const obj = JSON.parse(raw);
            return {
                printer: obj && obj.printer ? String(obj.printer) : 'xprinter_tspl_203',
                label: obj && obj.label ? String(obj.label) : '58x40',
                format: obj && obj.format ? String(obj.format) : 'auto',
                mode: obj && obj.mode ? String(obj.mode) : 'browser',
            };
        } catch (e) {
            return { printer: 'xprinter_tspl_203', label: '58x40', format: 'auto', mode: 'browser' };
        }
    }

    function savePrintPreset(preset) {
        try { localStorage.setItem(LS_PRINT_PRESET_KEY, JSON.stringify(preset)); } catch (e) { /* no-op */ }
    }

    function collectCodesForBulk() {
        const list = Array.from(tableBody.querySelectorAll('tr'))
            .map((tr) => {
                const eanCell = tr.querySelector('[data-col="ean"]');
                return eanCell ? (eanCell.textContent || '').trim() : '';
            })
            .filter(Boolean);
        const uniq = [];
        list.forEach((v) => {
            const t = v.replace(/\s+/g, '');
            if (t && !uniq.includes(t)) uniq.push(t);
        });
        return uniq;
    }

    // Detect if any items require KIZ labels
    var hasKizItems = (supply.items || []).some(function(i) { return i && i.kiz_required; });
    var kizParam = hasKizItems ? '&with_kiz=1' : '';

    function openPrintModal(context) {
        if (!PRINT_MODAL_TPL) {
            // fallback: open legacy behavior with preview
            const codes = context && context.mode === 'single' && context.code ? [context.code] : collectCodesForBulk();
            if (!codes.length) return;
            const url = '/ff/print/barcodes?codes=' + encodeURIComponent(codes.join(','))
                + '&format=auto&label=58x40&view=preview&supply_id=' + encodeURIComponent(supplyId) + kizParam;
            window.open(url, '_blank');
            return;
        }
        const modal = PRINT_MODAL_TPL.content.firstElementChild.cloneNode(true);
        const closeBtns = modal.querySelectorAll('[data-print-close], [data-print-cancel]');
        const confirmBtn = modal.querySelector('[data-print-confirm]');
        const printerSel = modal.querySelector('[data-print-field="printer"]');
        const labelSel = modal.querySelector('[data-print-field="label"]');
        const formatSel = modal.querySelector('[data-print-field="format"]');
        const modeInputs = Array.from(modal.querySelectorAll('input[name="print-mode"]'));
        const tsplWarn = modal.querySelector('[data-tspl-warning]');
        const preset = loadPrintPreset();
        if (printerSel) printerSel.value = preset.printer;
        if (labelSel) labelSel.value = preset.label;
        if (formatSel) formatSel.value = preset.format;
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

        function close() {
            if (activePrintModal) {
                document.body.removeChild(activePrintModal);
                activePrintModal = null;
                document.removeEventListener('keydown', onKey);
                document.body.style.overflow = '';
            }
        }
        function onKey(e) { if (e.key === 'Escape') close(); }
        modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
        closeBtns.forEach((b) => b.addEventListener('click', close));
        confirmBtn.addEventListener('click', async () => {
            const nextPreset = {
                printer: (printerSel && printerSel.value) || 'zebra_203',
                label: (labelSel && labelSel.value) || '58x40',
                format: (formatSel && formatSel.value) || 'auto',
                mode: (modeInputs.find(r => r.checked)?.value) || 'browser',
            };
            savePrintPreset(nextPreset);
            const codes = (context && context.mode === 'single' && context.code)
                ? [context.code]
                : collectCodesForBulk();
            if (!codes.length) {
                alert('Нет кодов для печати в текущем списке.');
                return;
            }
            if (nextPreset.mode === 'browser') {
                const url = '/ff/print/barcodes?codes=' + encodeURIComponent(codes.join(','))
                    + '&format=' + encodeURIComponent(nextPreset.format)
                    + '&label=' + encodeURIComponent(nextPreset.label)
                    + '&view=preview'
                    + '&supply_id=' + encodeURIComponent(supplyId)
                    + kizParam;
                window.open(url, '_blank');
            } else if (nextPreset.mode === 'tspl_file') {
                const url = '/ff/print/tspl?codes=' + encodeURIComponent(codes.join(','))
                    + '&format=' + encodeURIComponent(nextPreset.format)
                    + '&label=' + encodeURIComponent(nextPreset.label)
                    + '&supply_id=' + encodeURIComponent(supplyId)
                    + kizParam;
                window.open(url, '_blank');
            } else if (nextPreset.mode === 'tspl_send') {
                try {
                    const resp = await fetch('/ff/print/tspl/send', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': window.csrfToken || '' },
                        body: JSON.stringify({ codes, format: nextPreset.format, label: nextPreset.label, supply_id: supplyId, with_kiz: hasKizItems })
                    });
                    const data = await resp.json();
                    if (!resp.ok || !data.ok) throw new Error((data && data.error) || 'Ошибка отправки на принтер');
                    alert('Отправлено на принтер: ' + (data.printed || codes.length));
                } catch (err) {
                    alert((err && err.message) || 'Ошибка отправки на принтер');
                }
            }
            close();
        });
        document.body.appendChild(modal);
        activePrintModal = modal;
        document.addEventListener('keydown', onKey);
        document.body.style.overflow = 'hidden';
    }

    function normalize(str) {
        return (str || '').toString().trim().toLowerCase();
    }

    function resolvePhotoSrc(item) {
        if (!item) return '';
        const raw = item.photo_url || '';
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

    function resolveSubject(item) {
        if (!item) return '—';
        return item.name || item.subject || item.seller_article || item.wb_article || item.ean || '—';
    }

    // Photo modal functions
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
        // Keep within viewport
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

    function updateVisibilitySnapshot() {
        state.visibility.clear();
        state.columns.forEach((col) => {
            state.visibility.set(col.id, col.visible !== false);
        });
    }

    function buildCustomColumnsPayload() {
        const payload = [];
        state.columns.forEach((col) => {
            if (col.source !== 'custom') {
                return;
            }
            payload.push({
                id: col.id,
                label: col.label || col.id,
                type: col.type || 'text',
                visible: isColumnVisible(col.id),
                locked: Boolean(col.locked),
                options: Array.isArray(col.options) ? [...col.options] : [],
                position: payload.length,
            });
        });
        return payload;
    }

    function computeLeftoversRows(items) {
        const rows = [];
        let totalLeft = 0;
        items.forEach((it) => {
            const declared = Number(it.declared_qty || 0);
            const accepted = Number(it.accepted_qty || 0);
            const leftover = Math.max(declared - accepted, 0);
            if (leftover > 0) {
                totalLeft += leftover;
                rows.push({ id: it.id, name: it.subject || it.brand || it.seller_article || it.ean || ('#' + it.id), sku: it.seller_article || '', declared, accepted, leftover });
            }
        });
        return { rows, totalLeft };
    }

    function openAcceptanceModal() {
        if (!acceptanceModalTpl) return;
        const modal = acceptanceModalTpl.content.firstElementChild.cloneNode(true);
        const container = modal.querySelector('[data-acceptance-summary]');

        const { rows, totalLeft } = computeLeftoversRows(state.items);
        if (!rows.length) {
            container.innerHTML = '<p>Все позиции приняты. Остатков нет.</p>';
            modal.querySelector('[data-acceptance-confirm]').textContent = 'Закрыть приёмку';
        } else {
            let html = '<table class="table"><thead><tr><th>SKU</th><th>Заявлено</th><th>Принято</th><th>Остаток</th></tr></thead><tbody>';
            rows.forEach((r) => {
                html += `<tr><td>${String(r.sku||'')}</td><td>${r.declared}</td><td>${r.accepted}</td><td>${r.leftover}</td></tr>`;
            });
            html += `</tbody><tfoot><tr><th>Итого</th><th></th><th></th><th>${totalLeft}</th></tr></tfoot></table>`;
            container.innerHTML = html;
        }

        function close() { document.body.removeChild(modal); }
        modal.addEventListener('click', (e) => { if (e.target.hasAttribute('data-modal-close')) close(); });
        modal.querySelector('[data-acceptance-confirm]').addEventListener('click', async () => {
            const store = modal.querySelector('[data-acceptance-store-leftovers]')?.checked !== false;
            try {
                const resp = await fetch(`${ACTION_BASE}/acceptance/close`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': window.csrfToken || '' },
                    body: JSON.stringify({ store_leftovers: !!store }),
                });
                const data = await resp.json();
                if (!resp.ok) throw new Error(data && data.message || 'Ошибка закрытия приёмки');
                close();
                alert('Приёмка закрыта. Остатков: ' + (data.leftovers ? data.leftovers.length : 0));
                window.location.reload();
            } catch (err) {
                alert(err.message || 'Ошибка');
            }
        });
        document.body.appendChild(modal);
    }

    async function markShipped() {
        const decision = (supply.decision || null);
        const isApproved = Boolean(decision && decision.status === 'in_progress');
        const hasRealAcceptance = Boolean(supply.has_real_acceptance);
        const packed = Number(supply.summary && supply.summary.packed ? supply.summary.packed : 0);
        const hasPackaging = Number.isFinite(packed) && packed > 0;
        const briefStatus = String(supply.brief_status || '').trim();
        if (!isApproved) {
            alert('Нельзя отправить на Marketplace: заявка не принята менеджером.');
            return;
        }
        if (!hasRealAcceptance) {
            alert('Нельзя отправить на Marketplace: приёмка не проведена.');
            return;
        }
        if (!hasPackaging) {
            alert('Нельзя отправить на Marketplace: упаковка ещё не выполнена.');
            return;
        }
        if (['draft', 'submitted'].includes(briefStatus)) {
            alert('Нельзя отправить на Marketplace из статуса черновика/согласования.');
            return;
        }
        try {
            const resp = await fetch(`${ACTION_BASE}/mark_shipped`, {
                method: 'POST',
                headers: { 'X-CSRF-Token': window.csrfToken || '' },
            });
            const data = await resp.json();
            if (!resp.ok) throw new Error(data && data.message || 'Ошибка отметки отгрузки');
            alert('Отгружено. Бесплатно до: ' + (data.free_until_at || '—'));
            window.location.reload();
        } catch (err) {
            alert(err.message || 'Ошибка');
        }
    }

    let columnsPersistTimer = null;           // debounce for backend columns save
    let columnsPersistInFlight = false;
    let columnsPersistPending = false;
    let visibilityPersistTimer = null;        // debounce for localStorage visibility save

    function persistColumnsNow() {
        if (columnsPersistInFlight) {
            columnsPersistPending = true;
            return;
        }
        columnsPersistInFlight = true;
        columnsPersistPending = false;
        const payload = { columns: buildCustomColumnsPayload() };

        fetch(`${API_BASE}/columns`, {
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
                    throw new Error(text || 'Failed to persist columns');
                }
                return response.json();
            })
            .then((data) => {
                if (data && Array.isArray(data.columns)) {
                    supply.custom_columns = data.columns;
                }
            })
            .catch((error) => {
                console.warn('FF supply: failed to persist columns', error);
            })
            .finally(() => {
                columnsPersistInFlight = false;
                if (columnsPersistPending) {
                    persistColumnsNow();
                }
            });
    }

    // Local storage helpers for column visibility
    function loadVisibilityFromLocalStorage() {
        try {
            const raw = localStorage.getItem(LS_COLUMNS_KEY);
            if (!raw) return;
            const obj = JSON.parse(raw);
            if (!obj || typeof obj !== 'object') return;
            Object.keys(obj).forEach((key) => {
                state.visibility.set(key, obj[key] !== false);
            });
        } catch (e) { /* no-op */ }
    }

    function saveVisibilityToLocalStorage() {
        const payload = {};
        state.columns.forEach((col) => {
            payload[col.id] = isColumnVisible(col.id);
        });
        try {
            localStorage.setItem(LS_COLUMNS_KEY, JSON.stringify(payload));
        } catch (e) { /* no-op */ }
    }

    if (closeAcceptanceBtn) closeAcceptanceBtn.addEventListener('click', openAcceptanceModal);
    if (markShippedBtn) markShippedBtn.addEventListener('click', markShipped);
    if (reopenAcceptanceBtn) reopenAcceptanceBtn.addEventListener('click', async () => {
        if (!confirm('Открыть приёмку снова? Снятие статуса "Отгружено" отменит бесплатный период.')) return;
        try {
            const resp = await fetch(`${ACTION_BASE}/reopen`, { method: 'POST', headers: { 'X-CSRF-Token': window.csrfToken || '' } });
            const data = await resp.json();
            if (!resp.ok) throw new Error(data && data.message || 'Не удалось открыть приёмку');
            alert('Приёмка открыта. Можно вносить изменения.');
            window.location.reload();
        } catch (err) {
            alert(err.message || 'Ошибка');
        }
    });

    function scheduleVisibilityPersist() {
        if (visibilityPersistTimer) {
            window.clearTimeout(visibilityPersistTimer);
        }
        visibilityPersistTimer = window.setTimeout(() => {
            visibilityPersistTimer = null;
            saveVisibilityToLocalStorage();
        }, 200);
    }

    function saveVisibility() {
        scheduleVisibilityPersist();
    }

    function buildCustomValuesPayload() {
        const payload = {};
        state.items.forEach((item) => {
            payload[item.id] = item.custom || {};
        });
        return payload;
    }

    let cellsPersistTimer = null;
    let cellsPersistInFlight = false;
    let cellsPersistPending = false;

    function persistCellValuesNow() {
        if (cellsPersistInFlight) {
            cellsPersistPending = true;
            return;
        }
        cellsPersistInFlight = true;
        cellsPersistPending = false;
        const payload = { items: buildCustomValuesPayload() };

        fetch(`${API_BASE}/custom-values`, {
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
                    throw new Error(text || 'Failed to persist cell values');
                }
                return response.json();
            })
            .then((data) => {
                if (data && data.items && typeof data.items === 'object') {
                    state.items.forEach((item) => {
                        const update = data.items[item.id];
                        if (update && typeof update === 'object') {
                            item.custom = { ...item.custom, ...update };
                        }
                    });
                }
            })
            .catch((error) => {
                console.warn('FF supply: failed to persist cell values', error);
            })
            .finally(() => {
                cellsPersistInFlight = false;
                if (cellsPersistPending) {
                    persistCellValuesNow();
                }
            });
    }

    function scheduleCellPersist() {
        if (cellsPersistTimer) {
            window.clearTimeout(cellsPersistTimer);
        }
        cellsPersistTimer = window.setTimeout(() => {
            cellsPersistTimer = null;
            persistCellValuesNow();
        }, 350);
    }

    function saveCellState() {
        scheduleCellPersist();
    }

    function mergeColumns() {
        const customFromData = Array.isArray(supply.custom_columns) ? supply.custom_columns.slice() : [];
        const mergedMap = new Map();
        customFromData.forEach((col) => {
            if (!col || !col.id) {
                return;
            }
            if (!mergedMap.has(col.id)) {
                mergedMap.set(col.id, {
                    id: col.id,
                    label: col.label || col.id,
                    type: col.type || 'text',
                    visible: col.visible !== false,
                    options: Array.isArray(col.options) ? [...col.options] : [],
                    locked: Boolean(col.locked),
                });
            }
        });
        const merged = Array.from(mergedMap.values());
        merged.forEach((col) => {
            state.items.forEach((item) => {
                if (!item.custom) {
                    item.custom = {};
                }
                if (!Object.prototype.hasOwnProperty.call(item.custom, col.id)) {
                    item.custom[col.id] = { value: defaultValueForType(col.type), highlight: '' };
                }
            });
        });
        return merged;
    }

    function defaultValueForType(type) {
        switch (type) {
            case 'number':
                return 0;
            case 'checkbox':
                return false;
            case 'date':
                return '';
            case 'status':
                return '';
            case 'note':
                return '';
            default:
                return '';
        }
    }

    function normalizeStatusOptions(column) {
        if (!Array.isArray(column.options)) {
            column.options = [];
        }
        column.options = column.options.map((opt) => (opt == null ? '' : String(opt))).map((opt) => opt.trim()).filter((opt) => opt.length);
        if (!column.options.length) {
            column.options = ['Новый статус'];
        }
    }

    function initColumns() {
        const customColumns = mergeColumns();
        state.columns = [
            ...BASE_COLUMNS.map((col) => ({ ...col })),
            ...customColumns.map((col) => ({
                ...col,
                source: 'custom',
            })),
        ];
        updateVisibilitySnapshot();
        // apply persisted user preferences
        loadVisibilityFromLocalStorage();
    }

    function isColumnVisible(id) {
        const column = state.columns.find((col) => col.id === id);
        if (!column) {
            return true;
        }
        if (state.visibility.has(id)) {
            return state.visibility.get(id);
        }
        return column.visible !== false;
    }

    function applyColumnVisibility() {
        state.columns.forEach((col) => {
            const visible = isColumnVisible(col.id);
            const cells = document.querySelectorAll(`[data-col="${col.id}"]`);
            cells.forEach((cell) => {
                cell.classList.toggle('ff-supply__col-hidden', !visible);
            });
        });
        updateResetButtonState();
    }

    function updateResetButtonState() {
        if (!columnsResetBtn) {
            return;
        }
        const hasCustomVisibility = state.columns.some((col) => {
            if (col.locked) {
                return false;
            }
            const defaultVisible = col.visible !== false;
            return isColumnVisible(col.id) !== defaultVisible;
        });
        columnsResetBtn.disabled = !hasCustomVisibility;
    }

    function buildColumnsPanel() {
        if (!columnsList) {
            return;
        }
        columnsList.innerHTML = '';
        const fragment = document.createDocumentFragment();
        state.columns.forEach((col) => {
            const option = document.createElement('label');
            option.className = 'ff-supply__columns-option';
            if (col.locked) {
                option.classList.add('is-locked');
            }
            const checkbox = document.createElement('input');
            checkbox.type = 'checkbox';
            checkbox.value = col.id;
            checkbox.checked = isColumnVisible(col.id);
            // allow toggling any column visibility (no disabled)
            checkbox.disabled = false;
            checkbox.addEventListener('change', () => {
                state.visibility.set(col.id, checkbox.checked);
                col.visible = checkbox.checked;
                saveVisibility();
                updateView();
            });
            option.appendChild(checkbox);
            const label = document.createElement('span');
            label.textContent = col.label;
            option.appendChild(label);
            fragment.appendChild(option);
        });
        columnsList.appendChild(fragment);
        updateResetButtonState();
    }

    function setStateVisibility(target) {
        stateBlocks.forEach((block) => {
            block.hidden = block.dataset.state !== target;
        });
    }

    function clearStates() {
        stateBlocks.forEach((block) => {
            block.hidden = true;
        });
    }

    function formatNumber(value) {
        if (typeof value !== 'number' || Number.isNaN(value)) {
            if (value === 0) {
                return '0';
            }
            return value || '—';
        }
        return value.toLocaleString('ru-RU');
    }

    function formatDate(value) {
        if (!value) {
            return '—';
        }
        const date = new Date(value);
        if (Number.isNaN(date.getTime())) {
            return value;
        }
        return date.toLocaleDateString('ru-RU');
    }

    function createHead() {
        tableHead.innerHTML = '';
        const row = document.createElement('tr');
        row.className = 'ff-supply__head-row';
        const summary = (window.ffSupplyDetail && window.ffSupplyDetail.summary) || {};
        state.columns.forEach((col) => {
            const th = document.createElement('th');
            th.className = 'ff-supply__head';
            th.dataset.col = col.id;
            th.appendChild(document.createTextNode(col.label));
            if (col.id === 'declared_qty' && summary && summary.added !== undefined && summary.added !== null) {
                const total = document.createElement('span');
                total.className = 'th-total';
                total.textContent = String(summary.added);
                th.appendChild(total);
            }
            row.appendChild(th);
        });
        tableHead.appendChild(row);
    }

    function createCell(col, item) {
        const td = document.createElement('td');
        td.className = 'ff-supply__cell';
        td.dataset.col = col.id;
        td.dataset.type = col.type;
        let highlightColor = '';

        if (col.source === 'custom') {
            td.dataset.customCell = 'true';
            td.dataset.rowId = item.id;
            td.dataset.columnId = col.id;
            const custom = item.custom && item.custom[col.id] ? item.custom[col.id] : { value: defaultValueForType(col.type), highlight: '' };
            highlightColor = custom.highlight || '';
            if (highlightColor) {
                td.classList.add(`ff-supply__cell--highlight-${highlightColor}`);
            }
            td.classList.add('ff-supply__cell-highlight');

            const valueContainer = document.createElement('div');
            valueContainer.className = 'ff-supply__cell-value';
            const displayValue = renderCustomValue(custom.value, col.type, col.options);
            valueContainer.textContent = displayValue;
            if (displayValue) {
                valueContainer.title = displayValue;
            }
            if (col.type === 'note') {
                valueContainer.classList.add('ff-supply__cell-value--multiline');
            }
            td.appendChild(valueContainer);

            const highlightBtn = document.createElement('button');
            highlightBtn.type = 'button';
            highlightBtn.className = 'ff-supply__highlight-trigger';
            highlightBtn.dataset.highlightTrigger = 'true';
            td.appendChild(highlightBtn);
        } else {
            if (col.type === 'number') {
                td.classList.add('ff-supply__cell--numeric');
            }
            switch (col.type) {
                case 'print': {
                    const btn = document.createElement('button');
                    btn.type = 'button';
                    btn.className = 'btn btn-xs ff-supply__print-btn js-print-ean';
                    btn.dataset.ean = item.ean || '';
                    btn.textContent = 'ШК';
                    btn.title = 'Печать ШК';
                    td.appendChild(btn);
                    break;
                }
                case 'photo': {
                    td.classList.add('ff-supply__cell--photo');
                    const src = resolvePhotoSrc(item);
                    if (src) {
                        const thumb = document.createElement('img');
                        thumb.src = src;
                        thumb.alt = item.subject || item.name || 'Фото товара';
                        thumb.className = 'photo-thumb';
                        thumb.style.cursor = 'pointer';
                        thumb.addEventListener('click', function() {
                            openPhotoModal(src);
                        });
                        thumb.addEventListener('mouseenter', function() {
                            showPhotoHover(src, thumb);
                        });
                        thumb.addEventListener('mouseleave', function() {
                            hidePhotoHover();
                        });
                        td.appendChild(thumb);
                    } else {
                        const span = document.createElement('span');
                        span.className = 'ff-supply__cell-text';
                        span.textContent = 'Нет фото';
                        td.appendChild(span);
                    }
                    break;
                }
                case 'number':
                    {
                        const value = formatNumber(item[col.field]);
                        const span = document.createElement('span');
                        span.className = 'ff-supply__cell-text';
                        span.textContent = value;
                        if (value && value !== '—') {
                            span.title = value;
                        }
                        td.appendChild(span);
                    }
                    break;
                case 'distribution': {
                    const dist = item.distribution;
                    if (dist && typeof dist === 'object' && Object.keys(dist).length > 0) {
                        td.classList.add('ff-supply__cell--distribution');
                        const wrapper = document.createElement('div');
                        wrapper.className = 'ff-supply__dist-chips';
                        Object.entries(dist).forEach(([wh, qty]) => {
                            const chip = document.createElement('span');
                            chip.className = 'ff-supply__dist-chip';
                            chip.textContent = `${wh}: ${qty}`;
                            chip.title = `${wh}: ${qty} шт.`;
                            wrapper.appendChild(chip);
                        });
                        td.appendChild(wrapper);
                    } else {
                        const span = document.createElement('span');
                        span.className = 'ff-supply__cell-text';
                        span.textContent = '—';
                        td.appendChild(span);
                    }
                    break;
                }
                case 'text':
                default:
                    if (col.id === 'warehouse') {
                        td.innerHTML = buildWarehouseContent(item);
                        const tooltip = [item.warehouse, item.transit_warehouse ? `Транзит: ${item.transit_warehouse}` : null]
                            .filter(Boolean)
                            .join(' • ');
                        if (tooltip) {
                            td.title = tooltip;
                        }
                    } else if (col.id === 'subject') {
                        const value = resolveSubject(item);
                        const span = document.createElement('span');
                        span.className = 'ff-supply__cell-text';
                        span.textContent = value;
                        if (value && value !== '—') {
                            span.title = value;
                        }
                        td.appendChild(span);
                    } else {
                        const value = item[col.field] || '—';
                        const span = document.createElement('span');
                        span.className = 'ff-supply__cell-text';
                        span.textContent = value;
                        if (value && value !== '—') {
                            span.title = value;
                        }
                        td.appendChild(span);
                    }
                    break;
            }
        }

        return td;
    }

    function renderCustomValue(value, type, options) {
        if (value === null || typeof value === 'undefined') {
            return '';
        }
        if (type === 'checkbox') {
            return value ? 'Да' : 'Нет';
        }
        if (type === 'number') {
            const num = Number(value);
            return Number.isFinite(num) ? formatNumber(num) : value;
        }
        if (type === 'date') {
            return formatDate(value);
        }
        if (type === 'status' && Array.isArray(options) && options.length && !options.includes(value)) {
            return value || options[0];
        }
        return value;
    }

    function renderTable(items) {
        tableBody.innerHTML = '';
        const fragment = document.createDocumentFragment();
        items.forEach((item) => {
            const tr = document.createElement('tr');
            tr.className = 'ff-supply__row';
            tr.dataset.rowId = item.id;
            state.columns.forEach((col) => {
                const cell = createCell(col, item);
                tr.appendChild(cell);
            });
            fragment.appendChild(tr);
        });
        tableBody.appendChild(fragment);
        applyColumnVisibility();
    }

    function renderCards(items) {
        if (!cardsContainer) {
            return;
        }
        if (!items.length) {
            cardsContainer.innerHTML = '';
            cardsContainer.setAttribute('hidden', '');
            return;
        }

        const visibleCustom = state.columns.filter((col) => col.source === 'custom' && isColumnVisible(col.id));
        const fragment = document.createDocumentFragment();

        items.forEach((item) => {
            const card = document.createElement('article');
            card.className = 'ff-supply__card';

            const header = document.createElement('div');
            header.className = 'ff-supply__card-header';
            const photoSrc = resolvePhotoSrc(item);
            if (photoSrc) {
                const thumb = document.createElement('img');
                thumb.src = photoSrc;
                thumb.alt = item.subject || item.name || 'Фото товара';
                thumb.className = 'photo-thumb';
                thumb.style.cursor = 'pointer';
                thumb.addEventListener('click', function() {
                    openPhotoModal(photoSrc);
                });
                thumb.addEventListener('mouseenter', function() {
                    showPhotoHover(photoSrc, thumb);
                });
                thumb.addEventListener('mouseleave', function() {
                    hidePhotoHover();
                });
                header.appendChild(thumb);
            } else {
                const span = document.createElement('span');
                span.className = 'ff-supply__cell-text';
                span.textContent = 'Нет фото';
                header.appendChild(span);
            }

            const headerText = document.createElement('div');
            const titleEl = document.createElement('div');
            titleEl.className = 'ff-supply__card-title';
            titleEl.textContent = resolveSubject(item);
            headerText.appendChild(titleEl);
            const meta = document.createElement('div');
            meta.className = 'ff-supply__card-meta';
            meta.textContent = [item.brand, item.size, item.color].filter(Boolean).join(' · ') || '—';
            headerText.appendChild(meta);
            header.appendChild(headerText);
            card.appendChild(header);

            const list = document.createElement('div');
            list.className = 'ff-supply__card-list';

            const addRow = (label, value, options = {}) => {
                const row = document.createElement('div');
                row.className = 'ff-supply__card-row';
                const labelEl = document.createElement('span');
                labelEl.className = 'ff-supply__card-label';
                labelEl.textContent = label;
                const valueEl = document.createElement('span');
                valueEl.className = 'ff-supply__card-value';

                const displayValue = value || value === 0 ? String(value) : '—';
                if (options.highlight) {
                    const badge = document.createElement('span');
                    badge.className = 'ff-supply__card-highlight';
                    badge.dataset.color = options.highlight;
                    badge.textContent = displayValue;
                    badge.title = displayValue;
                    valueEl.appendChild(badge);
                } else {
                    valueEl.textContent = displayValue;
                    if (displayValue && displayValue !== '—') {
                        valueEl.title = displayValue;
                    }
                }

                row.append(labelEl, valueEl);
                list.appendChild(row);
            };

            addRow('Баркод', item.ean || '—');
            addRow('Артикул WB', item.wb_article || '—');
            addRow('Артикул продавца', item.seller_article || '—');
            addRow('Кол-во заявлено', formatNumber(item.declared_qty));
            addRow('Кол-во упаковано', formatNumber(item.packed_qty));
            addRow('Кол-во принято', formatNumber(item.accepted_qty));

            visibleCustom.forEach((col) => {
                const cell = item.custom && item.custom[col.id] ? item.custom[col.id] : { value: defaultValueForType(col.type), highlight: '' };
                const value = renderCustomValue(cell.value, col.type, col.options);
                const highlight = cell.highlight || '';
                addRow(col.label, value || '—', highlight ? { highlight } : {});
            });

            card.appendChild(list);
            fragment.appendChild(card);
        });

        cardsContainer.innerHTML = '';
        cardsContainer.appendChild(fragment);
        cardsContainer.removeAttribute('hidden');
    }

    function createWorkingColumnsFromState() {
        return state.columns.map((col) => {
            const copy = {
                id: col.id,
                label: col.label || col.id,
                type: col.type,
                locked: Boolean(col.locked),
                visible: isColumnVisible(col.id),
                source: col.source || (col.locked ? 'base' : 'custom'),
                options: Array.isArray(col.options) ? [...col.options] : [],
                field: col.field || null,
                isNew: false,
            };
            if (copy.source === 'custom') {
                if (copy.type === 'status') {
                    normalizeStatusOptions(copy);
                } else {
                    copy.options = [];
                }
            }
            return copy;
        });
    }

    function getStandardColumns() {
        const base = BASE_COLUMNS.map((col) => ({
            id: col.id,
            label: col.label,
            type: col.type,
            locked: true,
            visible: true,
            source: 'base',
            options: Array.isArray(col.options) ? [...col.options] : [],
            field: col.field || null,
        }));
        const custom = state.originalCustomColumns.map((col) => ({
            id: col.id,
            label: col.label || col.id,
            type: col.type || 'text',
            locked: Boolean(col.locked),
            visible: col.visible !== false,
            source: 'custom',
            options: Array.isArray(col.options) ? [...col.options] : [],
            field: col.field || null,
        }));
        return [...base, ...custom];
    }

    function getTypeTitle(type) {
        return COLUMN_TYPE_TITLES[type] || type;
    }

    function openColumnsGuide() {
        if (!columnsGuideTemplate || document.querySelector('[data-columns-guide-modal]')) {
            return;
        }

        const modal = columnsGuideTemplate.content.firstElementChild.cloneNode(true);
        modal.dataset.columnsGuideModal = 'true';
        const closeButtons = modal.querySelectorAll('[data-columns-guide-close]');

        function closeGuide() {
            modal.remove();
        }

        closeButtons.forEach((btn) => {
            btn.addEventListener('click', closeGuide);
        });

        modal.addEventListener('click', (event) => {
            if (event.target === modal) {
                closeGuide();
            }
        });

        document.body.appendChild(modal);
    }

    function openManageColumns() {
        if (!manageColumnsTemplate || manageColumnsModal) {
            return;
        }

        if (columnsPanel && !columnsPanel.hidden) {
            closeColumnsPanel();
        }

        const modal = manageColumnsTemplate.content.firstElementChild.cloneNode(true);
        const list = modal.querySelector('[data-manage-columns-list]');
        const saveBtn = modal.querySelector('[data-columns-modal-save]');
        const cancelBtn = modal.querySelector('[data-columns-modal-cancel]');
        const closeBtn = modal.querySelector('[data-columns-modal-close]');
        const resetBtn = modal.querySelector('[data-columns-modal-reset]');
        const addBtn = modal.querySelector('[data-columns-modal-add]');

        let workingColumns = createWorkingColumnsFromState();
        let draggingId = null;
        let pointerDownId = null;
        let dragOffset = null;
        let cardElement = null;
        const previousOverflow = document.body.style.overflow;

        function closeModal() {
            if (!manageColumnsModal) {
                return;
            }
            document.removeEventListener('pointermove', onDragMove);
            document.removeEventListener('pointerup', stopDrag, true);
            document.body.style.overflow = previousOverflow;
            document.removeEventListener('keydown', onKeyDown);
            pointerDownId = null;
            dragOffset = null;
            if (cardElement) {
                cardElement.classList.remove('is-dragging');
            }
            manageColumnsModal.remove();
            manageColumnsModal = null;
        }

        function onKeyDown(event) {
            if (event.key === 'Escape') {
                event.preventDefault();
                closeModal();
            }
        }

        function moveColumn(sourceId, targetId, insertAfter) {
            if (sourceId === targetId) {
                return;
            }
            const fromIndex = workingColumns.findIndex((col) => col.id === sourceId);
            let newArray = workingColumns;
            if (fromIndex === -1) {
                return;
            }
            const [moved] = newArray.splice(fromIndex, 1);
            let targetIndex = newArray.findIndex((col) => col.id === targetId);
            if (targetIndex === -1) {
                newArray.push(moved);
            } else {
                if (insertAfter) {
                    targetIndex += 1;
                }
                if (targetIndex < 0) {
                    targetIndex = 0;
                }
                if (targetIndex > newArray.length) {
                    targetIndex = newArray.length;
                }
                newArray.splice(targetIndex, 0, moved);
            }
            workingColumns = newArray;
        }

        function renderManageList() {
            list.innerHTML = '';
            workingColumns.forEach((col, index) => {
                const item = document.createElement('div');
                item.className = 'ff-supply__columns-driver';
                item.dataset.id = col.id;
                item.dataset.index = index;
                if (col.locked) {
                    item.classList.add('is-locked');
                }
                if (!col.visible && !col.locked) {
                    item.classList.add('is-hidden');
                }

                const handle = document.createElement('span');
                handle.className = 'ff-supply__columns-handle';
                handle.textContent = '☰';
                handle.draggable = true;
                handle.addEventListener('dragstart', (event) => {
                    draggingId = col.id;
                    item.classList.add('is-dragging');
                    event.dataTransfer.effectAllowed = 'move';
                    event.dataTransfer.setData('text/plain', col.id);
                });
                handle.addEventListener('dragend', () => {
                    draggingId = null;
                    item.classList.remove('is-dragging');
                });

                item.addEventListener('dragover', (event) => {
                    if (!draggingId || draggingId === col.id) {
                        return;
                    }
                    event.preventDefault();
                    event.dataTransfer.dropEffect = 'move';
                    item.classList.add('is-over');
                });

                item.addEventListener('dragleave', () => {
                    item.classList.remove('is-over');
                });

                item.addEventListener('drop', (event) => {
                    if (!draggingId) {
                        return;
                    }
                    event.preventDefault();
                    event.stopPropagation();
                    item.classList.remove('is-over');
                    const rect = item.getBoundingClientRect();
                    const insertAfter = (event.clientY - rect.top) > rect.height / 2;
                    moveColumn(draggingId, col.id, insertAfter);
                    draggingId = null;
                    renderManageList();
                });

                const info = document.createElement('div');
                info.className = 'ff-supply__columns-info';

                const nameInput = document.createElement('input');
                nameInput.type = 'text';
                nameInput.value = col.label || '';
                nameInput.placeholder = 'Название столбца';
                nameInput.disabled = col.locked;
                nameInput.addEventListener('input', () => {
                    col.label = nameInput.value;
                });
                info.appendChild(nameInput);

                if (col.source === 'custom') {
                    const typeControl = document.createElement('label');
                    typeControl.className = 'ff-supply__columns-type-control';
                    typeControl.textContent = 'Тип';
                    const typeSelect = document.createElement('select');
                    typeSelect.className = 'ff-supply__columns-type-select';
                    COLUMN_TYPE_OPTIONS.forEach((typeKey) => {
                        const option = document.createElement('option');
                        option.value = typeKey;
                        option.textContent = COLUMN_TYPE_TITLES[typeKey];
                        typeSelect.appendChild(option);
                    });
                    if (!COLUMN_TYPE_OPTIONS.includes(col.type)) {
                        col.type = 'text';
                    }
                    typeSelect.value = col.type;
                    typeSelect.addEventListener('change', () => {
                        col.type = typeSelect.value;
                        if (col.type === 'status') {
                            normalizeStatusOptions(col);
                        } else {
                            col.options = [];
                        }
                        renderManageList();
                    });
                    typeControl.appendChild(typeSelect);
                    info.appendChild(typeControl);
                } else {
                    const tags = document.createElement('div');
                    tags.className = 'ff-supply__columns-tags';
                    const typeTag = document.createElement('span');
                    typeTag.className = 'ff-supply__columns-tag';
                    typeTag.textContent = getTypeTitle(col.type);
                    tags.appendChild(typeTag);
                    const lockedTag = document.createElement('span');
                    lockedTag.className = 'ff-supply__columns-tag ff-supply__columns-tag--locked';
                    lockedTag.textContent = 'Обязательный';
                    tags.appendChild(lockedTag);
                    info.appendChild(tags);
                }

                if (col.source === 'custom' && col.type === 'status') {
                    normalizeStatusOptions(col);
                    const statusBlock = document.createElement('div');
                    statusBlock.className = 'ff-supply__columns-status';
                    col.options.forEach((optionValue, optionIndex) => {
                        const optionRow = document.createElement('div');
                        optionRow.className = 'ff-supply__columns-status-row';
                        const optionInput = document.createElement('input');
                        optionInput.type = 'text';
                        optionInput.value = optionValue;
                        optionInput.placeholder = 'Значение статуса';
                        optionInput.addEventListener('input', () => {
                            col.options[optionIndex] = optionInput.value;
                        });
                        optionRow.appendChild(optionInput);
                        const optionRemove = document.createElement('button');
                        optionRemove.type = 'button';
                        optionRemove.className = 'ff-supply__columns-status-remove';
                        optionRemove.textContent = '✕';
                        optionRemove.title = 'Удалить значение';
                        optionRemove.addEventListener('click', () => {
                            col.options.splice(optionIndex, 1);
                            renderManageList();
                        });
                        optionRow.appendChild(optionRemove);
                        statusBlock.appendChild(optionRow);
                    });
                    const addOptionBtn = document.createElement('button');
                    addOptionBtn.type = 'button';
                    addOptionBtn.className = 'ff-supply__columns-status-add';
                    addOptionBtn.textContent = '+ Значение';
                    addOptionBtn.addEventListener('click', () => {
                        col.options.push('Новый статус');
                        renderManageList();
                    });
                    statusBlock.appendChild(addOptionBtn);
                    info.appendChild(statusBlock);
                }

                if (col.source === 'custom' && col.type !== 'status') {
                    col.options = [];
                }

                const actions = document.createElement('div');
                actions.className = 'ff-supply__columns-actions';

                const toggleLabel = document.createElement('label');
                toggleLabel.className = 'ff-supply__columns-toggle';
                const toggleInput = document.createElement('input');
                toggleInput.type = 'checkbox';
                toggleInput.checked = col.visible !== false;
                toggleInput.disabled = false;
                toggleInput.addEventListener('change', () => {
                    col.visible = toggleInput.checked;
                    item.classList.toggle('is-hidden', !col.visible && !col.locked);
                });
                toggleLabel.append(toggleInput, document.createTextNode('Показать'));
                actions.appendChild(toggleLabel);

                if (!col.locked) {
                    const deleteBtn = document.createElement('button');
                    deleteBtn.type = 'button';
                    deleteBtn.className = 'ff-supply__columns-delete';
                    deleteBtn.textContent = 'Удалить';
                    deleteBtn.addEventListener('click', () => {
                        const confirmed = window.confirm('Удалить столбец?');
                        if (!confirmed) {
                            return;
                        }
                        workingColumns = workingColumns.filter((current) => current.id !== col.id);
                        renderManageList();
                    });
                    actions.appendChild(deleteBtn);
                }

                item.append(handle, info, actions);
                list.appendChild(item);
            });
        }

        function applyWorkingColumns() {
            workingColumns.forEach((col) => {
                if (!col.label || !col.label.trim()) {
                    col.label = col.id;
                } else {
                    col.label = col.label.trim();
                }
            });

            const previousColumnsMap = new Map(state.columns.map((col) => [col.id, col]));
            const nextIds = new Set(workingColumns.map((col) => col.id));

            state.columns
                .filter((col) => !nextIds.has(col.id))
                .forEach((col) => {
                    state.visibility.delete(col.id);
                    if (col.source === 'custom') {
                        state.items.forEach((item) => {
                            if (item.custom) {
                                delete item.custom[col.id];
                            }
                        });
                    }
                });

            state.columns = workingColumns.map((col) => {
                const existing = previousColumnsMap.get(col.id);
                const source = col.source || (existing ? existing.source : (col.locked ? 'base' : 'custom'));
                const locked = source === 'base' ? true : Boolean(col.locked);
                const label = (col.label || '').trim() || col.id;
                const visible = col.visible !== false;
                const baseField = existing && existing.field ? existing.field : col.field || null;
                const clonedOptions = (source === 'custom' && col.type === 'status')
                    ? (normalizeStatusOptions(col), [...col.options])
                    : (Array.isArray(col.options) ? [...col.options] : []);

                return {
                    id: col.id,
                    label,
                    type: col.type,
                    locked,
                    source,
                    visible,
                    field: baseField,
                    options: clonedOptions,
                };
            });

            state.items.forEach((item) => {
                if (!item.custom) {
                    item.custom = {};
                }
            state.columns.forEach((col) => {
                if (col.source === 'custom' && !Object.prototype.hasOwnProperty.call(item.custom, col.id)) {
                    item.custom[col.id] = { value: defaultValueForType(col.type), highlight: '' };
                }
            });
            Object.keys(item.custom).forEach((key) => {
                const stillExists = state.columns.find((col) => col.source === 'custom' && col.id === key);
                if (!stillExists) {
                    delete item.custom[key];
                }
            });
        });

        updateVisibilitySnapshot();
        scheduleColumnsPersist();
        scheduleCellPersist();
        buildColumnsPanel();
        createHead();
        updateView();
    }

        saveBtn.addEventListener('click', () => {
            applyWorkingColumns();
            closeModal();
        });

        cancelBtn.addEventListener('click', () => {
            closeModal();
        });

        closeBtn.addEventListener('click', () => {
            closeModal();
        });

        resetBtn.addEventListener('click', () => {
            const confirmed = window.confirm('Сбросить к стандартному набору колонок?');
            if (!confirmed) {
                return;
            }
            workingColumns = getStandardColumns();
            renderManageList();
        });

        modal.addEventListener('click', (event) => {
            if (event.target === modal) {
                closeModal();
            }
        });

        document.addEventListener('keydown', onKeyDown);
        document.body.style.overflow = 'hidden';

        manageColumnsModal = modal;
        const card = modal.querySelector('.ff-supply__columns-card');
        cardElement = card;
        const headerEl = modal.querySelector('.ff-supply__columns-card-header');
        const setInitialPosition = () => {
            const maxWidth = Math.min(window.innerWidth - 32, 900);
            const maxHeight = Math.min(window.innerHeight - 32, 780);
            const targetWidth = Math.max(Math.min(window.innerWidth * 0.9, maxWidth), 380);
            const targetHeight = Math.max(Math.min(window.innerHeight * 0.8, maxHeight), Math.min(window.innerHeight * 0.65, maxHeight));
            card.style.width = `${targetWidth}px`;
            card.style.height = `${targetHeight}px`;
            card.style.maxHeight = `${window.innerHeight - 32}px`;
            card.style.maxWidth = `${window.innerWidth - 32}px`;
            card.style.top = '50%';
            card.style.left = '50%';
            card.style.transform = 'translate(-50%, -50%)';
        };
        setInitialPosition();

        function startDrag(event) {
            if (event.button !== undefined && event.button !== 0) {
                return;
            }
            if (event.target.closest('[data-columns-modal-close], [data-columns-modal-save], [data-columns-modal-reset], [data-columns-modal-cancel], .ff-supply__columns-delete, .ff-supply__columns-toggle')) {
                return;
            }
            if (event.target.closest('button, input, select, textarea, label')) {
                return;
            }
            pointerDownId = event.pointerId;
            const rect = card.getBoundingClientRect();
            card.style.transform = 'none';
            card.style.left = `${rect.left}px`;
            card.style.top = `${rect.top}px`;
            card.style.width = `${rect.width}px`;
            card.style.height = `${rect.height}px`;
            dragOffset = {
                x: event.clientX - rect.left,
                y: event.clientY - rect.top,
            };
            card.classList.add('is-dragging');
            event.preventDefault();
            document.addEventListener('pointermove', onDragMove);
            document.addEventListener('pointerup', stopDrag, true);
        }

        function onDragMove(event) {
            if (pointerDownId === null) {
                return;
            }
            const newLeft = event.clientX - dragOffset.x;
            const newTop = event.clientY - dragOffset.y;
            const maxLeft = window.innerWidth - 40;
            const maxTop = window.innerHeight - 40;
            const boundedLeft = Math.min(Math.max(newLeft, 20), maxLeft);
            const boundedTop = Math.min(Math.max(newTop, 20), maxTop);
            card.style.left = `${boundedLeft}px`;
            card.style.top = `${boundedTop}px`;
        }

        function stopDrag() {
            pointerDownId = null;
            dragOffset = null;
            card.classList.remove('is-dragging');
            document.removeEventListener('pointermove', onDragMove);
            document.removeEventListener('pointerup', stopDrag, true);
        }

        renderManageList();
        list.addEventListener('dragover', (event) => {
            if (!draggingId) {
                return;
            }
            event.preventDefault();
            event.dataTransfer.dropEffect = 'move';
        });
        list.addEventListener('drop', (event) => {
            if (!draggingId) {
                return;
            }
            event.preventDefault();
            const currentIndex = workingColumns.findIndex((col) => col.id === draggingId);
            if (currentIndex !== -1) {
                const [moved] = workingColumns.splice(currentIndex, 1);
                workingColumns.push(moved);
            }
            draggingId = null;
            renderManageList();
        });

        document.body.appendChild(modal);
        const firstEditable = modal.querySelector('.ff-supply__columns-info input:not([disabled])');
        if (firstEditable) {
            firstEditable.focus();
            firstEditable.select();
        }

        headerEl.addEventListener('pointerdown', startDrag);
        if (addBtn) {
            addBtn.addEventListener('click', () => {
                const newColumn = {
                    id: generateCustomColumnId(),
                    label: '',
                    type: 'text',
                    locked: false,
                    visible: true,
                    source: 'custom',
                    options: [],
                    isNew: true,
                };
                workingColumns.unshift(newColumn);
                renderManageList();
                const focusTarget = list.querySelector(`[data-id="${newColumn.id}"] .ff-supply__columns-info input[type="text"]`);
                if (focusTarget) {
                    focusTarget.focus();
                }
            });
        }
    }

    function filterItems() {
        const query = normalize(state.search);
        if (!query) {
            return state.items;
        }
        return state.items.filter((item) => {
            const haystack = [
                item.ean,
                item.wb_article,
                item.seller_article,
                item.brand,
                item.subject,
            ].filter(Boolean).join(' ').toLowerCase();
            return haystack.includes(query);
        });
    }

    function updateView() {
        clearStates();
        const filtered = filterItems();
        if (!state.items.length) {
            setStateVisibility('empty');
            tableScroll.hidden = true;
            if (cardsContainer) {
                cardsContainer.innerHTML = '';
                cardsContainer.setAttribute('hidden', '');
            }
            return;
        }
        if (!filtered.length) {
            setStateVisibility('no-results');
            tableScroll.hidden = true;
            if (cardsContainer) {
                cardsContainer.innerHTML = '';
                cardsContainer.setAttribute('hidden', '');
            }
            return;
        }
        tableScroll.hidden = false;
        renderTable(filtered);
        renderCards(filtered);
    }

    function openColumnsPanel() {
        if (!columnsPanel) {
            return;
        }
        columnsPanel.hidden = false;
        document.addEventListener('mousedown', handleOutsideClick);
        document.addEventListener('keydown', handleEscape);
    }

    function closeColumnsPanel() {
        if (!columnsPanel || columnsPanel.hidden) {
            return;
        }
        columnsPanel.hidden = true;
        document.removeEventListener('mousedown', handleOutsideClick);
        document.removeEventListener('keydown', handleEscape);
    }

    function handleOutsideClick(event) {
        if (!columnsPanel || columnsPanel.hidden) {
            return;
        }
        if (columnsPanel.contains(event.target) || (columnsToggleBtn && columnsToggleBtn.contains(event.target))) {
            return;
        }
        closeColumnsPanel();
    }

    function handleEscape(event) {
        if (event.key === 'Escape') {
            closeColumnsPanel();
            closeActiveEditor();
            closeHighlightMenu();
        }
    }

    function closeActiveEditor(commit) {
        if (!state.activeEditor) {
            return;
        }
        const { cell, input, column, row } = state.activeEditor;
        if (commit) {
            const newValue = readEditorValue(input, column.type);
            updateCellValue(row, column, newValue);
        }
        if (cell.contains(input)) {
            cell.removeChild(input);
        }
        cell.querySelector('.ff-supply__cell-value').textContent = renderCustomValue(row.custom[column.id].value, column.type, column.options);
        state.activeEditor = null;
    }

    function readEditorValue(input, type) {
        if (type === 'checkbox') {
            return Boolean(input.checked);
        }
        if (type === 'number') {
            const num = Number(input.value);
            return Number.isFinite(num) ? num : 0;
        }
        return input.value;
    }

    function updateCellValue(row, column, newValue) {
        if (!row.custom) {
            row.custom = {};
        }
        const cellState = row.custom[column.id] || { value: defaultValueForType(column.type), highlight: '' };
        cellState.value = newValue;
        row.custom[column.id] = cellState;
        saveCellState();
    }

    function openEditor(cell) {
        const columnId = cell.dataset.columnId;
        const column = state.columns.find((col) => col.id === columnId);
        if (!column) {
            return;
        }
        const rowId = cell.dataset.rowId;
        const row = state.items.find((item) => item.id === rowId);
        if (!row) {
            return;
        }
        if (column.type === 'checkbox') {
            const current = row.custom[column.id]?.value || false;
            updateCellValue(row, column, !current);
            cell.querySelector('.ff-supply__cell-value').textContent = renderCustomValue(!current, column.type, column.options);
            saveCellState();
            return;
        }

        closeActiveEditor(false);
        const editor = createEditor(column, row.custom[column.id]?.value);
        cell.appendChild(editor);
        editor.focus();
        if (editor.select) {
            editor.select();
        }
        const commitAndClose = (save) => {
            closeActiveEditor(save);
        };
        editor.addEventListener('blur', () => commitAndClose(true));
        editor.addEventListener('keydown', (event) => {
            if (event.key === 'Enter' && column.type !== 'note') {
                event.preventDefault();
                commitAndClose(true);
            }
            if (event.key === 'Escape') {
                event.preventDefault();
                commitAndClose(false);
            }
        });
        state.activeEditor = { cell, input: editor, column, row };
    }

    function createEditor(column, currentValue) {
        if (column.type === 'note') {
            const textarea = document.createElement('textarea');
            textarea.className = 'ff-supply__cell-editor';
            textarea.value = currentValue || '';
            textarea.rows = 3;
            return textarea;
        }
        if (column.type === 'status' && Array.isArray(column.options) && column.options.length) {
            const select = document.createElement('select');
            select.className = 'ff-supply__cell-editor';
            column.options.forEach((option) => {
                const opt = document.createElement('option');
                opt.value = option;
                opt.textContent = option;
                if (option === currentValue) {
                    opt.selected = true;
                }
                select.appendChild(opt);
            });
            return select;
        }
        if (column.type === 'date') {
            const input = document.createElement('input');
            input.type = 'date';
            input.className = 'ff-supply__cell-editor';
            if (currentValue) {
                const date = new Date(currentValue);
                if (!Number.isNaN(date.getTime())) {
                    input.value = date.toISOString().slice(0, 10);
                }
            }
            return input;
        }
        const input = document.createElement('input');
        input.type = column.type === 'number' ? 'number' : 'text';
        input.className = 'ff-supply__cell-editor';
        input.value = currentValue || '';
        return input;
    }

    function updateHighlight(cell, color) {
        const columnId = cell.dataset.columnId;
        const column = state.columns.find((col) => col.id === columnId);
        const rowId = cell.dataset.rowId;
        const row = state.items.find((item) => item.id === rowId);
        if (!row || !column) {
            return;
        }
        if (!row.custom[column.id]) {
            row.custom[column.id] = { value: defaultValueForType(column.type), highlight: '' };
        }
        row.custom[column.id].highlight = color;
        cell.classList.remove('ff-supply__cell--highlight-red', 'ff-supply__cell--highlight-yellow', 'ff-supply__cell--highlight-green');
        if (color) {
            cell.classList.add(`ff-supply__cell--highlight-${color}`);
        }
        saveCellState();
    }

    function openHighlightMenu(cell, trigger) {
        closeHighlightMenu();
        const menu = document.createElement('div');
        menu.className = 'ff-supply__highlight-menu';
        ['green', 'yellow', 'red', ''].forEach((color) => {
            const dot = document.createElement('button');
            dot.type = 'button';
            dot.className = 'ff-supply__highlight-dot';
            dot.dataset.color = color;
            dot.addEventListener('click', () => {
                updateHighlight(cell, color);
                closeHighlightMenu();
            });
            menu.appendChild(dot);
        });
        cell.appendChild(menu);
        state.activeHighlightMenu = { cell, menu };
    }

    function closeHighlightMenu() {
        if (!state.activeHighlightMenu) {
            return;
        }
        const { cell, menu } = state.activeHighlightMenu;
        if (cell.contains(menu)) {
            cell.removeChild(menu);
        }
        state.activeHighlightMenu = null;
    }

    function handleTableClick(event) {
        const trigger = event.target.closest('[data-highlight-trigger]');
        if (trigger) {
            const cell = trigger.closest('[data-custom-cell="true"]');
            if (cell) {
                if (state.activeHighlightMenu && state.activeHighlightMenu.cell === cell) {
                    closeHighlightMenu();
                } else {
                    openHighlightMenu(cell, trigger);
                }
            }
            event.stopPropagation();
            return;
        }

        const cell = event.target.closest('[data-custom-cell="true"]');
        if (cell) {
            openEditor(cell);
        }
    }

    function handleTableDoubleClick(event) {
        const cell = event.target.closest('[data-custom-cell="true"]');
        if (cell) {
            openEditor(cell);
        }
    }

    function resetVisibility() {
        updateVisibilitySnapshot();
        saveVisibility();
        buildColumnsPanel();
        updateView();
    }

    function downloadTable() {
        const columns = state.columns;
        const rows = state.items.map((item) => {
            return columns.map((col) => {
                if (col.source === 'custom') {
                    const cell = item.custom?.[col.id];
                    return renderCustomValue(cell ? cell.value : '', col.type, col.options);
                }
                if (col.id === 'subject') {
                    return resolveSubject(item) || '';
                }
                if (col.type === 'photo') {
                    return item[col.field] || '';
                }
                if (col.type === 'number') {
                    return item[col.field] || 0;
                }
                if (col.type === 'date') {
                    return item[col.field] || '';
                }
                return item[col.field] || '';
            });
        });
        const header = columns.map((col) => col.label);
        const csvContent = [header, ...rows]
            .map((row) => row.map((value) => formatCsvValue(value)).join(';'))
            .join('\n');
        const blob = new Blob(['﻿' + csvContent], { type: 'text/csv;charset=utf-8;' });
        const filename = `supply_${supply.supply_number || supply.id}.csv`;
        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(link.href);
    }

    function formatCsvValue(value) {
        if (value === null || typeof value === 'undefined') {
            return '';
        }
        const str = value.toString();
        if (str.includes(';') || str.includes('"') || str.includes('\n')) {
            return '"' + str.replace(/"/g, '""') + '"';
        }
        return str;
    }

    function initKizDropdown(wrapper) {
        const trigger = wrapper.querySelector('[data-kiz-trigger]');
        const dropdown = wrapper.querySelector('[data-kiz-dropdown]');
        const listNode = wrapper.querySelector('[data-kiz-list]');
        const emptyNode = wrapper.querySelector('[data-kiz-empty]');
        const errorNode = wrapper.querySelector('[data-kiz-error]');
        const closeBtn = wrapper.querySelector('[data-kiz-close]');
        const listUrl = wrapper.dataset.listUrl;
        const downloadTemplate = wrapper.dataset.downloadTemplate || '';
        if (!trigger || !dropdown || !listNode || !listUrl) {
            return;
        }

        let files = [];
        let isFetching = false;

        fetchList();

        trigger.addEventListener('click', () => {
            if (trigger.disabled || isFetching) {
                return;
            }
            dropdown.hidden = !dropdown.hidden;
        });

        document.addEventListener('click', (event) => {
            if (!dropdown.hidden && !wrapper.contains(event.target)) {
                dropdown.hidden = true;
            }
        });

        if (closeBtn) {
            closeBtn.addEventListener('click', () => {
                dropdown.hidden = true;
            });
        }

        listNode.addEventListener('click', (event) => {
            const item = event.target.closest('[data-kiz-item]');
            if (!item) {
                return;
            }
            const filename = item.dataset.filename;
            if (!filename || !downloadTemplate) {
                return;
            }
            const url = downloadTemplate.replace('__FILENAME__', encodeURIComponent(filename));
            window.open(url, '_blank');
            dropdown.hidden = true;
        });

        function fetchList() {
            isFetching = true;
            trigger.dataset.loading = '1';
            setError('');
            fetch(listUrl, { credentials: 'same-origin' })
                .then((response) => {
                    if (!response.ok) {
                        const err = new Error('Ошибка');
                        err.status = response.status;
                        throw err;
                    }
                    return response.json();
                })
                .then((payload) => {
                    files = Array.isArray(payload.files) ? payload.files : [];
                    render();
                })
                .catch((error) => {
                    handleError(error);
                })
                .finally(() => {
                    isFetching = false;
                    delete trigger.dataset.loading;
                });
        }

        function render() {
            listNode.innerHTML = '';
            if (!files.length) {
                trigger.disabled = true;
                trigger.title = 'Файлы КИЗ отсутствуют';
                if (emptyNode) {
                    emptyNode.hidden = false;
                }
                return;
            }
            trigger.disabled = false;
            trigger.title = 'КИЗ (PDF)';
            if (emptyNode) {
                emptyNode.hidden = true;
            }
            files.forEach((file) => {
                const li = document.createElement('li');
                li.dataset.kizItem = '1';
                li.dataset.filename = file.filename;
                li.textContent = file.original_name || file.filename;
                listNode.appendChild(li);
            });
        }

        function setError(message) {
            if (!errorNode) {
                return;
            }
            if (!message) {
                errorNode.hidden = true;
                errorNode.textContent = '';
                return;
            }
            errorNode.hidden = false;
            errorNode.textContent = message;
        }

        function handleError(error) {
            trigger.disabled = true;
            if (error && error.status === 403) {
                trigger.title = 'Нет прав для просмотра файлов КИЗ';
                setError('Недостаточно прав для просмотра файлов КИЗ.');
            } else {
                trigger.title = 'Не удалось загрузить список КИЗ';
                setError('Не удалось загрузить список файлов.');
            }
        }
    }

    // removed supply XLSX inline exporter — moved to packaging screen

    function initEvents() {
        if (searchInput) {
            let timer;
            searchInput.addEventListener('input', () => {
                clearTimeout(timer);
                timer = setTimeout(() => {
                    state.search = normalize(searchInput.value);
                    updateView();
                }, 160);
            });
        }

        if (downloadBtn) {
            downloadBtn.addEventListener('click', downloadTable);
        }

        if (columnsToggleBtn) {
            columnsToggleBtn.addEventListener('click', () => {
                if (columnsPanel && columnsPanel.hidden) {
                    openColumnsPanel();
                } else {
                    closeColumnsPanel();
                }
            });
        }

        if (columnsCloseBtn) {
            columnsCloseBtn.addEventListener('click', closeColumnsPanel);
        }

        if (columnsResetBtn) {
            columnsResetBtn.addEventListener('click', resetVisibility);
        }

        if (manageColumnsBtn) {
            manageColumnsBtn.addEventListener('click', openManageColumns);
        }

        if (columnsGuideBtn) {
            columnsGuideBtn.addEventListener('click', openColumnsGuide);
        }

        tableBody.addEventListener('click', handleTableClick);
        tableBody.addEventListener('dblclick', handleTableDoubleClick);
        document.addEventListener('click', (event) => {
            if (!event.target.closest('[data-highlight-trigger]')) {
                closeHighlightMenu();
            }
        });

        // Row print button → open modal for single code
        document.addEventListener('click', (e) => {
            const btn = e.target.closest('.js-print-ean');
            if (!btn) return;
            const ean = (btn.dataset.ean || '').trim();
            if (!ean) return;
            openPrintModal({ mode: 'single', code: ean });
        });

        // Bulk print button → open modal for current list
        if (PRINT_ALL_BTN) {
            PRINT_ALL_BTN.addEventListener('click', () => {
                openPrintModal({ mode: 'bulk' });
            });
        }
    }

    function init() {
        initColumns();
        buildColumnsPanel();
        createHead();
        updateView();
        initEvents();
        if (kizWrapper) {
            initKizDropdown(kizWrapper);
        }
        setTimeout(() => {
            clearStates();
            tableScroll.hidden = state.items.length === 0;
        }, 200);
    }

    init();
})();
