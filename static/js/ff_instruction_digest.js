(function () {
    'use strict';

    function initInstructionDigest(root) {
        const modal = root.querySelector('[data-instructions-modal]');
        if (!modal) {
            return;
        }
        const openButtons = Array.from(root.querySelectorAll('[data-action="instructions-open"]'));
        const closeButtons = Array.from(modal.querySelectorAll('[data-action="instructions-close"]'));
        const detail = modal.querySelector('[data-instructions-detail]');
        const rows = Array.from(modal.querySelectorAll('[data-instruction-row]'));

        function setDetailText(row) {
            if (!detail || !row) {
                return;
            }
            const fullNode = row.querySelector('[data-instruction-full]');
            const text = fullNode ? fullNode.textContent.trim() : '';
            detail.textContent = text;
        }

        function setActiveRow(targetRow) {
            if (!targetRow) {
                return;
            }
            rows.forEach((row) => {
                row.classList.toggle('is-active', row === targetRow);
            });
            setDetailText(targetRow);
        }

        function openModal(groupId) {
            modal.hidden = false;
            document.body.classList.add('ff-instructions-modal-open');
            let target = rows[0] || null;
            if (groupId) {
                const match = rows.find((row) => row.dataset.groupId === groupId);
                if (match) {
                    target = match;
                }
            }
            if (target) {
                setActiveRow(target);
            }
        }

        function closeModal() {
            modal.hidden = true;
            document.body.classList.remove('ff-instructions-modal-open');
        }

        openButtons.forEach((btn) => {
            btn.addEventListener('click', () => {
                const groupId = btn.dataset.groupId || '';
                openModal(groupId);
            });
        });

        rows.forEach((row) => {
            row.addEventListener('click', () => {
                setActiveRow(row);
            });
        });

        closeButtons.forEach((btn) => btn.addEventListener('click', closeModal));

        modal.addEventListener('click', (event) => {
            if (event.target === modal) {
                closeModal();
            }
        });

        document.addEventListener('keydown', (event) => {
            if (event.key === 'Escape' && !modal.hidden) {
                closeModal();
            }
        });
    }

    document.addEventListener('DOMContentLoaded', () => {
        document.querySelectorAll('[data-instructions]').forEach(initInstructionDigest);
    });
})();
