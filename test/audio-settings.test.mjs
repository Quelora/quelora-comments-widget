/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

// Voice comments (W32): the post's settings over /config, the recording mode, the seal's text and held answers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
    AUDIO_DEFAULTS,
    isHeldAnswer,
    recordingMode,
    resolveAudioSettings,
    sealInput,
    sealText,
} from '../js/modules/features/audioSettings.js';

/** A ConfModule.get-like reader over a plain object. */
const reader = (config) => (keyPath, defaultValue) => {
    let value = config;
    for (const key of keyPath.split('.')) {
        if (value === null || typeof value !== 'object' || !(key in value)) return defaultValue;
        value = value[key];
    }
    return value === undefined ? defaultValue : value;
};

const SITE_ON = {
    audio: {
        show_mic_button: true,
        save_comment_audio: true,
        enable_mic_transcription: true,
        max_recording_seconds: 60,
        bitrate: 24000,
    },
};

test('without keys the widget keeps its behaviour: microphone and transcription on, nothing saved', () => {
    assert.deepEqual(resolveAudioSettings(reader({}), undefined), {
        micShown: true,
        saveAudio: false,
        transcription: true,
        maxSeconds: AUDIO_DEFAULTS.maxSeconds,
        bitrate: AUDIO_DEFAULTS.bitrate,
    });
});

test('the site values apply when the post sends no audio block', () => {
    assert.deepEqual(resolveAudioSettings(reader(SITE_ON), undefined), {
        micShown: true,
        saveAudio: true,
        transcription: true,
        maxSeconds: 60,
        bitrate: 24000,
    });
});

test('a site with audio off draws no microphone, whatever the post says', () => {
    const off = { audio: { show_mic_button: false, save_comment_audio: false, enable_mic_transcription: false } };
    const settings = resolveAudioSettings(reader(off), { save_comment_audio: true, enable_mic_transcription: true });
    assert.equal(settings.micShown, false);
    assert.equal(settings.saveAudio, false);
    assert.equal(settings.transcription, false);
});

test('a post narrows the site: audio off, transcription off, its own length and bitrate', () => {
    const post = { save_comment_audio: false, enable_mic_transcription: false, max_recording_seconds: 20, bitrate: 16000 };
    assert.deepEqual(resolveAudioSettings(reader(SITE_ON), post), {
        micShown: false,
        saveAudio: false,
        transcription: false,
        maxSeconds: 20,
        bitrate: 16000,
    });
});

test('invalid numbers fall back to the site values', () => {
    const settings = resolveAudioSettings(reader(SITE_ON), { max_recording_seconds: 0, bitrate: 'x' });
    assert.equal(settings.maxSeconds, 60);
    assert.equal(settings.bitrate, 24000);
});

test('recording mode: transcription needs the Web Speech API, recording only needs a saved recording', () => {
    assert.equal(recordingMode({ transcription: true, hasSpeech: true, canRecord: true, saveAudio: true }), 'transcribe');
    assert.equal(recordingMode({ transcription: true, hasSpeech: true, canRecord: false, saveAudio: false }), 'transcribe');
    assert.equal(recordingMode({ transcription: false, hasSpeech: true, canRecord: true, saveAudio: true }), 'record');
    assert.equal(recordingMode({ transcription: true, hasSpeech: false, canRecord: true, saveAudio: true }), 'record');
    assert.equal(recordingMode({ transcription: false, hasSpeech: true, canRecord: true, saveAudio: false }), null);
    assert.equal(recordingMode({ transcription: true, hasSpeech: false, canRecord: false, saveAudio: true }), null);
});

test('the seal covers the trimmed text the comment box sends', () => {
    assert.equal(sealText('  hello world \n'), 'hello world');
    assert.equal(sealText(null), '');
    assert.equal(sealInput('QUJD', ' hi '), 'QUJDhi');
    assert.equal(sealInput(null, 'hi'), 'hi');
    // The server recomputes sha1(audio . text) over what it received.
    const hash = createHash('sha1').update(sealInput('QUJD', ' hi ')).digest('hex');
    assert.equal(hash, createHash('sha1').update('QUJD' + 'hi').digest('hex'));
});

test('a held answer is recognised; a published one and an edit are not', () => {
    assert.equal(isHeldAnswer({ pending: true, comment: { visible: false } }), true);
    assert.equal(isHeldAnswer({ comment: { visible: false } }), true);
    assert.equal(isHeldAnswer({ comment: { visible: true } }), false);
    assert.equal(isHeldAnswer({ isEdit: true, comment: { visible: false } }), false);
    assert.equal(isHeldAnswer(undefined), false);
});
