/*
 * Quelora — quelora-comments-widget
 * Copyright (C) 2026 Germán Zelaya — https://quelora.org
 * SPDX-License-Identifier: MIT
 *
 * This file is part of Quelora. See the LICENSE file for terms.
 */

/* filepath: js/modules/features/audio.js */
/**
 * @module Modules/Features/Audio
 * @description Core Audio Recorder & UI Effects.
 * V3.3.0: Refactored to use Web Audio API synthesis, unified CONFIG, and standardized logs.
 * @version 3.3.0
 */
import handleLog from '../../core/logs.js'; 
import ConfModule from '../../core/conf.js';
import UiModule from '../../ui/ui.js';
import I18n from '../../core/i18n.js';
import UtilsModule from '../../core/utils.js';
import { AUDIO_MIME_TYPE, recordingMode, resolveAudioSettings, sealInput, sealText } from './audioSettings.js';

const CONFIG = {
    LOG_ICON: '🎤',
    FULL_DASH_ARRAY: 283,
    TIMEOUT_MS: 30000,
    AUDIO: {
        MIME_TYPE: AUDIO_MIME_TYPE,
        DEFAULT_BITRATE: 16000,
        DEFAULT_MAX_SECONDS: 10,
        BEEP_FREQUENCY: 440,
        BEEP_DURATION: 0.2,
        BEEP_INTERVAL: 500
    },
    SELECTORS: {
        THREAD: '.ql-thread',
        INTERACTION_ITEM: '.ql-interaction__item',
        VOICE_BUTTON: '.ql-voice-button',
        CHAT_MESSAGES: '.ql-chat-view__messages', 
        CHAT_HEADER: '.ql-chat-view__header-custom' 
    }
};

let recognizer;
let isRecording = false;
let mediaRecorder;
let audioChunks = [];
let stopTimeout;
let isManualStop = false;
const callbackMap = new Map();
let maxRecordingSeconds = ConfModule.get('audio.max_recording_seconds', CONFIG.AUDIO.DEFAULT_MAX_SECONDS);
let timerInterval = null;
let timerElement = null;
/** The language note shown with the timer, and the strip holding both in a composer of the page's box. */
let languageInfoElement = null;
let inlineStripElement = null;
let audioCtx = null;
/** How the current recording ends: `transcribe` (speech recognition) or `record` (W32: the member writes the text). */
let currentMode = null;
/** The comment box the current recording belongs to. */
let currentReference = null;

/** Whether the browser has the Web Speech API. */
const hasSpeechRecognition = () => typeof window !== 'undefined'
    && ('SpeechRecognition' in window || 'webkitSpeechRecognition' in window);

/** Whether the browser records WebM/Opus, the only format a host stores. */
const canRecordWebm = () => typeof window !== 'undefined'
    && typeof window.MediaRecorder === 'function'
    && (typeof window.MediaRecorder.isTypeSupported !== 'function' || window.MediaRecorder.isTypeSupported(CONFIG.AUDIO.MIME_TYPE));

/**
 * The audio settings for the post a comment box writes to (W32): the post's stats `config.audio` over `/config`.
 * @param {HTMLElement|null} referenceElement
 */
const settingsFor = (referenceElement) => {
    const entityId = referenceElement?.closest?.('[data-threads-entity]')?.getAttribute('data-threads-entity')
        || document.querySelector('#ql-comments [data-threads-entity]')?.getAttribute('data-threads-entity')
        || document.querySelector('[data-threads-entity]')?.getAttribute('data-threads-entity');
    const postAudio = entityId ? UtilsModule.getConfig(entityId)?.audio : undefined;
    return resolveAudioSettings((key, fallback) => ConfModule.get(key, fallback), postAudio);
};

/** The recording mode the settings and the browser allow for a comment box, or null for none. */
const modeFor = (settings) => recordingMode({
    transcription: settings.transcription,
    hasSpeech: hasSpeechRecognition(),
    canRecord: canRecordWebm(),
    saveAudio: settings.saveAudio
});

