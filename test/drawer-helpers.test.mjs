/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

// A drawer's afterRender hook runs after the script that builds the drawer: the module-level drawers are built inside
// an import cycle, where a hook run from the constructor read an import before its initialisation.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scheduleAfterRender } from '../js/ui/drawer.helpers.js';

test('the hook runs after the current script, with the drawer as this', async () => {
    const drawer = { id: 'ql-comments' };
    const calls = [];
    let later;
    const done = scheduleAfterRender(function () {
        calls.push([this, later]);
    }, drawer);
    // A binding of the same script, initialised after the drawer is built (as an import of a later module).
    later = 'initialised';

    assert.deepEqual(calls, []);
    await done;
    assert.deepEqual(calls, [[drawer, 'initialised']]);
});

test('a hook that throws is reported', async () => {
    const reported = [];
    await scheduleAfterRender(() => {
        throw new Error('sync');
    }, {}, (error) => reported.push(error.message));

    assert.deepEqual(reported, ['sync']);
});

test('an async hook that rejects is reported, not left unhandled', async () => {
    const reported = [];
    await scheduleAfterRender(async () => {
        throw new ReferenceError("Cannot access 'UtilsModule' before initialization");
    }, {}, (error) => reported.push(error.name));

    assert.deepEqual(reported, ['ReferenceError']);
});
