/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

/* filepath: js/ui/modal.js */
/**
 * @module UI/Modal
 * @description Singleton modal controller for the Quelora widget.
 * Encapsulates DOM nodes and exposes strict UI mutation boundaries to prevent
 * unauthorized structural interference by consuming modules.
 * The modal is a dialog (`role="dialog"`, `aria-modal`, labelled by its title): it traps Tab while open and
 * gives focus back to the element that opened it when it closes.
 * @version 3.1.0
 */
import handleLog from '../core/logs.js';
import UtilsModule from '../core/utils.js';
import I18n from '../core/i18n.js';
import { applyDialogAria, createBackdropDismiss, createDialogFocus } from './dialog.helpers.js';
import { escapeHtml } from '../core/textPreview.js';

// =============================================================================
// ENCAPSULATED STATE
// =============================================================================

/**
 * Internal references to the modal's structural DOM nodes.
 * @private
 * @typedef  {Object}           ModalState
 * @property {Element|null}     modal          - Root modal element (`.ql-modal`, the overlay).
 * @property {Element|null}     dialog         - The dialog itself (`.ql-container`).
 * @property {Element|null}     title          - Title slot (`.ql-modal-title`).
 * @property {Element|null}     closeButton    - Header close button (`.ql-modal-close`).
 * @property {Element|null}     modalBody      - Content container (`.ql-body`).
 * @property {Element|null}     footer         - Footer container (`.ql-modal-footer`).
 * @property {Function|null}    escapeHandler  - Currently active `keydown` listener reference.
 */
const _internalState = {
    modal:         null,
    dialog:        null,
    title:         null,
    closeButton:   null,
    modalBody:     null,
    footer:        null,
    escapeHandler: null
};

/** Focus trap and focus return for the dialog. */
const _focus = createDialogFocus({
    getDialog: () => _internalState.dialog,
    doc: typeof document !== 'undefined' ? document : null
});

// =============================================================================
// PRIVATE HELPERS
// =============================================================================

/**
 * Applies or removes a CSS `filter: blur(5px)` on all elements matching
 * `blurSelector` by querying the live DOM at call time.
 * @private
 * @param {string}  blurSelector - CSS selector for elements to blur.
 * @param {boolean} active       - `true` to apply blur, `false` to remove it.
 */
const _setBlur = (blurSelector, active) => {
    if (!blurSelector) return;
    document.querySelectorAll(blurSelector).forEach(el => {
        if (active) {
            el.style.filter = 'blur(5px)';
        } else {
            el.style.removeProperty('filter');
        }
    });
};

/**
 * Lazily resolves and caches references to the modal's structural nodes.
 * @private
 * @returns {boolean} `true` when all references are available.
 */
const _resolveModalNodes = () => {
    if (_internalState.modal) return true;

    const modal = document.querySelector('.ql-modal');
    if (!modal) return false;

    _internalState.modal       = modal;
    _internalState.dialog      = modal.querySelector('.ql-container') || modal;
    _internalState.title       = modal.querySelector('.ql-modal-title');
    _internalState.closeButton = modal.querySelector('.ql-modal-close');
    _internalState.modalBody   = modal.querySelector('.ql-body');
    _internalState.footer      = modal.querySelector('.ql-modal-footer');

    // The header close button does what the footer's own close / cancel button does (some call sites clean
    // up on close), and simply closes the modal when there is none.
    _internalState.closeButton?.addEventListener('click', () => {
        const footerClose = _internalState.footer?.querySelector('.close-button');
        if (footerClose && !footerClose.disabled) footerClose.click();
        else closeModalUI();
    });
    return true;
};

/**
 * Writes the dialog title and keeps the dialog's accessible name in step with it.
 * @private
 * @param {string} text - Already translated title; empty hides the title.
 */
const _setTitle = (text) => {
    const { dialog, title, closeButton } = _internalState;
    if (title) {
        title.textContent = text || '';
        title.hidden = !text;
    }
    if (closeButton) closeButton.setAttribute('aria-label', I18n?.getTranslation?.('close')?.replace(/{{|}}/g, '') || 'Close');
    if (dialog && dialog !== _internalState.modal) {
        applyDialogAria(dialog, { titleId: title?.id || '', hasTitle: !!text });
    }
};

/**
 * Resolves the title option of {@link setupModalUI}: a literal `title`, or a translation key `titleKey`.
 * @private
 * @param {Object} options
 * @returns {string}
 */
const _resolveTitle = ({ title, titleKey } = {}) => {
    if (typeof title === 'string' && title) return title;
    if (!titleKey) return '';
    const text = I18n?.getTranslation?.(titleKey) || '';
    return /^{{.*}}$/.test(text) ? '' : text;
};

// =============================================================================
// PUBLIC API
// =============================================================================

/**
 * Safely updates the modal body content, clearing previous content.
 * @param {string|Node} content - HTML string, DocumentFragment, or DOM node to inject.
 */
export const updateModalBodyUI = (content) => {
    if (!_resolveModalNodes() || !_internalState.modalBody) return;
    _internalState.modalBody.innerHTML = '';
    if (typeof content === 'string') {
        _internalState.modalBody.innerHTML = content;
    } else if (content instanceof Node) {
        _internalState.modalBody.appendChild(content);
    }
};

/**
 * Safely updates the modal footer content, clearing previous content.
 * @param {string|Node} content - HTML string, DocumentFragment, or DOM node to inject.
 */
