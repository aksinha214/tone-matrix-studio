
/* ============================================================
   TONE MATRIX STUDIO
   Audio Engine
   Version: 1.0

   Responsibilities:
   - Web Audio initialization
   - Oscillator generation
   - Waveform selection
   - Frequency and amplitude control
   - Keyboard note playback
   - Sequencer note playback
   - Collision sound generation
   - Master volume and mute

   AudioContext is created or resumed only after user interaction.
   ============================================================ */

(() => {
    "use strict";

    const SUPPORTED_WAVEFORMS = [
        "sine",
        "square",
        "triangle",
        "sawtooth"
    ];

    const LIMITS = {
        MIN_FREQUENCY: 20,
        MAX_FREQUENCY: 20000,
        MAX_AMPLITUDE: 1,
        MAX_MASTER_VOLUME: 1,
        DEFAULT_MASTER_VOLUME: 0.6
    };

    class ToneMatrixAudioEngine {

        constructor() {
            this.context = null;
            this.masterGain = null;

            this.masterVolume =
                LIMITS.DEFAULT_MASTER_VOLUME;

            this.muted = false;

            this.activeNotes = new Map();

            this.waveformVoice = null;

            this.noteCounter = 0;
        }


        /* ----------------------------------------------------
           INITIALIZATION
           ---------------------------------------------------- */

        async ensureReady() {

            if (!this.context) {

                const AudioContextClass =
                    window.AudioContext ||
                    window.webkitAudioContext;

                if (!AudioContextClass) {
                    throw new Error(
                        "Web Audio API is not supported by this browser."
                    );
                }

                this.context = new AudioContextClass({
                    latencyHint: "interactive"
                });

                this.masterGain =
                    this.context.createGain();

                this.masterGain.gain.value =
                    this.muted ? 0 : this.masterVolume;

                this.masterGain.connect(
                    this.context.destination
                );
            }

            if (this.context.state === "suspended") {
                await this.context.resume();
            }

            return this.context;
        }


        /* ----------------------------------------------------
           INPUT VALIDATION
           ---------------------------------------------------- */

        clamp(value, minimum, maximum) {

            const number = Number(value);

            if (!Number.isFinite(number)) {
                return minimum;
            }

            return Math.min(
                maximum,
                Math.max(minimum, number)
            );
        }


        normalizeWaveform(waveform) {

            return SUPPORTED_WAVEFORMS.includes(waveform)
                ? waveform
                : "sine";
        }


        normalizeFrequency(frequency) {

            return this.clamp(
                frequency,
                LIMITS.MIN_FREQUENCY,
                LIMITS.MAX_FREQUENCY
            );
        }


        normalizeAmplitude(amplitude) {

            return this.clamp(
                amplitude,
                0,
                LIMITS.MAX_AMPLITUDE
            );
        }


        /* ----------------------------------------------------
           MASTER VOLUME
           ---------------------------------------------------- */

        setMasterVolume(percent) {

            this.masterVolume =
                this.clamp(percent, 0, 100) / 100;

            this.updateMasterGain();

            return this.masterVolume;
        }


        updateMasterGain() {

            if (!this.context || !this.masterGain) {
                return;
            }

            const target = this.muted
                ? 0
                : this.masterVolume;

            const parameter = this.masterGain.gain;
            const now = this.context.currentTime;

            parameter.cancelScheduledValues(now);

            parameter.setTargetAtTime(
                target,
                now,
                0.015
            );
        }


        setMuted(isMuted) {

            this.muted = Boolean(isMuted);

            this.updateMasterGain();

            return this.muted;
        }


        toggleMute() {

            return this.setMuted(!this.muted);
        }


        getMasterVolume() {

            return this.masterVolume * 100;
        }


        isMuted() {

            return this.muted;
        }


        /* ----------------------------------------------------
           START A SUSTAINED NOTE

           Used by the virtual keyboard.

           noteId must be unique for each pressed key.
           ---------------------------------------------------- */

        async startNote(
            noteId,
            frequency,
            options = {}
        ) {

            if (noteId === undefined || noteId === null) {
                throw new Error("A note ID is required.");
            }

            await this.ensureReady();

            const id = String(noteId);

            // Prevent duplicate oscillators for the same key.
            this.stopNote(id, 0.015);

            const waveform = this.normalizeWaveform(
                options.waveform || "sine"
            );

            const pitch = this.normalizeFrequency(
                frequency
            );

            const amplitude = this.normalizeAmplitude(
                options.amplitude ?? 0.22
            );

            const oscillator =
                this.context.createOscillator();

            const noteGain =
                this.context.createGain();

            const now = this.context.currentTime;

            oscillator.type = waveform;
            oscillator.frequency.setValueAtTime(
                pitch,
                now
            );

            noteGain.gain.setValueAtTime(
                0,
                now
            );

            noteGain.gain.linearRampToValueAtTime(
                amplitude,
                now + 0.012
            );

            oscillator.connect(noteGain);

            noteGain.connect(this.masterGain);

            const note = {
                oscillator,
                gain: noteGain,
                frequency: pitch,
                waveform
            };

            this.activeNotes.set(id, note);

            oscillator.onended = () => {

                oscillator.disconnect();
                noteGain.disconnect();

                if (this.activeNotes.get(id) === note) {
                    this.activeNotes.delete(id);
                }
            };

            oscillator.start(now);

            return id;
        }


        /* ----------------------------------------------------
           RELEASE A SUSTAINED NOTE

           Used when a piano key is released.
           ---------------------------------------------------- */

        stopNote(noteId, releaseTime = 0.07) {

            const id = String(noteId);

            const note = this.activeNotes.get(id);

            if (!note || !this.context) {
                return false;
            }

            // Remove immediately so a repeated key press
            // cannot accidentally use the old voice.
            this.activeNotes.delete(id);

            const now = this.context.currentTime;

            const release = this.clamp(
                releaseTime,
                0.01,
                1
            );

            const gain = note.gain.gain;

            gain.cancelScheduledValues(now);

            gain.setTargetAtTime(
                0.0001,
                now,
                Math.max(0.008, release / 3)
            );

            try {
                note.oscillator.stop(
                    now + release + 0.03
                );
            } catch (error) {
                // The oscillator may already be stopping.
            }

            return true;
        }


        stopAllNotes(releaseTime = 0.06) {

            for (const id of [...this.activeNotes.keys()]) {
                this.stopNote(id, releaseTime);
            }
        }


        /* ----------------------------------------------------
           SHORT MUSICAL NOTE

           Used by the Tone Matrix sequencer.
           ---------------------------------------------------- */

        async playNote(
            frequency,
            options = {}
        ) {

            await this.ensureReady();

            const waveform = this.normalizeWaveform(
                options.waveform || "sine"
            );

            const pitch = this.normalizeFrequency(
                frequency
            );

            const amplitude = this.normalizeAmplitude(
                options.amplitude ?? 0.22
            );

            const duration = this.clamp(
                options.duration ?? 0.18,
                0.025,
                5
            );

            const attack = this.clamp(
                options.attack ?? 0.008,
                0.002,
                0.1
            );

            const release = this.clamp(
                options.release ?? 0.06,
                0.01,
                1
            );

            const oscillator =
                this.context.createOscillator();

            const envelope =
                this.context.createGain();

            const now = this.context.currentTime;

            const noteEnd = now + duration;
            const stopTime = noteEnd + release;

            oscillator.type = waveform;

            oscillator.frequency.setValueAtTime(
                pitch,
                now
            );

            envelope.gain.setValueAtTime(
                0.0001,
                now
            );

            envelope.gain.linearRampToValueAtTime(
                Math.max(0.0001, amplitude),
                now + attack
            );

            envelope.gain.setValueAtTime(
                Math.max(0.0001, amplitude),
                noteEnd
            );

            envelope.gain.exponentialRampToValueAtTime(
                0.0001,
                stopTime
            );

            oscillator.connect(envelope);

            envelope.connect(this.masterGain);

            oscillator.onended = () => {
                oscillator.disconnect();
                envelope.disconnect();
            };

            oscillator.start(now);
            oscillator.stop(stopTime + 0.01);

            return true;
        }


        /* ----------------------------------------------------
           WAVEFORM LABORATORY

           Start continuous oscillator playback.
           ---------------------------------------------------- */

        async startWaveform(options = {}) {

            await this.ensureReady();

            this.stopWaveform(0.015);

            const waveform = this.normalizeWaveform(
                options.waveform || "sine"
            );

            const frequency = this.normalizeFrequency(
                options.frequency ?? 440
            );

            const amplitude = this.normalizeAmplitude(
                options.amplitude ?? 0.5
            );

            const oscillator =
                this.context.createOscillator();

            const voiceGain =
                this.context.createGain();

            const now = this.context.currentTime;

            oscillator.type = waveform;

            oscillator.frequency.setValueAtTime(
                frequency,
                now
            );

            voiceGain.gain.setValueAtTime(
                amplitude,
                now
            );

            oscillator.connect(voiceGain);

            voiceGain.connect(this.masterGain);

            this.waveformVoice = {
                oscillator,
                gain: voiceGain,
                waveform,
                frequency,
                amplitude
            };

            oscillator.onended = () => {

                oscillator.disconnect();
                voiceGain.disconnect();

                if (this.waveformVoice?.oscillator === oscillator) {
                    this.waveformVoice = null;
                }
            };

            oscillator.start(now);

            return true;
        }


        /* ----------------------------------------------------
           CHANGE WAVEFORM SETTINGS WHILE PLAYING
           ---------------------------------------------------- */

        updateWaveform(options = {}) {

            const voice = this.waveformVoice;

            if (!voice || !this.context) {
                return false;
            }

            const now = this.context.currentTime;

            if (options.waveform !== undefined) {

                voice.waveform = this.normalizeWaveform(
                    options.waveform
                );

                voice.oscillator.type = voice.waveform;
            }

            if (options.frequency !== undefined) {

                voice.frequency = this.normalizeFrequency(
                    options.frequency
                );

                voice.oscillator.frequency.setTargetAtTime(
                    voice.frequency,
                    now,
                    0.015
                );
            }

            if (options.amplitude !== undefined) {

                voice.amplitude = this.normalizeAmplitude(
                    options.amplitude
                );

                voice.gain.gain.setTargetAtTime(
                    voice.amplitude,
                    now,
                    0.015
                );
            }

            return true;
        }


        /* ----------------------------------------------------
           STOP WAVEFORM LABORATORY
           ---------------------------------------------------- */

        stopWaveform(releaseTime = 0.06) {

            const voice = this.waveformVoice;

            if (!voice || !this.context) {
                return false;
            }

            this.waveformVoice = null;

            const now = this.context.currentTime;

            const release = this.clamp(
                releaseTime,
                0.01,
                1
            );

            voice.gain.gain.cancelScheduledValues(now);

            voice.gain.gain.setTargetAtTime(
                0.0001,
                now,
                Math.max(0.008, release / 3)
            );

            try {
                voice.oscillator.stop(
                    now + release + 0.03
                );
            } catch (error) {
                // Already stopping.
            }

            return true;
        }


        /* ----------------------------------------------------
           PURE WAVEFORM MATHEMATICS

           phase is in the range 0 to 1.
           Returns a sample between -1 and +1.
           ---------------------------------------------------- */

        getWaveformSample(waveform, phase) {

            const shape = this.normalizeWaveform(waveform);

            const p = ((Number(phase) % 1) + 1) % 1;

            switch (shape) {

                case "sine":
                    return Math.sin(2 * Math.PI * p);

                case "square":
                    return p < 0.5 ? 1 : -1;

                case "triangle":
                    return 1 - 4 * Math.abs(p - 0.5);

                case "sawtooth":
                    return (2 * p) - 1;

                default:
                    return Math.sin(2 * Math.PI * p);
            }
        }


        /* ----------------------------------------------------
           WAVEFORM DATA FOR CANVAS VISUALIZATION

           By default, display a fixed 10 ms time window.
           ---------------------------------------------------- */

        getWaveformSamples(options = {}) {

            const waveform = this.normalizeWaveform(
                options.waveform || "sine"
            );

            const frequency = this.normalizeFrequency(
                options.frequency ?? 440
            );

            const amplitude = this.normalizeAmplitude(
                options.amplitude ?? 0.5
            );

            const sampleCount = Math.round(
                this.clamp(
                    options.sampleCount ?? 1000,
                    32,
                    4096
                )
            );

            const durationSeconds = this.clamp(
                (options.durationMs ?? 10) / 1000,
                0.001,
                1
            );

            const samples = new Float32Array(sampleCount);

            for (let i = 0; i < sampleCount; i++) {

                const time =
                    (i / (sampleCount - 1)) *
                    durationSeconds;

                const phase = time * frequency;

                samples[i] =
                    this.getWaveformSample(
                        waveform,
                        phase
                    ) * amplitude;
            }

            return samples;
        }


        /* ----------------------------------------------------
           BOUNCING BALL COLLISION SOUND
           ---------------------------------------------------- */

        async playCollision(
            frequency = 660,
            amplitude = 0.13
        ) {

            return this.playNote(frequency, {
                waveform: "sine",
                amplitude,
                duration: 0.055,
                attack: 0.003,
                release: 0.09
            });
        }


        /* ----------------------------------------------------
           STATUS INFORMATION
           ---------------------------------------------------- */

        getStatus() {

            return {
                initialized: this.context !== null,

                contextState: this.context
                    ? this.context.state
                    : "not initialized",

                masterVolume: this.getMasterVolume(),

                muted: this.isMuted(),

                activeNotes: this.activeNotes.size,

                waveformPlaying: this.waveformVoice !== null
            };
        }


        /* ----------------------------------------------------
           CLEAN SHUTDOWN
           ---------------------------------------------------- */

        async dispose() {

            this.stopAllNotes(0.015);

            this.stopWaveform(0.015);

            if (this.context) {

                await this.context.close();

                this.context = null;
                this.masterGain = null;
            }
        }

    }


    // One shared audio engine for the complete application.
    window.ToneMatrixAudio =
        new ToneMatrixAudioEngine();

})();