const calculateSHA1 = async (text) => {
    const data = new TextEncoder().encode(text);
    const hashBuffer = await crypto.subtle.digest('SHA-1', data);
    return Array.from(new Uint8Array(hashBuffer)).map(b => b.toString(16).padStart(2, '0')).join('');
};

const cleanupUI = () => {
    // Clean Community Thread Blur
    document.querySelectorAll(CONFIG.SELECTORS.THREAD).forEach(el => {
        el.style.pointerEvents = '';
        el.style.filter = '';
        el.style.transition = '';
        el.classList.remove('blurred-thread');
    });

    // Clean Chat UI Blur
    const chatMessages = document.querySelectorAll(CONFIG.SELECTORS.CHAT_MESSAGES);
    const chatHeaders = document.querySelectorAll(CONFIG.SELECTORS.CHAT_HEADER);
    
    [...chatMessages, ...chatHeaders].forEach(el => {
        el.style.pointerEvents = '';
        el.style.filter = '';
        el.style.transition = '';
    });

    // Clean Interaction Items
    document.querySelectorAll(CONFIG.SELECTORS.INTERACTION_ITEM).forEach(el => {
        el.style.pointerEvents = '';
        el.style.opacity = '';
    });

    document.querySelectorAll(CONFIG.SELECTORS.VOICE_BUTTON).forEach(button => button.classList.remove('recording'));
    removeTimer();
};

const removeTimer = () => {
    if (timerElement) {
        timerElement.remove();
        timerElement = null;
    }
    if (languageInfoElement) {
        languageInfoElement.remove();
        languageInfoElement = null;
    }
    if (inlineStripElement) {
        inlineStripElement.remove();
        inlineStripElement = null;
    }
    if (timerInterval) {
        clearInterval(timerInterval);
        timerInterval = null;
    }
};

/**
 * Shows the countdown and the dictation language while recording. In the drawer they float over the blurred thread;
 * in a composer of the comments box shown in the page (`thread.inlineDesktop`) there is no drawer to float over, so
 * they go in a strip inside that composer, under its buttons.
 *
 * @param {HTMLElement|null} referenceElement The recording composer's mic slot.
 */
const createTimer = (referenceElement = null) => {
    removeTimer();
    const boxComposer = referenceElement?.closest?.('#ql-inline-root .ql-box__composer-body') || null;
    const langCode = I18n.getSpeechVariant().substring(0, 2);
    const langNameKey = I18n.getLanguageNames()[langCode]?.replace(/{{|}}/g, '') || 'english';
    const langName = I18n.getTranslation(langNameKey);
    
    timerElement = UiModule.createElementUI({
        tag: 'div',
        classes: 'quelora_base-timer',
        innerHTML: `
            <svg class="quelora_base-timer__svg" viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg">
                <g class="quelora_base-timer__circle">
                    <circle class="quelora_base-timer__path-elapsed" cx="50" cy="50" r="45"></circle>
                    <path class="quelora_base-timer__path-remaining green"
                        d="M 50, 50 m -45, 0 a 45,45 0 1,0 90,0 a 45,45 0 1,0 -90,0">
                    </path>
                </g>
            </svg>
            <span class="quelora_base-timer__label">${formatTime(maxRecordingSeconds)}</span>
        `
    });

    languageInfoElement = UiModule.createElementUI({
        tag: 'div',
        attributes: { id: 'ql-timer-language-info' },
        classes: 'ql-timer-language-info',
        innerHTML: `
            <div class="t">{{speakingLanguage}}: ${langName}</div>
            <div class="t">{{changeLanguageWarning}}</div>
        `
    });

    if (boxComposer) {
        inlineStripElement = UiModule.createElementUI({ tag: 'div', classes: 'ql-box__recording' });
        inlineStripElement.append(timerElement, languageInfoElement);
        // Under the bar, so the held microphone does not move from under the pointer (its mouseleave stops it).
        const bar = boxComposer.querySelector(':scope > .ql-box__composer-bar');
        if (bar) bar.after(inlineStripElement);
        else boxComposer.appendChild(inlineStripElement);
    } else {
        const root = document.getElementById('ql-root');
        root.appendChild(timerElement);
        root.appendChild(languageInfoElement);
    }

    let timeLeft = maxRecordingSeconds;
    const warningThreshold = maxRecordingSeconds * 0.3;
    const alertThreshold = maxRecordingSeconds * 0.1;

    timerInterval = setInterval(() => {
        timeLeft -= 1;
        timerElement.querySelector('.quelora_base-timer__label').textContent = formatTime(timeLeft);

        const pathRemaining = timerElement.querySelector('.quelora_base-timer__path-remaining');
        if (timeLeft <= alertThreshold) {
            pathRemaining.classList.remove('green', 'orange');
            pathRemaining.classList.add('red');
        } else if (timeLeft <= warningThreshold) {
            pathRemaining.classList.remove('green');
            pathRemaining.classList.add('orange');
        }

        const rawTimeFraction = timeLeft / maxRecordingSeconds;
        const adjustedFraction = 1 - (rawTimeFraction - (1 / maxRecordingSeconds) * (1 - rawTimeFraction));
        const circleDasharray = `${(adjustedFraction * CONFIG.FULL_DASH_ARRAY).toFixed(0)} ${CONFIG.FULL_DASH_ARRAY}`;
        pathRemaining.setAttribute('stroke-dasharray', circleDasharray);

        if (timeLeft <= 0) clearInterval(timerInterval);
    }, 1000);
};

