/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

/**
 * The widget's own service worker registration.
 *
 * `navigator.serviceWorker.getRegistration(url)` answers the registration that controls `url`: the one with the
 * longest scope that contains it. When the site already has a service worker at a wider scope (a push or PWA plugin
 * registered at `/`, for example), that is the site's worker, not ours. Subscribing it to the widget's push key would
 * break the other service's subscription or hand our notifications to a worker that does not show them. So a found
 * registration is used only when its scope is exactly the widget's; otherwise the widget registers its own worker at
 * its own (narrower) scope, which leaves the other worker untouched.
 */

/**
 * Whether a registration is the widget's: its scope is exactly the widget's scope.
 *
 * @param {{ scope?: string }|null|undefined} registration
 * @param {string} scope The widget's scope, absolute or relative to `base`.
 * @param {string} base The page address, to resolve a relative scope.
 * @returns {boolean}
 */
export const isOwnRegistration = (registration, scope, base) => {
    if (!registration || typeof registration.scope !== 'string') return false;
    try {
        return new URL(registration.scope, base).href === new URL(scope, base).href;
    } catch {
        return false;
    }
};

/**
 * The widget's registration: the existing one at exactly its scope, or a new one at that scope.
 *
 * @param {ServiceWorkerContainer} container `navigator.serviceWorker`.
 * @param {string} scriptPath The worker's script address.
 * @param {string} scope The widget's scope.
 * @param {string} base The page address.
 * @returns {Promise<ServiceWorkerRegistration>}
 */
export const ownRegistration = async (container, scriptPath, scope, base) => {
    const found = await container.getRegistration(scope);
    if (isOwnRegistration(found, scope, base)) return found;
    return container.register(scriptPath, { scope });
};

export default { isOwnRegistration, ownRegistration };
