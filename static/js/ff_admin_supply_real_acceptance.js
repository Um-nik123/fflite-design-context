(function () {
    'use strict';

    const config = window.ffRealAcceptanceConfig || {};
    const saveBtn = document.querySelector('[data-action="save-acceptance"]');
    const successBox = document.querySelector('[data-state="success"]');
    const errorBox = document.querySelector('[data-state="error"]');
    const scannerInput = document.querySelector('[data-scanner-input]');
    const operatorSelect = document.querySelector('[data-acceptance-operator-select]');
    const focusScannerBtn = document.querySelector('[data-action="focus-scanner"]');
    const uploadDefectPhotoBtn = document.querySelector('[data-action="upload-defect-photo"]');
    const uploadDefectPhotoInput = document.getElementById('ff-acceptance-defect-photo-input');
    const defectPhotoList = document.querySelector('[data-defect-photo-list]');
    const startedAtLabel = document.querySelector('[data-started-at-label]');
    const finishedAtLabel = document.querySelector('[data-finished-at-label]');
    const scanFeedback = document.querySelector('[data-scan-feedback]');
    const rows = Array.from(document.querySelectorAll('[data-acceptance-row]'));
    const stickyHeader = document.querySelector('[data-acceptance-sticky]');
    const navToggleBtn = document.querySelector('[data-action="toggle-nav"]');
    const leaveModal = document.querySelector('[data-acceptance-leave-modal]');
    const leaveSaveBtn = leaveModal?.querySelector('[data-leave-save]');
    const leaveCancelBtn = leaveModal?.querySelector('[data-leave-cancel]');
    const leaveDiscardBtn = leaveModal?.querySelector('[data-leave-discard]');
    const leaveCloseBtn = leaveModal?.querySelector('[data-leave-close]');
    const totalTargets = {
        good: document.querySelector('[data-total="good"]'),
        repairable: document.querySelector('[data-total="repairable"]'),
        nonrepairable: document.querySelector('[data-total="nonrepairable"]'),
        anonymous: document.querySelector('[data-total="anonymous"]'),
        saved: document.querySelector('[data-total="saved"]'),
        pending: document.querySelector('[data-total="pending"]'),
    };
    // Снимок good_qty по item_id на момент последнего успешного save
    // (или первичной загрузки страницы). Используется для плашек
    // «Уже сохранено» / «Нужно сохранить». Хранится только в памяти.
    const savedGoodByItemId = new Map();
    function captureSavedGoodSnapshot() {
        savedGoodByItemId.clear();
        document.querySelectorAll('[data-acceptance-row]').forEach((row) => {
            const itemId = Number(row.getAttribute('data-item-id'));
            if (!itemId) return;
            savedGoodByItemId.set(itemId, readNumericValue(row, 'good_qty'));
        });
    }
    const table = document.querySelector('.ff-acceptance-table');
    let hasUnsavedChanges = false;
    let allowUnload = false;
    let pendingNavigation = null;
    let historyGuardActive = false;
    let startedTouched = Boolean(config.startedAt);
    let touchRequest = null;
    let defectPhotos = Array.isArray(config.defectPhotos) ? config.defectPhotos.slice() : [];
    const canDeleteDefectPhotos = Boolean(config.canDeleteDefectPhotos);

    function disablePageTooltips() {
        document.querySelectorAll('[data-bs-toggle="tooltip"]').forEach((node) => {
            node.removeAttribute('data-bs-toggle');
        });
        document.querySelectorAll('[title]').forEach((node) => {
            node.removeAttribute('title');
        });
    }

    disablePageTooltips();

    if (!saveBtn || !config.saveUrl) {
        return;
    }

    function markDirty() {
        hasUnsavedChanges = true;
        if (!historyGuardActive) {
            history.pushState({ ffGuard: true }, '', window.location.href);
            historyGuardActive = true;
        }
    }

    function updateTimestampLabels(payload) {
        if (payload && payload.started_at) {
            startedTouched = true;
        }
        if (startedAtLabel) {
            const nextStarted = (payload && payload.started_at_label) || config.startedAtLabel || '—';
            startedAtLabel.textContent = `Начата: ${nextStarted || '—'}`;
        }
        if (finishedAtLabel) {
            const nextFinished = (payload && payload.finished_at_label) || config.finishedAtLabel || '—';
            finishedAtLabel.textContent = `Закончена: ${nextFinished || '—'}`;
        }
        if (payload && payload.started_at_label) {
            config.startedAtLabel = payload.started_at_label;
        }
        if (payload && payload.finished_at_label) {
            config.finishedAtLabel = payload.finished_at_label;
        }
        if (payload && payload.started_at) {
            config.startedAt = payload.started_at;
        }
        if (payload && payload.finished_at) {
            config.finishedAt = payload.finished_at;
        }
    }

    function renderDefectPhotos() {
        if (!defectPhotoList) {
            return;
        }
        defectPhotoList.innerHTML = '';
        if (!Array.isArray(defectPhotos) || !defectPhotos.length) {
            const empty = document.createElement('span');
            empty.className = 'ff-acceptance-defect-photos__empty';
            empty.textContent = 'Фото брака не загружены';
            defectPhotoList.appendChild(empty);
            scheduleStickyUpdate();
            return;
        }
        let renderedCount = 0;
        defectPhotos.forEach((photo, index) => {
            if (!photo || !photo.url) {
                return;
            }
            const card = document.createElement('div');
            card.className = 'ff-acceptance-defect-photo-card';

            const anchor = document.createElement('a');
            anchor.href = photo.url;
            anchor.target = '_blank';
            anchor.rel = 'noopener';
            anchor.className = 'ff-acceptance-defect-photo';

            const image = document.createElement('img');
            image.src = photo.url;
            image.alt = `Фото брака ${index + 1}`;
            image.loading = 'lazy';
            anchor.appendChild(image);

            const caption = document.createElement('span');
            caption.textContent = photo.uploaded_at_label || 'Открыть';
            anchor.appendChild(caption);
            card.appendChild(anchor);

            if (canDeleteDefectPhotos && photo.id) {
                const deleteBtn = document.createElement('button');
                deleteBtn.type = 'button';
                deleteBtn.className = 'ff-acceptance-defect-photo-delete';
                deleteBtn.setAttribute('data-action', 'delete-defect-photo');
                deleteBtn.setAttribute('data-photo-id', String(photo.id));
                deleteBtn.setAttribute('aria-label', 'Удалить фото брака');
                deleteBtn.textContent = '❌';
                card.appendChild(deleteBtn);
            }

            defectPhotoList.appendChild(card);
            renderedCount += 1;
        });
        if (!renderedCount) {
            const empty = document.createElement('span');
            empty.className = 'ff-acceptance-defect-photos__empty';
            empty.textContent = 'Фото брака не загружены';
            defectPhotoList.appendChild(empty);
        }
        scheduleStickyUpdate();
    }

    function buildDeleteDefectPhotoUrl(photoId) {
        const template = String(config.photoDeleteUrlTemplate || '').trim();
        const normalizedId = String(photoId || '').trim();
        if (!template || !normalizedId) {
            return '';
        }
        return template.replace('__PHOTO_ID__', encodeURIComponent(normalizedId));
    }

    async function deleteDefectPhoto(photoId) {
        if (!canDeleteDefectPhotos) {
            return;
        }
        const normalizedId = String(photoId || '').trim().toLowerCase();
        const url = buildDeleteDefectPhotoUrl(normalizedId);
        if (!normalizedId || !url) {
            showMessage(errorBox, 'Не удалось определить фото для удаления');
            return;
        }
        hideMessages();
        try {
            const resp = await fetch(url, {
                method: 'DELETE',
                headers: {
                    'X-CSRF-Token': config.csrfToken || '',
                },
                credentials: 'same-origin',
            });
            const data = await resp.json().catch(() => ({}));
            if (!resp.ok || !data || data.status !== 'ok') {
                const message = data && data.message ? data.message : 'Не удалось удалить фото';
                showMessage(errorBox, message);
                return;
            }
            if (Array.isArray(data.photos)) {
                defectPhotos = data.photos;
            } else {
                defectPhotos = defectPhotos.filter((photo) => String((photo && photo.id) || '') !== normalizedId);
            }
            renderDefectPhotos();
            showMessage(successBox, 'Фото брака удалено');
        } catch (err) {
            showMessage(errorBox, 'Ошибка сети: ' + err.message);
        }
    }

    async function ensureStartedTouched(reason) {
        if (startedTouched || !config.touchUrl) {
            return false;
        }
        if (touchRequest) {
            return touchRequest;
        }
        touchRequest = fetch(config.touchUrl, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'X-CSRF-Token': config.csrfToken || '',
            },
            credentials: 'same-origin',
            body: JSON.stringify({ reason: reason || 'interaction' }),
        })
            .then((resp) => resp.json().catch(() => ({})).then((data) => ({ ok: resp.ok, data })))
            .then(({ ok, data }) => {
                if (!ok || !data || data.status !== 'ok') {
                    return false;
                }
                updateTimestampLabels(data);
                return true;
            })
            .catch(() => false)
            .finally(() => {
                touchRequest = null;
            });
        return touchRequest;
    }

    async function uploadDefectPhoto(file) {
        if (!file || !config.photoUploadUrl) {
            return;
        }
        hideMessages();
        const formData = new FormData();
        formData.append('file', file);
        try {
            const resp = await fetch(config.photoUploadUrl, {
                method: 'POST',
                body: formData,
                headers: {
                    'X-CSRF-Token': config.csrfToken || '',
                },
                credentials: 'same-origin',
            });
            const data = await resp.json().catch(() => ({}));
            if (!resp.ok || data.status !== 'ok') {
                const message = data && data.message ? data.message : 'Не удалось загрузить фото';
                showMessage(errorBox, message);
                return;
            }
            if (Array.isArray(data.photos)) {
                defectPhotos = data.photos;
                renderDefectPhotos();
            }
            updateTimestampLabels(data);
            showMessage(successBox, 'Фото брака загружено');
        } catch (err) {
            showMessage(errorBox, 'Ошибка сети: ' + err.message);
        }
    }

    function updateStickyOffsets() {
        if (!stickyHeader) {
            return;
        }
        const nav = document.querySelector('.admin-nav-inline-wrap');
        let topOffset = 0;
        if (nav) {
            const styles = window.getComputedStyle(nav);
            if (styles.display !== 'none') {
                const marginBottom = parseFloat(styles.marginBottom) || 0;
                topOffset = nav.getBoundingClientRect().height + marginBottom;
            }
        }
        const stickyStyles = window.getComputedStyle(stickyHeader);
        const stickyMarginBottom = parseFloat(stickyStyles.marginBottom) || 0;
        const stickyHeight = stickyHeader.getBoundingClientRect().height + stickyMarginBottom;
        document.documentElement.style.setProperty('--ff-acceptance-sticky-top', `${topOffset}px`);
        document.documentElement.style.setProperty('--ff-acceptance-sticky-height', `${stickyHeight}px`);
    }

    function scheduleStickyUpdate() {
        window.requestAnimationFrame(updateStickyOffsets);
    }

    scheduleStickyUpdate();
    window.addEventListener('resize', scheduleStickyUpdate);
    if (navToggleBtn) {
        const storageKey = 'ff_acceptance_nav_hidden';
        const isHidden = window.localStorage.getItem(storageKey) === '1';
        if (isHidden) {
            document.body.classList.add('ff-acceptance-nav-hidden');
            navToggleBtn.textContent = 'Показать меню';
            scheduleStickyUpdate();
        }
        navToggleBtn.addEventListener('click', () => {
            const hidden = document.body.classList.toggle('ff-acceptance-nav-hidden');
            navToggleBtn.textContent = hidden ? 'Показать меню' : 'Скрыть меню';
            window.localStorage.setItem(storageKey, hidden ? '1' : '0');
            scheduleStickyUpdate();
        });
    }
    updateTimestampLabels({
        started_at: config.startedAt || null,
        started_at_label: config.startedAtLabel || '—',
        finished_at: config.finishedAt || null,
        finished_at_label: config.finishedAtLabel || '—',
    });
    renderDefectPhotos();
    if (uploadDefectPhotoBtn && uploadDefectPhotoInput) {
        uploadDefectPhotoBtn.addEventListener('click', () => {
            uploadDefectPhotoInput.click();
        });
        uploadDefectPhotoInput.addEventListener('change', () => {
            const file = uploadDefectPhotoInput.files && uploadDefectPhotoInput.files[0];
            uploadDefectPhotoInput.value = '';
            if (file) {
                ensureStartedTouched('photo_upload');
                uploadDefectPhoto(file);
            }
        });
    }
    if (defectPhotoList) {
        defectPhotoList.addEventListener('click', (event) => {
            const deleteBtn = event.target.closest('[data-action="delete-defect-photo"]');
            if (!deleteBtn) {
                return;
            }
            event.preventDefault();
            event.stopPropagation();
            if (deleteBtn.disabled) {
                return;
            }
            const photoId = deleteBtn.getAttribute('data-photo-id') || '';
            if (!photoId) {
                return;
            }
            deleteBtn.disabled = true;
            deleteDefectPhoto(photoId).finally(() => {
                deleteBtn.disabled = false;
            });
        });
    }

    window.addEventListener('beforeunload', (event) => {
        if (!hasUnsavedChanges || allowUnload) {
            return;
        }
        event.preventDefault();
        event.returnValue = '';
    });

    function openLeaveModal(action) {
        if (!leaveModal) {
            return false;
        }
        pendingNavigation = action || null;
        leaveModal.hidden = false;
        return true;
    }

    function closeLeaveModal() {
        if (!leaveModal) return;
        leaveModal.hidden = true;
        pendingNavigation = null;
    }

    document.querySelectorAll('.ff-acceptance-table input, .ff-acceptance-table textarea, .ff-acceptance-table select')
        .forEach((input) => {
            input.addEventListener('input', (event) => {
                if (event.isTrusted) {
                    ensureStartedTouched('manual_input');
                }
                markDirty();
            });
            input.addEventListener('change', (event) => {
                if (event.isTrusted) {
                    ensureStartedTouched('manual_change');
                }
                markDirty();
            });
        });
    operatorSelect?.addEventListener('change', markDirty);

    const rowIndex = buildRowIndex(rows);
    const qtyFields = ['good_qty', 'repairable_defect_qty', 'nonrepairable_defect_qty', 'anonymous_qty'];
    qtyFields.forEach((field) => {
        document.querySelectorAll(`[data-field="${field}"]`).forEach((input) => {
            input.addEventListener('input', handleTotalsChange);
            input.addEventListener('change', handleTotalsChange);
        });
    });

    // Warn on manual over-plan input; explicit confirmation happens on save (server 409 -> confirm flow).
    document.querySelectorAll('[data-field="good_qty"]').forEach((input) => {
        input.addEventListener('change', function() {
            const row = input.closest('[data-acceptance-row]');
            if (!row) return;
            const planQty = Number(row.dataset.planQty) || 0;
            const currentVal = Number(input.value) || 0;
            if (currentVal > planQty) {
                updateScanFeedback({
                    code: formatScanCode(row.dataset.ean || ''),
                    message: `⚠ Выше плана (${currentVal}/${planQty})`,
                    tone: 'warning',
                    name: row.dataset.name || ''
                });
                if (typeof FFUISound !== 'undefined') FFUISound.play('scanner.scan_error');
            }
        });
    });

    captureSavedGoodSnapshot();
    recomputeTotals();

    // Initialize UI sounds
    if (typeof FFUISound !== 'undefined') {
        FFUISound.init();
    }

    function playScanError(eventKey) {
        if (typeof FFUISound === 'undefined') {
            return;
        }
        if (!FFUISound.play(eventKey)) {
            FFUISound.play('scanner.scan_error');
        }
    }

    if (table) {
        table.addEventListener('click', handlePhotoClick);
    }

    function showMessage(box, message) {
        if (!box) return;
        box.textContent = message || box.textContent;
        box.style.display = 'block';
        scheduleStickyUpdate();
        setTimeout(() => {
            box.style.display = 'none';
            scheduleStickyUpdate();
        }, 2500);
    }

    function hideMessages() {
        if (successBox) successBox.style.display = 'none';
        if (errorBox) errorBox.style.display = 'none';
    }

    function readValue(input) {
        if (!input) {
            return '';
        }
        if (input.type === 'number') {
            return input.value === '' ? '' : Number(input.value);
        }
        return input.value || '';
    }

    function collectRows() {
        const rows = [];
        document.querySelectorAll('[data-acceptance-row]').forEach((row) => {
            const itemId = Number(row.getAttribute('data-item-id'));
            if (!itemId) {
                return;
            }
            // Phase 2 optimistic lock: send the row_version that was rendered
            // by the server. Empty for new (never-saved) rows.
            const rowVersion = row.getAttribute('data-row-version') || '';
            rows.push({
                item_id: itemId,
                row_version: rowVersion,
                good_qty: readValue(row.querySelector('[data-field="good_qty"]')),
                repairable_defect_qty: readValue(row.querySelector('[data-field="repairable_defect_qty"]')),
                nonrepairable_defect_qty: readValue(row.querySelector('[data-field="nonrepairable_defect_qty"]')),
                anonymous_qty: readValue(row.querySelector('[data-field="anonymous_qty"]')),
                boxes_count: readValue(row.querySelector('[data-field="boxes_count"]')),
                bags_count: readValue(row.querySelector('[data-field="bags_count"]')),
                comment: readValue(row.querySelector('[data-field="comment"]')),
            });
        });
        return rows;
    }

    // Phase 2: refresh data-row-version after successful save so the next
    // save uses fresh versions and doesn't trip its own optimistic lock.
    function applyRowVersions(rowsVersions) {
        if (!Array.isArray(rowsVersions)) return;
        rowsVersions.forEach((entry) => {
            if (!entry || typeof entry !== 'object') return;
            const itemId = Number(entry.item_id);
            const ver = String(entry.row_version || '');
            if (!itemId) return;
            const row = document.querySelector('[data-acceptance-row][data-item-id="' + itemId + '"]');
            if (row) {
                row.setAttribute('data-row-version', ver);
            }
        });
    }

    function getSelectedOperatorId() {
        if (!operatorSelect) {
            return null;
        }
        const value = operatorSelect.value;
        if (!value) {
            return null;
        }
        const num = Number(value);
        if (!Number.isFinite(num) || num <= 0) {
            return null;
        }
        return num;
    }

    function buildOverPlanConfirmMessage(violations) {
        if (!Array.isArray(violations) || !violations.length) {
            return 'Принято больше, чем заявлено. Подтвердить сохранение?';
        }
        const preview = violations.slice(0, 5).map((row) => {
            const sku = row && row.seller_sku ? String(row.seller_sku) : '';
            const name = row && row.name ? String(row.name) : '';
            const title = sku || name || `item #${row && row.item_id ? row.item_id : '?'}`;
            const good = Number(row && row.good_qty) || 0;
            const plan = Number(row && row.plan_qty) || 0;
            return `• ${title}: ${good} > ${plan}`;
        });
        const tail = violations.length > preview.length ? `\n… и ещё ${violations.length - preview.length} строк.` : '';
        return `Подтвердите сохранение over-plan:\n${preview.join('\n')}${tail}\n\nПродолжить?`;
    }

    async function saveAcceptance(options) {
        const opts = options || {};
        hideMessages();
        const operatorId = getSelectedOperatorId();
        if (!operatorId) {
            showMessage(errorBox, 'Выберите оператора приёмки перед сохранением.');
            return false;
        }
        saveBtn.disabled = true;
        try {
            await ensureStartedTouched('save');
            const rows = collectRows();
            const saveFetch = fetch(config.saveUrl, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'X-CSRF-Token': config.csrfToken || '',
                },
                body: JSON.stringify({
                    rows,
                    operator_id: operatorId,
                    allow_overplan: Boolean(opts.allowOverPlan),
                }),
                credentials: 'same-origin',
            });
            const resp = await (window.FFNetChip ? window.FFNetChip.observe(saveFetch) : saveFetch);
            const data = await resp.json().catch(() => ({}));
            if (!resp.ok || data.status !== 'ok') {
                if (
                    resp.status === 409 &&
                    !opts.allowOverPlan &&
                    data &&
                    data.requires_confirmation &&
                    Array.isArray(data.violations) &&
                    data.violations.length
                ) {
                    const confirmed = window.confirm(buildOverPlanConfirmMessage(data.violations));
                    if (confirmed) {
                        return await saveAcceptance({ allowOverPlan: true });
                    }
                    showMessage(errorBox, 'Сохранение отменено: over-plan не подтверждён.');
                    return false;
                }
                // Phase 2: stale-page conflict — другой сотрудник уже изменил эти строки.
                if (
                    resp.status === 409 &&
                    data &&
                    data.status === 'conflict' &&
                    Array.isArray(data.conflicts) &&
                    data.conflicts.length
                ) {
                    const text =
                        'Экран устарел — данные уже обновлены\n\n' +
                        'Ничего не сломалось.\n\n' +
                        'Эта поставка уже была сохранена чуть раньше с этого или другого устройства.\n' +
                        'Система остановила сохранение, чтобы не перепутать цифры.\n\n' +
                        'Что делать сейчас:\n' +
                        '1. Нажмите F5 (обновить экран)\n' +
                        '2. Дождитесь обновления\n' +
                        '3. Продолжайте работу\n\n' +
                        'Повторно нажимать «Сохранить» не нужно\n\n' +
                        'Почему так бывает:\n' +
                        '— страница была открыта давно\n' +
                        '— открыто несколько вкладок\n' +
                        '— заходили с разных устройств\n' +
                        '— включён VPN или меняется интернет\n' +
                        '— только что закрыли и снова открыли страницу\n\n' +
                        'После обновления всё будет работать как обычно.';
                    if (typeof FFUISound !== 'undefined') {
                        try { FFUISound.play('scanner.scan_error'); } catch (_) {}
                    }
                    window.alert(text);
                    showMessage(errorBox, 'Сначала обновите экран (F5). Данные уже были обновлены ранее.');
                    return false;
                }
                const message = data && data.message ? data.message : 'Не удалось сохранить приёмку';
                showMessage(errorBox, message);
                // Play error sound for plan violation (409)
                if (resp.status === 409 && typeof FFUISound !== 'undefined') {
                    FFUISound.play('scanner.scan_error');
                }
                return false;
            }
            showMessage(successBox, 'Приёмка сохранена');
            hasUnsavedChanges = false;
            captureSavedGoodSnapshot();
            recomputeTotals();
            // Phase 2: refresh DOM row_version so the next save uses the
            // freshly written timestamp and не словит свой же 409.
            if (data && Array.isArray(data.rows_versions)) {
                applyRowVersions(data.rows_versions);
            }
            updateTimestampLabels(data || {});
            if (typeof FFUISound !== 'undefined') FFUISound.play('acceptance.completed');
            return true;
        } catch (err) {
            showMessage(errorBox, 'Ошибка сети: ' + err.message);
            return false;
        } finally {
            saveBtn.disabled = false;
        }
    }

    saveBtn.addEventListener('click', () => { saveAcceptance(); });

    if (scannerInput) {
        scannerInput.addEventListener('keydown', handleScannerKeydown);
        setTimeout(focusScanner, 150);
    }
    if (focusScannerBtn) {
        focusScannerBtn.addEventListener('click', (event) => {
            event.preventDefault();
            focusScanner();
        });
    }

    document.addEventListener('click', (event) => {
        const link = event.target.closest('a');
        if (!link || !hasUnsavedChanges || allowUnload) {
            return;
        }
        const href = link.getAttribute('href') || '';
        if (!href || href.startsWith('#') || link.target === '_blank') {
            return;
        }
        event.preventDefault();
        if (!openLeaveModal(() => {
            allowUnload = true;
            window.location.href = href;
        })) {
            window.location.href = href;
        }
    });

    document.addEventListener('keydown', (event) => {
        const key = event.key.toLowerCase();
        const isReload = event.key === 'F5' || ((event.ctrlKey || event.metaKey) && key === 'r');
        if (!isReload || !hasUnsavedChanges || allowUnload) {
            return;
        }
        event.preventDefault();
        if (!openLeaveModal(() => {
            allowUnload = true;
            window.location.reload();
        })) {
            window.location.reload();
        }
    });

    window.addEventListener('popstate', () => {
        if (!hasUnsavedChanges || allowUnload) {
            return;
        }
        if (historyGuardActive) {
            history.forward();
        }
        openLeaveModal(() => {
            allowUnload = true;
            history.go(-2);
        });
    });

    if (leaveSaveBtn) {
        leaveSaveBtn.addEventListener('click', async () => {
            const ok = await saveAcceptance();
            if (ok) {
                closeLeaveModal();
            }
        });
    }
    leaveCancelBtn?.addEventListener('click', closeLeaveModal);
    leaveCloseBtn?.addEventListener('click', closeLeaveModal);
    if (leaveDiscardBtn) {
        leaveDiscardBtn.addEventListener('click', () => {
            allowUnload = true;
            const nav = pendingNavigation;
            closeLeaveModal();
            if (nav) {
                nav();
            } else {
                window.location.reload();
            }
        });
    }

    function normalizeDigits(value) {
        return (value || '').toString().replace(/\D+/g, '');
    }

    function canonicalGtin(value) {
        const digits = normalizeDigits(value);
        return digits.replace(/^0+/, '') || digits;
    }

    function buildRowIndex(rowElements) {
        const byEan = new Map();
        const bySku = new Map();
        rowElements.forEach((row) => {
            const ean = canonicalGtin(row.dataset.ean || '');
            if (ean && !byEan.has(ean)) {
                byEan.set(ean, row);
            }
            const original = normalizeDigits(row.dataset.ean || '');
            if (original && !byEan.has(original)) {
                byEan.set(original, row);
            }
            const sku = (row.dataset.sku || '').trim().toLowerCase();
            if (sku && !bySku.has(sku)) {
                bySku.set(sku, row);
            }
        });
        return { ean: byEan, sku: bySku };
    }

    function focusScanner() {
        if (!scannerInput) {
            return;
        }
        scannerInput.focus({ preventScroll: true });
        scannerInput.select();
    }

    function handleScannerKeydown(event) {
        if (event.key !== 'Enter') {
            return;
        }
        event.preventDefault();
        const rawValue = scannerInput.value;
        scannerInput.value = '';
        processScan(rawValue);
    }

    function processScan(rawValue) {
        const parsed = parseScanValue(rawValue);
        if (!parsed) {
            updateScanFeedback({
                code: formatScanCode(rawValue),
                message: '❌ Код не распознан',
                tone: 'error'
            });
            playScanError('scanner.error.code_unrecognized');
            return;
        }

        let targetRow = null;
        if (parsed.type === 'ean') {
            targetRow = rowIndex.ean.get(parsed.key) || rowIndex.ean.get(normalizeDigits(parsed.raw));
        } else if (parsed.type === 'sku') {
            targetRow = rowIndex.sku.get(parsed.key);
        }

        if (!targetRow) {
            updateScanFeedback({
                code: formatScanCode(parsed.raw),
                message: '⚠ Не в поставке',
                tone: 'warning'
            });
            playScanError('scanner.error.item_not_found');
            return;
        }

        ensureStartedTouched('scan');

        const input = targetRow.querySelector('[data-field="good_qty"]');
        if (!input) {
            updateScanFeedback({
                code: formatScanCode(parsed.raw),
                message: '❌ Ошибка обновления',
                tone: 'error'
            });
            if (typeof FFUISound !== 'undefined') FFUISound.play('scanner.scan_error');
            return;
        }
        const current = Number(input.value) || 0;
        const planQty = Number(targetRow.dataset.planQty) || 0;

        input.value = current + 1;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        markDirty();
        flashRow(targetRow);
        const nextQty = current + 1;
        if (nextQty > planQty) {
            updateScanFeedback({
                code: formatScanCode(parsed.raw),
                message: `⚠ Выше плана (${nextQty}/${planQty})`,
                tone: 'warning',
                name: (targetRow.dataset.name || '').trim() || ''
            });
            playScanError('scanner.error.over_plan');
        } else {
            updateScanFeedback({
                code: formatScanCode(parsed.raw),
                message: '✅ +1',
                tone: 'success',
                name: (targetRow.dataset.name || '').trim() || ''
            });
            if (typeof FFUISound !== 'undefined') FFUISound.play('acceptance.item_ok');
        }
        focusScanner();
    }

    function parseScanValue(value) {
        const trimmed = (value || '').trim();
        if (!trimmed) {
            return null;
        }
        const digits = normalizeDigits(trimmed);
        if (digits.length >= 12 && digits.length <= 14) {
            return { type: 'ean', key: canonicalGtin(digits), raw: trimmed };
        }
        if (digits.length > 14) {
            const withoutAi = digits.replace(/^01/, '');
            if (withoutAi.length >= 12 && withoutAi.length <= 14) {
                return { type: 'ean', key: canonicalGtin(withoutAi), raw: trimmed };
            }
        }
        return { type: 'sku', key: trimmed.toLowerCase() };
    }

    function flashRow(row) {
        row.classList.remove('ff-acceptance-row--flash');
        // force reflow to restart animation
        // eslint-disable-next-line no-unused-expressions
        row.offsetHeight;
        row.classList.add('ff-acceptance-row--flash');
        row.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }

    function formatScanCode(raw) {
        const digits = normalizeDigits(raw || '');
        return digits || (raw || '').trim();
    }

    function updateScanFeedback(payload) {
        if (!scanFeedback) {
            return;
        }
        const { code, message, tone, name } = payload || {};
        scanFeedback.classList.remove('is-success', 'is-error', 'is-warning');
        if (tone === 'success') scanFeedback.classList.add('is-success');
        if (tone === 'error') scanFeedback.classList.add('is-error');
        if (tone === 'warning') scanFeedback.classList.add('is-warning');

        while (scanFeedback.firstChild) {
            scanFeedback.removeChild(scanFeedback.firstChild);
        }

        const codeSpan = document.createElement('span');
        codeSpan.className = 'ff-acceptance-scan-code';
        codeSpan.textContent = code || '—';
        scanFeedback.appendChild(codeSpan);

        const msgSpan = document.createElement('span');
        msgSpan.className = 'ff-acceptance-scan-status';
        msgSpan.textContent = message || '';
        scanFeedback.appendChild(msgSpan);

        if (name) {
            const nameSpan = document.createElement('span');
            nameSpan.className = 'ff-acceptance-scan-name';
            nameSpan.textContent = name;
            scanFeedback.appendChild(nameSpan);
        }
    }

    function handleTotalsChange() {
        recomputeTotals();
    }

    function recomputeTotals() {
        const totals = {
            good: 0,
            repairable: 0,
            nonrepairable: 0,
            anonymous: 0,
        };
        document.querySelectorAll('[data-acceptance-row]').forEach((row) => {
            totals.good += readNumericValue(row, 'good_qty');
            totals.repairable += readNumericValue(row, 'repairable_defect_qty');
            totals.nonrepairable += readNumericValue(row, 'nonrepairable_defect_qty');
            totals.anonymous += readNumericValue(row, 'anonymous_qty');
        });
        updateTotal('good', totals.good);
        updateTotal('repairable', totals.repairable);
        updateTotal('nonrepairable', totals.nonrepairable);
        updateTotal('anonymous', totals.anonymous);
        let savedTotal = 0;
        savedGoodByItemId.forEach((value) => { savedTotal += Number(value) || 0; });
        updateTotal('saved', savedTotal);
        updateTotal('pending', Math.abs(totals.good - savedTotal));
    }

    function readNumericValue(row, field) {
        const input = row.querySelector(`[data-field="${field}"]`);
        if (!input) {
            return 0;
        }
        const value = Number(input.value);
        if (!Number.isFinite(value)) {
            return 0;
        }
        return value > 0 ? value : 0;
    }

    function updateTotal(key, value) {
        const target = totalTargets[key];
        if (!target) {
            return;
        }
        target.textContent = formatNumber(value);
    }

    function formatNumber(value) {
        if (typeof value !== 'number') {
            return '0';
        }
        try {
            return value.toLocaleString('ru-RU');
        } catch (err) {
            return String(value);
        }
    }

    function handlePhotoClick(event) {
        const photoTarget = event.target.closest('[data-photo-url]');
        if (!photoTarget) {
            return;
        }
        const url = photoTarget.getAttribute('data-photo-url') || '';
        if (!url) {
            return;
        }
        window.open(url, '_blank', 'noopener');
    }

    // ========================================================================
    // Phase B: presence layer (early warning that this supply is open elsewhere)
    // ========================================================================
    (function initPresence() {
        if (!config.presenceTouchUrl || !config.presenceListUrl) {
            return; // backend not wired in this build
        }
        const banner = document.querySelector('[data-presence-banner]');
        if (!banner) {
            return;
        }

        // Per-tab id: stable for the lifetime of this browser tab,
        // distinct from any other tab/window/device using the same account.
        const TAB_KEY = 'ff_presence_tab_id_v1';
        function getTabId() {
            try {
                let v = sessionStorage.getItem(TAB_KEY);
                if (!v) {
                    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
                        v = window.crypto.randomUUID().replace(/-/g, '');
                    } else {
                        v = 'tab-' + Math.random().toString(36).slice(2) + Date.now().toString(36);
                    }
                    sessionStorage.setItem(TAB_KEY, v);
                }
                return v;
            } catch (_) {
                return 'tab-' + Math.random().toString(36).slice(2) + Date.now().toString(36);
            }
        }
        const tabId = getTabId();

        async function presenceTouch() {
            try {
                await fetch(config.presenceTouchUrl, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'X-CSRF-Token': config.csrfToken || '',
                    },
                    body: JSON.stringify({ tab_id: tabId }),
                    credentials: 'same-origin',
                    cache: 'no-store',
                });
                if (window.FFNetChip) window.FFNetChip.heartbeat();
            } catch (_) { /* network blip — ok, фон не портит цвет */ }
        }

        async function presenceList() {
            try {
                const resp = await fetch(config.presenceListUrl, {
                    method: 'GET',
                    credentials: 'same-origin',
                    cache: 'no-store',
                });
                if (!resp.ok) return;
                if (window.FFNetChip) window.FFNetChip.heartbeat();
                const data = await resp.json().catch(() => null);
                if (!data) return;
                renderBanner(data);
            } catch (_) { /* network blip — ok, фон не портит цвет */ }
        }

        // Russian, no jargon. Texts are intentionally short and directive.
        function pluralDevices(n) {
            const m10 = n % 10, m100 = n % 100;
            if (m10 === 1 && m100 !== 11) return 'устройстве';
            if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return 'устройствах';
            return 'устройствах';
        }
        function pluralPeople(n) {
            const m10 = n % 10, m100 = n % 100;
            if (m10 === 1 && m100 !== 11) return 'сотрудник';
            if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return 'сотрудника';
            return 'сотрудников';
        }
        function pluralYet(n) {
            const m10 = n % 10, m100 = n % 100;
            if (m10 === 1 && m100 !== 11) return 'ещё';
            return 'ещё';
        }

        function setBannerStyle(level) {
            // level: 'warn' (yellow) | 'danger' (red)
            if (level === 'danger') {
                banner.style.background = '#fde8e8';
                banner.style.color = '#7f1d1d';
                banner.style.borderColor = '#dc2626';
            } else {
                banner.style.background = '#fef3c7';
                banner.style.color = '#78350f';
                banner.style.borderColor = '#d97706';
            }
            banner.style.display = '';
        }

        function clearBanner() {
            banner.style.display = 'none';
            banner.textContent = '';
        }

        // Grace-period для "self-duplicate": после close→reopen старый tab_id
        // остаётся в presence-таблице до TTL 60с, а новый tab_id уже активен.
        // В этом окне presence/list возвращает devices_count=2 для своей учётки —
        // это НЕ реальная опасность, а TTL-хвост. Не показываем баннер сразу:
        // ждём, пока это же условие продержится 2 цикла poll подряд (~40 сек),
        // и только тогда покажем мягкий (не красный) баннер.
        let selfDupFirstSeenAt = 0;
        const SELF_DUP_GRACE_MS = 40 * 1000;

        function renderBanner(data) {
            const all = Array.isArray(data && data.participants) ? data.participants : [];
            const others = all.filter(p => !p.is_self);
            const self = all.find(p => p.is_self) || null;
            const selfDevices = self ? Number(self.devices_count || 0) : 0;

            // Если кроме меня никого нет и я сижу с одного устройства — баннер скрыт.
            if (others.length === 0 && selfDevices <= 1) {
                selfDupFirstSeenAt = 0;
                clearBanner();
                return;
            }

            // Считаем, "сколько ещё устройств"
            const otherDevicesCount = others.reduce((s, p) => s + Number(p.devices_count || 0), 0);
            const myExtraDevices = Math.max(0, selfDevices - 1);
            const totalExtraDevices = otherDevicesCount + myExtraDevices;

            // Phase B: если это self-duplicate без чужих участников — выдерживаем grace.
            // Сбрасываем таймер как только условие пропадает.
            const isSelfDupOnly = (myExtraDevices >= 1 && others.length === 0);
            if (!isSelfDupOnly) {
                selfDupFirstSeenAt = 0;
            } else {
                if (!selfDupFirstSeenAt) {
                    selfDupFirstSeenAt = Date.now();
                }
                if ((Date.now() - selfDupFirstSeenAt) < SELF_DUP_GRACE_MS) {
                    // Молчим: очень вероятно, это TTL-хвост от только что закрытой вкладки.
                    clearBanner();
                    return;
                }
            }

            // Уровень: красный если чужих участников ≥1 (реальный конфликт двух людей)
            // или если лишних устройств всего ≥2. Случай «та же учётка на 2 устройствах
            // без чужих» — это warn (Phase C): это почти всегда либо TTL-хвост, либо
            // забытая вторая вкладка, но не коллизия двух операторов.
            let level = 'warn';
            if (others.length >= 1 || totalExtraDevices >= 2) {
                level = 'danger';
            }

            // Текст: компонуем из 3 кусков: заголовок, список, что делать.
            const lines = [];

            // 1) Главная строка
            if (myExtraDevices >= 1 && others.length === 0) {
                // Та же учётка на 2+ устройствах — мягкий текст (Phase C).
                const name = (self && self.staff_display_name) ? self.staff_display_name : 'Ваша учётка';
                lines.push('Учётка «' + name + '» сейчас открыта в ' + selfDevices + ' ' + pluralDevices(selfDevices) + '.');
                lines.push('Если вы только что переоткрывали эту страницу — предупреждение погаснет само в течение минуты.');
                lines.push('Если нет — закройте лишнюю вкладку, чтобы не перезаписывать самого себя.');
            } else if (myExtraDevices >= 1 && others.length >= 1) {
                lines.push('⚠ Эту поставку сейчас держат открытой несколько человек, а ваша учётка открыта на ' + selfDevices + ' ' + pluralDevices(selfDevices) + '.');
            } else if (others.length === 1) {
                const o = others[0];
                const name = o.staff_display_name || 'другой сотрудник';
                if (Number(o.devices_count || 0) >= 2) {
                    lines.push('⚠ Эту поставку также открыл сотрудник «' + name + '» — сразу на ' + o.devices_count + ' ' + pluralDevices(o.devices_count) + '.');
                } else {
                    lines.push('⚠ Эту поставку сейчас открыл ещё один сотрудник: «' + name + '».');
                }
            } else if (others.length >= 2) {
                lines.push('⚠ Эту поставку сейчас открыли ещё ' + others.length + ' ' + pluralPeople(others.length) + ':');
            }

            // 2) Список — только если несколько других людей
            if (others.length >= 2) {
                others.slice(0, 4).forEach(p => {
                    const name = p.staff_display_name || 'без имени';
                    const dc = Number(p.devices_count || 0);
                    const tail = dc >= 2 ? ' — на ' + dc + ' ' + pluralDevices(dc) : '';
                    lines.push('• ' + name + tail);
                });
                if (others.length > 4) {
                    lines.push('• … и ещё ' + (others.length - 4));
                }
            }

            // 3) Что делать
            if (level === 'danger') {
                lines.push('');
                lines.push('Если все будут сохранять одновременно — цифры точно разъедутся, и работа потеряется.');
                lines.push('Закройте лишние вкладки. Эту приёмку должен вести ровно один человек с одного экрана.');
            } else {
                lines.push('');
                lines.push('Работать одновременно небезопасно: цифры могут разъехаться при сохранении.');
                lines.push('Договоритесь, кто сейчас ведёт приёмку, и продолжайте только с одного экрана.');
            }

            // Рендер: используем innerText, чтобы не словить XSS
            banner.innerText = lines.join('\n');
            banner.style.whiteSpace = 'pre-line';
            setBannerStyle(level);
        }

        async function pingCycle() {
            await presenceTouch();
            await presenceList();
        }

        // Стартуем сразу.
        pingCycle();

        // Таймер пинга.
        const pollMs = Math.max(5000, Number(config.presencePollMs || 20000));
        let timerId = window.setInterval(pingCycle, pollMs);

        // При уходе во вкладку фон — таймер сам тикает реже, но не выключаем.
        // При возврате — сразу освежаем.
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') {
                pingCycle();
            }
        });

        // Phase A: на pagehide шлём release через sendBeacon, чтобы запись в
        // presence-таблице ушла сразу, а не висела до истечения TTL-60с и не
        // пугала следующий reopen ложным баннером «одна учётка на 2 устройствах».
        // sendBeacon не поддерживает custom headers — кладём CSRF в FormData.
        let releaseSent = false;
        function sendRelease() {
            if (releaseSent) return;
            if (!config.presenceReleaseUrl) return;
            try {
                const fd = new FormData();
                fd.append('tab_id', tabId);
                fd.append('csrf_token', config.csrfToken || '');
                const ok = (typeof navigator !== 'undefined' &&
                            typeof navigator.sendBeacon === 'function')
                    ? navigator.sendBeacon(config.presenceReleaseUrl, fd)
                    : false;
                if (ok) {
                    releaseSent = true;
                }
            } catch (_) { /* best-effort */ }
        }
        window.addEventListener('pagehide', sendRelease);
        // На iOS Safari 'pagehide' надёжнее, но добавим и beforeunload для десктопа.
        window.addEventListener('beforeunload', sendRelease);
    })();
})();