export const updateModalFooterUI = (content) => {
    if (!_resolveModalNodes() || !_internalState.footer) return;
    _internalState.footer.innerHTML = '';
    if (typeof content === 'string') {
        _internalState.footer.innerHTML = content;
    } else if (content instanceof Node) {
        _internalState.footer.appendChild(content);
    }
};

/**
 * Closes the modal and removes the blur effect from all previously targeted elements.
 */
export const closeModalUI = () => {
    const modal = _internalState.modal || document.querySelector('.ql-modal');
    if (!modal) return;

    const blurSelector = modal.dataset.blur;
    modal.style.display = 'none';
    modal.dataset.open = 'false';
    _setBlur(blurSelector, false);
    _focus.close();
};

/**
 * Opens the modal, injects `bodyContent` into the body slot, applies the
 * blur effect to all elements matching `blurSelector`, and wires up
 * backdrop-click and escape-key dismissal according to `modalOptions`.
 *
 * @param {string|Node|null} bodyContent                          - HTML string or DOM node to render inside the modal body.
 * @param {string}           blurSelector                         - CSS selector for elements to blur while the modal is open.
 * @param {Object}           [modalOptions={}]                    - Behavioural overrides.
 * @param {boolean}          [modalOptions.closeOnBackdropClick=true] - Whether clicking the backdrop dismisses the modal.
 * @param {boolean}          [modalOptions.closeOnEscape=true]    - Whether pressing Escape dismisses the modal.
 * @param {string}           [modalOptions.titleKey]              - Translation key of the dialog title (e.g. `editProfile`).
 * @param {string}           [modalOptions.title]                 - Already translated title; wins over `titleKey`.
 */
export const setupModalUI = (bodyContent, blurSelector, modalOptions = {}) => {
    const { closeOnBackdropClick = true, closeOnEscape = true } = modalOptions;

    try {
        if (!_resolveModalNodes()) return;

        const { modal } = _internalState;

        if (bodyContent) {
            updateModalBodyUI(bodyContent);
        } else {
            _internalState.modalBody.innerHTML = '';
        }
        
        _internalState.footer.innerHTML = '';
        _setTitle(_resolveTitle(modalOptions));

        _setBlur(blurSelector, true);
        modal.dataset.blur   = blurSelector || '';
        modal.style.display  = 'flex';
        modal.dataset.open   = 'true';
        _focus.open();

        if (closeOnBackdropClick) {
            // Only a press that started on the backdrop closes it: releasing the long press that opened the sheet
            // lands on the backdrop and must not close it again.
            const backdrop = createBackdropDismiss({ isBackdrop: (target) => target === modal, close: closeModalUI });
            modal.onpointerdown = backdrop.pointerDown;
            modal.onclick       = backdrop.click;
            modal.oncontextmenu = backdrop.contextMenu;
        } else {
            modal.onpointerdown = null;
            modal.onclick       = null;
            modal.oncontextmenu = null;
        }

        if (_internalState.escapeHandler) {
            document.removeEventListener('keydown', _internalState.escapeHandler);
        }

        _internalState.escapeHandler = (event) => {
            if (modal.style.display !== 'flex') return;
            if (event.key === 'Escape' && closeOnEscape) {
                closeModalUI();
                return;
            }
            _focus.handleKeydown(event);
        };

        document.addEventListener('keydown', _internalState.escapeHandler);

    } catch (error) {
        handleLog(error, 'ModalModule.setupModalUI');
    }
};

/**
 * Closes the modal and clears all body, footer, and event handler state.
 */
export function resetModalUI() {
    try {
        const modal = _internalState.modal || document.querySelector('.ql-modal');
        if (!modal) return;

        const blurSelector = modal.dataset.blur;
        modal.style.display = 'none';
        modal.dataset.open = 'false';

        _setBlur(blurSelector, false);

        if (_internalState.modalBody) _internalState.modalBody.innerHTML = '';
        if (_internalState.footer)    _internalState.footer.innerHTML    = '';

        modal.onpointerdown = null;
        modal.onclick       = null;
        modal.oncontextmenu = null;
        modal.removeAttribute('data-blur');

        if (_internalState.escapeHandler) {
            document.removeEventListener('keydown', _internalState.escapeHandler);
            _internalState.escapeHandler = null;
        }
        _focus.close();
    } catch (error) {
        handleLog(error, 'ModalModule.resetModalUI');
    }
}

/**
 * Replaces the modal body with a success confirmation screen and schedules
 * automatic dismissal after 3 seconds.
 *
 * @param {Object}      [payload]         - Optional server response payload.
 * @param {string}      [payload.message] - Localised confirmation message from the server.
 */
export function renderReportedUI(payload) {
    try {
        const serverMsg = payload?.message
            ? `<p class="report-success-msg">${escapeHtml(payload.message)}</p>`
            : '';

        const content = `
            <div class="report-success-content">
                <span class="ql-icons-outlined report-success-icon">check_circle</span>
                <p class="t report-success-title">{{thankYouMessage}}</p>
                ${serverMsg}
            </div>`;

        const wrapper = document.createElement('div');
        wrapper.innerHTML = content;
        
        if (I18n?.translateElement) {
            I18n.translateElement(wrapper);
        }

        updateModalBodyUI(wrapper);
        updateModalFooterUI('');

        UtilsModule.startTimeout(() => closeModalUI(), 3000);

    } catch (error) {
        handleLog(error, 'ModalModule.renderReportedUI');
    }
}