const formatTime = (time) => {
    const minutes = Math.floor(time / 60);
    const seconds = time % 60;
    return `${minutes}:${seconds < 10 ? '0' : ''}${seconds}`;
};

const requestMicrophonePermission = async () => {
    try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        return stream;
    } catch (error) {
        handleLog(error.message || error, 'AudioRecorderModule', 'error', CONFIG.LOG_ICON);
        if (error.name === 'NotAllowedError' || error.name === 'PermissionDeniedError') {
            UiModule.renderErrorMessageUI(I18n.getTranslation('microphonePermissionDenied'));
        } else {
            UiModule.renderErrorMessageUI(I18n.getTranslation('microphoneUnavailable'));
        }
        return null;
    }
};

const playAudioSignal = async (times = 1) => {
    try {
        times = Math.max(1, Math.min(4, times));
        
        if (!audioCtx) {
            const AudioContext = window.AudioContext || window.webkitAudioContext;
            audioCtx = new AudioContext();
        }
        
        if (audioCtx.state === 'suspended') {
            audioCtx.resume().catch(() => {});
        }

        let count = 0;
        const playOnce = () => {
            try {
                const oscillator = audioCtx.createOscillator();
                const gainNode = audioCtx.createGain();

                oscillator.type = 'sine';
                oscillator.frequency.setValueAtTime(CONFIG.AUDIO.BEEP_FREQUENCY, audioCtx.currentTime); 

                gainNode.gain.setValueAtTime(1, audioCtx.currentTime);
                gainNode.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + CONFIG.AUDIO.BEEP_DURATION);

                oscillator.connect(gainNode);
                gainNode.connect(audioCtx.destination);

                oscillator.start();
                oscillator.stop(audioCtx.currentTime + CONFIG.AUDIO.BEEP_DURATION);
                
                count++;
                if (count < times) UtilsModule.startTimeout(playOnce, CONFIG.AUDIO.BEEP_INTERVAL);
            } catch (e) {
                handleLog(e.message || e, 'AudioRecorderModule.playAudioSignal', 'warn', CONFIG.LOG_ICON);
            }
        };
        
        playOnce();
    } catch (e) {
        handleLog(e.message || e, 'AudioRecorderModule.playAudioSignal', 'error', CONFIG.LOG_ICON);
    }
};

