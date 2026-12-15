/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

/* filepath: quelora/js/core/scaffold.js */
import handleLog from './logs.js';

const CONSTANTS = {
    IDS: {
        THEME_ROOT: 'ql-theme-root',
        ROOT: 'ql-root',
        PICKER_CONTAINER: 'ql-picker-container',
        MODAL: 'ql-modal',
        MODAL_TITLE: 'ql-modal-title'
    },
    CLASSES: {
        MODAL: 'ql-modal',
        CONTAINER: 'ql-container',
        BODY: 'ql-body',
        MODAL_CONTENT: 'ql-modal-content',
        HEADER: 'ql-modal-header',
        TITLE: 'ql-modal-title',
        CLOSE: 'ql-modal-close',
        FOOTER: 'ql-modal-footer'
    }
};

const STATE = {
    isInitialized: false,
    rootElement: null,
    themeRootElement: null
};

const DomBuilder = {
    createModalStructure: () => {
        const modal = document.createElement('div');
        modal.id = CONSTANTS.IDS.MODAL;
        modal.className = CONSTANTS.CLASSES.MODAL;

        // The container is the dialog (sheet on mobile, centered dialog on desktop); modal.js keeps its ARIA
        // attributes in step with the title.
        const container = document.createElement('div');
        container.className = CONSTANTS.CLASSES.CONTAINER;
        container.setAttribute('role', 'dialog');
        container.setAttribute('aria-modal', 'true');
        container.setAttribute('aria-labelledby', CONSTANTS.IDS.MODAL_TITLE);
        container.setAttribute('tabindex', '-1');

        const header = document.createElement('div');
        header.className = CONSTANTS.CLASSES.HEADER;

        const title = document.createElement('h2');
        title.className = CONSTANTS.CLASSES.TITLE;
        title.id = CONSTANTS.IDS.MODAL_TITLE;

        const close = document.createElement('button');
        close.type = 'button';
        close.className = CONSTANTS.CLASSES.CLOSE;
        close.setAttribute('aria-label', 'Close');
        close.innerHTML = '<svg aria-hidden="true" focusable="false" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"></path></svg>';

        header.append(title, close);

        const body = document.createElement('div');
        body.classList.add(CONSTANTS.CLASSES.BODY, CONSTANTS.CLASSES.MODAL_CONTENT);

        const footer = document.createElement('div');
        footer.className = CONSTANTS.CLASSES.FOOTER;

        container.append(header, body, footer);
        modal.appendChild(container);

        return modal;
    },

    createScaffold: () => {
        const themeRoot = document.createElement('div');
        themeRoot.id = CONSTANTS.IDS.THEME_ROOT;

        const root = document.createElement('div');
        root.id = CONSTANTS.IDS.ROOT;

        const pickerContainer = document.createElement('div');
        pickerContainer.id = CONSTANTS.IDS.PICKER_CONTAINER;

        const modalStructure = DomBuilder.createModalStructure();

        root.append(pickerContainer, modalStructure);
        themeRoot.appendChild(root);

        return { themeRoot, root };
    }
};

const ScaffoldModule = {
    init: () => {
        const existingThemeRoot = document.getElementById(CONSTANTS.IDS.THEME_ROOT);
        if (existingThemeRoot) {
            STATE.themeRootElement = existingThemeRoot;
            STATE.rootElement = document.getElementById(CONSTANTS.IDS.ROOT);
            STATE.isInitialized = true;
            return STATE.rootElement;
        }

        if (STATE.isInitialized && STATE.rootElement) {
            return STATE.rootElement;
        }

        try {
            const { themeRoot, root } = DomBuilder.createScaffold();
            document.body.appendChild(themeRoot);

            STATE.themeRootElement = themeRoot;
            STATE.rootElement = root;
            STATE.isInitialized = true;

            handleLog('DOM Scaffold injected successfully.', 'Scaffold', 'log', '🏠');

            return root;
        } catch (error) {
            handleLog(`Fatal Error: Could not append Quelora scaffold to document. ${error.message}`, 'Scaffold', 'error', '🏠');
            return null;
        }
    }
};

const rootElement = ScaffoldModule.init();

export const themeRootElement = STATE.themeRootElement;
export default rootElement;
