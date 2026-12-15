/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

/* filepath: js/modules/features/audioSettings.js */
/**
 * @module Modules/Features/AudioSettings
 * @description The rules of voice comments, without the DOM or the recorder, so they can be tested (W32).
 *
 * - Settings: `/config` `audio` gives the site's values; a post's stats `config.audio` (sent by hosts that set audio
 *   per post) replaces them for that post. Without the post's block the site's values apply, so a backend that does
 *   not send it (the cloud) keeps today's behaviour.
 * - Mode: `transcribe` uses the browser's speech recognition (the original flow); `record` records only and the
 *   member writes the text. Transcription is on unless `enable_mic_transcription` is exactly `false`.
 * - The seal is `SHA-1(audio + text)`: the text is trimmed first, as the comment box trims what it sends.
 * - A held answer (`pending: true`, or a new comment that is not visible) is not rendered as published.
 *
 * @version 1.0.0
 */

/** @typedef {(keyPath: string, defaultValue?: unknown) => unknown} ConfigReader */

/**
 * @typedef {Object} AudioSettings
 * @property {boolean} micShown      The comment box shows the microphone for this post.
 * @property {boolean} saveAudio     The recording is sent with the comment (`save_comment_audio`).
 * @property {boolean} transcription The browser's speech recognition fills the text.
 * @property {number}  maxSeconds    Longest recording, seconds.
 * @property {number}  bitrate       Recording bitrate, bits per second.
 */

/** Values used when neither the post nor `/config` gives one. */
export const AUDIO_DEFAULTS = Object.freeze({ maxSeconds: 30, bitrate: 16000 });

/** The recorder's container format. */
export const AUDIO_MIME_TYPE = 'audio/webm;codecs=opus';

/**
 * A positive number, or the fallback.
 *
 * @param {unknown} value
 * @param {number}  fallback
 * @returns {number}
 */
const positive = (value, fallback) => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback);

/**
 * The settings for the post the comment box writes to.
 *
 * @param {ConfigReader} read      Reads `/config` (ConfModule.get).
 * @param {unknown}      postAudio The post's stats `config.audio`, when the host sends it.
 * @returns {AudioSettings}
 */
export function resolveAudioSettings(read, postAudio) {
    const site = {
        micShown: read('audio.show_mic_button', true) !== false,
        saveAudio: read('audio.save_comment_audio', false) === true,
        transcription: read('audio.enable_mic_transcription', true) !== false,
        maxSeconds: positive(read('audio.max_recording_seconds', AUDIO_DEFAULTS.maxSeconds), AUDIO_DEFAULTS.maxSeconds),
        bitrate: positive(read('audio.bitrate', AUDIO_DEFAULTS.bitrate), AUDIO_DEFAULTS.bitrate),
    };
    if (!postAudio || typeof postAudio !== 'object') return site;

    // The post can only narrow what the site offers.
    const offered = postAudio.save_comment_audio !== false;
    return {
        micShown: site.micShown && offered,
        saveAudio: site.saveAudio && offered,
        transcription: site.transcription && postAudio.enable_mic_transcription !== false,
        maxSeconds: positive(postAudio.max_recording_seconds, site.maxSeconds),
        bitrate: positive(postAudio.bitrate, site.bitrate),
    };
}

/**
 * How the microphone records: with the browser's speech recognition, recording only, or not at all.
 *
 * @param {Object}  options
 * @param {boolean} options.transcription  The settings ask for transcription.
 * @param {boolean} options.hasSpeech      The browser has the Web Speech API.
 * @param {boolean} options.canRecord      The browser records WebM/Opus.
 * @param {boolean} options.saveAudio      The recording is sent with the comment.
 * @returns {'transcribe'|'record'|null}
 */
export function recordingMode({ transcription, hasSpeech, canRecord, saveAudio }) {
    if (transcription && hasSpeech) return 'transcribe';
    // Recording without a transcript only makes sense when the recording itself is sent.
    if (saveAudio && canRecord) return 'record';
    return null;
}

/**
 * The text a recording is sealed with and sent as.
 *
 * @param {unknown} text
 * @returns {string}
 */
export const sealText = (text) => (typeof text === 'string' ? text.trim() : '');

/**
 * The string the seal hashes: the recording's base64 followed by the text.
 *
 * @param {string|null|undefined} audioBase64
 * @param {unknown}               text
 * @returns {string}
 */
export const sealInput = (audioBase64, text) => `${audioBase64 || ''}${sealText(text)}`;

/**
 * Whether a create or reply answer says the comment waits for a moderator instead of being published.
 *
 * @param {Object} [payload] The answer, with `isEdit` added by the worker.
 * @returns {boolean}
 */
export function isHeldAnswer(payload) {
    if (!payload || payload.isEdit) return false;
    return payload.pending === true || payload.comment?.visible === false;
}

export default { resolveAudioSettings, recordingMode, sealText, sealInput, isHeldAnswer, AUDIO_DEFAULTS, AUDIO_MIME_TYPE };