const audioSignaling = async (referenceElement) => {
    if (isRecording) return;
    try {
        // W32: the post's settings decide whether, how long and how the microphone records.
        const settings = settingsFor(referenceElement);
        const mode = settings.micShown ? modeFor(settings) : null;
        if (!mode) return;
        maxRecordingSeconds = settings.maxSeconds;

        const stream = await requestMicrophonePermission();
        if (!stream) return;
        currentMode = mode;
        currentReference = referenceElement;

        // Apply Blur to Community Thread
        document.querySelectorAll(CONFIG.SELECTORS.THREAD).forEach(el => {
            el.style.pointerEvents = 'none';
            el.style.filter = 'blur(4px)';
            el.style.transition = 'filter 0.3s ease';
            el.classList.add('blurred-thread');
        });

        // Apply Blur to Chat UI 
        const chatMessages = document.querySelectorAll(CONFIG.SELECTORS.CHAT_MESSAGES);
        const chatHeaders = document.querySelectorAll(CONFIG.SELECTORS.CHAT_HEADER);
        
        [...chatMessages, ...chatHeaders].forEach(el => {
            el.style.pointerEvents = 'none';
            el.style.filter = 'blur(4px)';
            el.style.transition = 'filter 0.3s ease';
        });
        
        // Dim Interaction Items
        document.querySelectorAll(CONFIG.SELECTORS.INTERACTION_ITEM).forEach(el => {
             el.style.pointerEvents = 'none';
             el.style.opacity = '0.5';
        });

        if (mode === 'transcribe') {
            recognizer = new (window.SpeechRecognition || window.webkitSpeechRecognition)();
            recognizer.continuous = true;
            recognizer.interimResults = true;
            recognizer.lang = I18n.getSpeechVariant();
            recognizer.maxAlternatives = 1;

            let partialTranscript = '';

            recognizer.onresult = async (event) => {
                partialTranscript = Array.from(event.results).map(r => r[0].transcript).join('');
                if (event.results[0].isFinal) {
                    const audioBase64 = await finalizeAudio();
                    // W32: the comment box trims what it sends, so the transcript is trimmed before it is sealed.
                    const transcript = sealText(partialTranscript);
                    if (!transcript) {
                        cleanupUI();
                        await stopRecording();
                        return;
                    }
                    const callback = callbackMap.get(referenceElement);
                    if (typeof callback === 'function') {
                        const hash = await calculateSHA1(sealInput(audioBase64, transcript));
                        callback(transcript, audioBase64, hash);
                    }
                    audioChunks = [];
                    await stopRecording();
                }
            };

            recognizer.onerror = async (event) => {
                await handleErrorStop('', referenceElement);
            };

            recognizer.onend = async () => {
                await handleErrorStop('', referenceElement);
            };

            recognizer.start();
        } else {
            recognizer = null;
        }

        audioChunks = [];
        mediaRecorder = new MediaRecorder(stream, {
            mimeType: CONFIG.AUDIO.MIME_TYPE,
            audioBitsPerSecond: settings.bitrate
        });
        mediaRecorder.ondataavailable = e => e.data.size > 0 && audioChunks.push(e.data);
        mediaRecorder.start(100);

        createTimer(referenceElement);
        // W32: the recording ends at the configured length (it ended at a fixed 30 s whatever the timer showed).
        stopTimeout = UtilsModule.startTimeout(async () => {
            await handleErrorStop('', referenceElement);
            await stopRecording();
        }, maxRecordingSeconds * 1000);

        isRecording = true;
        await playAudioSignal();
        document.querySelectorAll(CONFIG.SELECTORS.VOICE_BUTTON).forEach(b => b.classList.add('recording'));

    } catch (error) {
        handleLog(error.message || error, 'audioSignaling', 'error', CONFIG.LOG_ICON);
        await handleErrorStop('', referenceElement);
        stopRecording();
    }
};

const handleErrorStop = async (partialTranscript, referenceElement) => {
    await stopRecording();
    const transcript = sealText(partialTranscript);
    if (!transcript) {
        cleanupUI();
        return;
    }
    const audioBase64 = await finalizeAudio();
    const callback = callbackMap.get(referenceElement);
    if (typeof callback === 'function') {
        const hash = await calculateSHA1(sealInput(audioBase64, transcript));
        callback(transcript, audioBase64, hash);
    }
};

/**
 * Hands a recording made without transcription to the comment box (W32): no transcript and no seal yet; the member
 * writes the text, which is sealed when it is sent.
 */
