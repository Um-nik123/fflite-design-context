(function () {
    'use strict';

    // API для активации панели после AJAX-создания черновика (v2 SPA flow).
    // На странице гарантированно одна [data-kiz-manager] (brief_form_v2.html:1412).
    window.ff2ActivateKizPanel = function(briefId) {
        if (!briefId) return;
        var panel = document.querySelector('[data-kiz-manager]');
        if (!panel) return;
        // Обновляем только поля, которые initKizPanel реально читает (строки 13-17)
        panel.dataset.briefId = String(briefId);
        panel.dataset.uploadUrl = '/ff/briefs/' + briefId + '/kiz/upload';
        panel.dataset.deleteUrl = '/ff/briefs/' + briefId + '/kiz/delete';
        panel.dataset.downloadTemplate = '/ff/briefs/' + briefId + '/kiz/__FILENAME__';
        // cloneNode(true) копирует DOM и атрибуты, но НЕ event listeners (DOM spec).
        // Это сбрасывает setupPendingState() обработчики без ручного removeEventListener.
        // Безопасно: pending-панель не содержит user data (files=[], input disabled).
        var clone = panel.cloneNode(true);
        panel.replaceWith(clone);
        // setupPendingState() ставил input.disabled=true — cloneNode копирует атрибут.
        // initKizPanel не снимает disabled (в нормальном flow input приходит enabled из HTML).
        var clonedInput = clone.querySelector('[data-kiz-input]');
        if (clonedInput) clonedInput.disabled = false;
        initKizPanel(clone);
        // Скрываем Jinja-hint "Сохраните черновик..." (brief_form_v2.html:1414)
        var hint = document.querySelector('[data-kiz-draft-hint]');
        if (hint) hint.hidden = true;
    };

    const panels = document.querySelectorAll('[data-kiz-manager]');
    if (!panels.length) {
        return;
    }

    panels.forEach(initKizPanel);

    function initKizPanel(root) {
        let files = safeParse(root.dataset.initial);
        const uploadUrl = root.dataset.uploadUrl;
        const deleteUrl = root.dataset.deleteUrl;
        const downloadTemplate = root.dataset.downloadTemplate || '';
        const csrfToken = root.dataset.csrf || '';
        const briefId = root.dataset.briefId || '';
        const missingBriefMessage = root.dataset.missingBriefMessage || 'Сначала сохраните черновик заявки';
        const legacyBlock = root.querySelector('[data-kiz-legacy]');
        const emptyState = root.querySelector('[data-kiz-empty]');
        const countNode = root.querySelector('[data-kiz-count]');
        const listNode = root.querySelector('[data-kiz-list]');
        const input = root.querySelector('[data-kiz-input]');
        const uploadBtn = root.querySelector('[data-kiz-upload]');
        const uploadDefaultLabel = uploadBtn ? uploadBtn.textContent : '';
        const feedback = root.querySelector('[data-kiz-feedback]');
        const maxSize = Number(root.dataset.maxSize || 0);
        const errorMessages = {
            not_pdf: 'Файл не похож на PDF. Попробуйте снова.',
            too_large: maxSize
                ? `Файл превышает лимит ${maxSize} МБ. Попробуйте снова.`
                : 'Файл слишком большой. Попробуйте снова.',
            empty: 'Файл не выбран. Попробуйте снова.',
            empty_name: 'Некорректное имя файла. Попробуйте снова.',
            unknown: 'Не удалось загрузить файл. Попробуйте снова.',
            internal: 'Сервис временно недоступен. Попробуйте снова.',
        };

        if (!listNode || !input || !uploadBtn) {
            return;
        }

        render();

        if (!uploadUrl || !deleteUrl) {
            setupPendingState();
            return;
        }

        uploadBtn.addEventListener('click', () => {
            if (!input.files || !input.files.length) {
                setFeedback('Выберите один или несколько PDF-файлов', true);
                return;
            }
            handleUpload(Array.from(input.files));
            input.value = '';
        });

        root.addEventListener('click', (event) => {
            const actionBtn = event.target.closest('[data-kiz-action]');
            if (!actionBtn) {
                return;
            }
            const li = actionBtn.closest('[data-kiz-file]');
            if (!li) {
                return;
            }
            const filename = li.dataset.filename;
            if (!filename) {
                return;
            }
            const action = actionBtn.dataset.kizAction;
            if (action === 'download') {
                downloadFile(filename);
            } else if (action === 'delete') {
                deleteFile(filename);
            }
        });

        ['dragenter', 'dragover'].forEach((eventName) => {
            root.addEventListener(eventName, (event) => {
                event.preventDefault();
                root.classList.add('is-dragover');
            });
        });

        ['dragleave', 'dragend', 'drop'].forEach((eventName) => {
            root.addEventListener(eventName, (event) => {
                if (event.type === 'drop') {
                    event.preventDefault();
                    const dropped = Array.from(event.dataTransfer?.files || []);
                    if (dropped.length) {
                        handleUpload(dropped);
                    }
                }
                if (!root.contains(event.relatedTarget)) {
                    root.classList.remove('is-dragover');
                }
            });
        });

        function safeParse(raw) {
            try {
                const parsed = JSON.parse(raw || '[]');
                return Array.isArray(parsed) ? parsed : [];
            } catch (err) {
                return [];
            }
        }

        function setupPendingState() {
            const prevent = (event) => {
                event.preventDefault();
                event.stopPropagation();
            };
            uploadBtn.addEventListener('click', (event) => {
                prevent(event);
                notifyMissingBrief();
            });
            ['dragenter', 'dragover', 'drop'].forEach((eventName) => {
                root.addEventListener(eventName, (event) => {
                    prevent(event);
                    root.classList.remove('is-dragover');
                    if (eventName === 'drop') {
                        notifyMissingBrief();
                    }
                });
            });
            if (input) {
                input.disabled = true;
            }
            setFeedback('');
        }

        function notifyMissingBrief() {
            if (typeof window !== 'undefined' && typeof window.ff2ShowToast === 'function') {
                window.ff2ShowToast('info', missingBriefMessage);
                return;
            }
            setFeedback(missingBriefMessage, false);
        }

        function setFeedback(message, isError) {
            if (!feedback) {
                return;
            }
            if (!message) {
                feedback.textContent = '';
                feedback.classList.remove('is-error');
                feedback.hidden = true;
                return;
            }
            feedback.hidden = false;
            feedback.textContent = message;
            feedback.classList.toggle('is-error', Boolean(isError));
        }

        function render() {
            listNode.innerHTML = '';
            if (!files.length) {
                if (emptyState) {
                    emptyState.hidden = false;
                }
                if (countNode) {
                    countNode.hidden = true;
                    countNode.textContent = '';
                }
            } else {
                if (emptyState) {
                    emptyState.hidden = true;
                }
                if (countNode) {
                    countNode.hidden = false;
                    countNode.textContent = `Файлов загружено: ${files.length}`;
                }
            }

            files.forEach((file) => {
                const li = document.createElement('li');
                li.className = 'ff-kiz-item';
                li.dataset.kizFile = '1';
                li.dataset.filename = file.filename;

                const info = document.createElement('div');
                info.className = 'ff-kiz-item-info';
                const title = document.createElement('strong');
                title.textContent = file.original_name || file.filename;
                info.appendChild(title);

                const meta = document.createElement('div');
                meta.className = 'ff-kiz-meta';
                const uploader = file.uploaded_by_label || '—';
                meta.textContent = `${formatBytes(file.size)} · ${formatDate(file.uploaded_at)} · ${uploader}`;
                info.appendChild(meta);

                const actions = document.createElement('div');
                actions.className = 'ff-kiz-actions';
                const downloadBtn = document.createElement('button');
                downloadBtn.type = 'button';
                downloadBtn.className = 'btn btn-secondary btn-small';
                downloadBtn.textContent = 'Скачать';
                downloadBtn.dataset.kizAction = 'download';

                const deleteBtn = document.createElement('button');
                deleteBtn.type = 'button';
                deleteBtn.className = 'btn btn-danger btn-small';
                deleteBtn.textContent = 'Удалить';
                deleteBtn.dataset.kizAction = 'delete';

                actions.appendChild(downloadBtn);
                actions.appendChild(deleteBtn);

                li.appendChild(info);
                li.appendChild(actions);
                listNode.appendChild(li);
            });

            if (legacyBlock && files.length) {
                legacyBlock.hidden = true;
                root.dataset.legacyPath = '';
            } else if (legacyBlock && root.dataset.legacyPath) {
                legacyBlock.hidden = false;
            }
        }

        function handleUpload(selectedFiles) {
            if (!selectedFiles.length) {
                return;
            }
            if (!uploadUrl) {
                setFeedback('Загрузка недоступна', true);
                return;
            }
            setFeedback('');
            uploadBtn.disabled = true;
            uploadBtn.textContent = 'Загрузка...';
            const prevCount = files.length;
            const formData = new FormData();
            selectedFiles.forEach((file) => formData.append('pdf', file));
            fetch(uploadUrl, {
                method: 'POST',
                body: formData,
                headers: {
                    'X-CSRF-Token': csrfToken,
                },
                credentials: 'same-origin',
            })
                .then((response) => response.json().then((payload) => ({ status: response.status, payload })))
                .then(({ status, payload }) => {
                    if (!payload || typeof payload.ok === 'undefined') {
                        throw new Error('Некорректный ответ сервера');
                    }
                    if (!payload.ok) {
                        const message = buildErrorMessage(payload, status);
                        setFeedback(message, true);
                        return;
                    }
                    const nextFiles = Array.isArray(payload.files) ? payload.files : [];
                    files = nextFiles;
                    render();
                    const added = Math.max(nextFiles.length - prevCount, 0);
                    const successMsg = added
                        ? `Загружено файлов: ${added}`
                        : `Загружено файлов: ${nextFiles.length}`;
                    setFeedback(successMsg, false);
                })
                .catch((error) => {
                    setFeedback((error && error.message ? error.message : 'Не удалось загрузить файлы') + '. Попробуйте снова.', true);
                })
                .finally(() => {
                    uploadBtn.disabled = false;
                    uploadBtn.textContent = uploadDefaultLabel || 'Загрузить КИЗ (PDF)';
                });
        }

        function deleteFile(filename) {
            if (!deleteUrl) {
                setFeedback('Удаление недоступно', true);
                return;
            }
            if (!window.confirm('Удалить выбранный файл КИЗ?')) {
                return;
            }
            setFeedback('');
            fetch(deleteUrl, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'X-CSRF-Token': csrfToken,
                },
                body: JSON.stringify({ filename }),
                credentials: 'same-origin',
            })
                .then((response) => response.json().then((payload) => ({ ok: response.ok, payload })))
                .then(({ ok, payload }) => {
                    if (!ok || !payload?.ok) {
                        throw new Error(payload?.message || 'Не удалось удалить файл');
                    }
                    files = Array.isArray(payload.files) ? payload.files : [];
                    render();
                    setFeedback('Файл удалён', false);
                })
                .catch((error) => {
                    setFeedback(error.message || 'Не удалось удалить файл', true);
                });
        }

        function downloadFile(filename) {
            if (!downloadTemplate) {
                setFeedback('Скачивание недоступно', true);
                return;
            }
            const encoded = encodeURIComponent(filename);
            const url = downloadTemplate.replace('__FILENAME__', encoded);
            window.open(url, '_blank');
        }

        function buildErrorMessage(payload, status) {
            const code = payload?.error || 'unknown';
            if (code in errorMessages) {
                return errorMessages[code];
            }
            if (status === 413) {
                return errorMessages.too_large;
            }
            if (status >= 500) {
                return errorMessages.internal;
            }
            const base = payload?.message || errorMessages.unknown;
            return base.includes('Попробуйте снова') ? base : `${base}. Попробуйте снова.`;
        }

        function formatBytes(bytes) {
            const size = Number(bytes) || 0;
            if (size >= 1048576) {
                return `${(size / 1048576).toFixed(1)} МБ`;
            }
            if (size >= 1024) {
                return `${(size / 1024).toFixed(1)} КБ`;
            }
            return `${size} Б`;
        }

        function formatDate(value) {
            if (!value) {
                return 'дата неизвестна';
            }
            const date = new Date(value);
            if (Number.isNaN(date.getTime())) {
                return value;
            }
            return date.toLocaleString('ru-RU', {
                day: '2-digit',
                month: '2-digit',
                year: 'numeric',
                hour: '2-digit',
                minute: '2-digit',
            });
        }
    }
})();