const deliverRecording = async (referenceElement) => {
    const audioBase64 = await finalizeAudio();
    audioChunks = [];
    if (!audioBase64) return;
    const callback = callbackMap.get(referenceElement);
    if (typeof callback === 'function') callback('', audioBase64, null);
};

const stopRecording = async () => {
    if (!isRecording) return;
    isRecording = false;
    try {
        recognizer?.stop();
    } catch (e) {
        handleLog(e.message || e, 'AudioRecorderModule', 'warn', CONFIG.LOG_ICON);
    }
    try {
        if (mediaRecorder?.state !== "inactive") {
            await new Promise(resolve => {
                mediaRecorder.onstop = resolve;
                mediaRecorder.stop();
            });
            mediaRecorder.stream.getTracks().forEach(t => t.stop());
        }
    } catch (e) {
        handleLog(e.message || e, 'AudioRecorderModule', 'warn', CONFIG.LOG_ICON);
    }
    if (stopTimeout) {
        clearTimeout(stopTimeout);
        stopTimeout = null;
    }
    cleanupUI();
    const mode = currentMode;
    const reference = currentReference;
    currentMode = null;
    currentReference = null;
    if (mode === 'record') await deliverRecording(reference);
};

const finalizeAudio = async () => {
    if (!audioChunks.length) return null;
    const blob = new Blob(audioChunks, { type: CONFIG.AUDIO.MIME_TYPE });
    return new Promise(resolve => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(reader.result?.split(',')[1] || null);
        reader.readAsDataURL(blob);
    });
};

const addVoiceButton = ({ iconReferenceElement, onResult }) => {
    try {
        if (!iconReferenceElement || typeof onResult !== 'function') throw new Error("iconReferenceElement and onResult callback are required.");
        if (iconReferenceElement.parentElement.querySelector(CONFIG.SELECTORS.VOICE_BUTTON)) return;

        callbackMap.set(iconReferenceElement, onResult);

        // Dictation needs the Web Speech API; without it (Firefox, Safari without it) the button records only when
        // the recording is sent with the comment (W32), and is not drawn when it could do nothing.
        if (!UtilsModule.isMobile && modeFor(settingsFor(iconReferenceElement)) !== null) {
            const voiceButton = UiModule.createElementUI({
                tag: 'div',
                classes: ['ql-icons-outlined', 'ql-voice-button'],
                content: 'mic'
            });

            const start = e => {
                e.preventDefault();
                audioSignaling(iconReferenceElement);
            };
            const stop = e => {
                e.preventDefault();
                isManualStop = true;
                stopRecording();
            };

            voiceButton.addEventListener('mousedown', start);
            voiceButton.addEventListener('mouseup', stop);
            voiceButton.addEventListener('mouseleave', e => isRecording && stopRecording());
            voiceButton.addEventListener('touchstart', start, { passive: false });
            voiceButton.addEventListener('touchend', stop);

            iconReferenceElement.insertAdjacentElement('afterend', voiceButton);
            syncVoiceButton(iconReferenceElement);
        }
    } catch (error) {
        handleLog(error.message || error, 'addVoiceButton', 'error', CONFIG.LOG_ICON);
    }
};

/**
 * Shows or hides the microphone of a comment box for the post it now writes to (W32: a post may turn audio off).
 * @param {HTMLElement|null} iconReferenceElement The comment box.
 */
const syncVoiceButton = (iconReferenceElement) => {
    const button = iconReferenceElement?.parentElement?.querySelector(CONFIG.SELECTORS.VOICE_BUTTON);
    if (!button) return;
    const settings = settingsFor(iconReferenceElement);
    button.style.display = settings.micShown && modeFor(settings) !== null ? '' : 'none';
};

const AudioRecorderModule = {
    addVoiceButton,
    syncVoiceButton,
    calculateSHA1,
    stopRecording,
    playAudioSignal,
    isRecording: () => isRecording,
    setMaxRecordingSeconds: seconds => {
        if (typeof seconds === 'number' && seconds > 0) maxRecordingSeconds = seconds;
    }
};

export default AudioRecorderModule;