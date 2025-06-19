import { createSharedBuffer, SharedBufferWriter, SharedBufferReader } from './shared-buffer.js';

/**
 * Pre-calculated CRC32 table for efficient computation.
 */
const crc32Table = (() => {
    const table = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
        let c = i;
        for (let j = 0; j < 8; j++) {
            c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
        }
        table[i] = c;
    }
    return table;
})();

/**
 * Calculates the CRC32 checksum of a Uint8Array.
 * @param {Uint8Array} bytes The data to checksum.
 * @returns {number} The 32-bit CRC checksum.
 */
function crc32(bytes) {
    let crc = -1;
    for (let i = 0; i < bytes.length; i++) {
        crc = (crc >>> 8) ^ crc32Table[(crc ^ bytes[i]) & 0xFF];
    }
    return (crc ^ -1) >>> 0;
}


const PROFILES = {
    'near-ultrasonic': {
        carrierFreq: 18500, // Center frequency in Hz
        symbolRate: 100, // symbols per second (baud)
        samplesPerSymbol: 0, // Calculated at runtime
        preambleSymbols: 64, // Number of symbols in preamble
        maxPayloadLength: 128, // Max data bytes
    }
};

export class DataSound {
    constructor(profileName = 'near-ultrasonic') {
        this.config = PROFILES[profileName];
        this.audioContext = null;
        this.transmitterNode = null;
        this.receiverNode = null;
        this.stream = null;
        this.onReceiverData = null; // Callback for received data
    }

    async init() {
        if (this.audioContext) return;
        this.audioContext = new (window.AudioContext || window.webkitAudioContext)();
        
        // Handle suspended audio context
        if (this.audioContext.state === 'suspended') {
            await this.audioContext.resume();
        }

        this.config.samplesPerSymbol = Math.floor(this.audioContext.sampleRate / this.config.symbolRate);

        // Add worklet modules
        try {
            await this.audioContext.audioWorklet.addModule('transmitter-processor.js');
            await this.audioContext.audioWorklet.addModule('receiver-processor.js');
        } catch (e) {
            console.error('Error loading audio worklet modules:', e);
            throw new Error('Could not load audio processing modules. Your browser might not support AudioWorklets.');
        }
    }

    async transmit(text) {
        return new Promise(async (resolve, reject) => {
            if (!this.audioContext) {
                return reject(new Error('Audio system not initialized.'));
            }
            if (this.audioContext.state === 'suspended') {
                await this.audioContext.resume();
            }

            const payload = new TextEncoder().encode(text);
            if (payload.length > this.config.maxPayloadLength) {
                return reject(new Error(`Payload size (${payload.length}) exceeds maximum (${this.config.maxPayloadLength}).`));
            }
            
            // Create the frame: Header (length) + Payload
            const header = new Uint8Array(2);
            new DataView(header.buffer).setUint16(0, payload.length, true);
            
            const payloadCrc = crc32(payload);
            const crcBytes = new Uint8Array(4);
            new DataView(crcBytes.buffer).setUint32(0, payloadCrc, true);

            const frame = new Uint8Array(header.length + crcBytes.length + payload.length);
            frame.set(header, 0);
            frame.set(crcBytes, header.length);
            frame.set(payload, header.length + crcBytes.length);

            this.transmitterNode = new AudioWorkletNode(this.audioContext, 'transmitter-processor', {
                processorOptions: {
                    config: this.config,
                    frame: frame,
                }
            });

            this.transmitterNode.port.onmessage = (event) => {
                if (event.data.type === 'done') {
                    this.transmitterNode.disconnect();
                    this.transmitterNode = null;
                    resolve();
                }
            };

            this.transmitterNode.connect(this.audioContext.destination);
        });
    }

    async startReceiver() {
        if (this.receiverNode) return;
         if (!this.audioContext) {
            return Promise.reject(new Error('Audio system not initialized.'));
        }
        if (this.audioContext.state === 'suspended') {
            await this.audioContext.resume();
        }

        try {
            this.stream = await navigator.mediaDevices.getUserMedia({ audio: {
                noiseSuppression: false,
                echoCancellation: false,
                autoGainControl: false,
            }, video: false });
        } catch(e) {
            console.error("Error getting microphone access:", e);
            throw Error("Could not get microphone access. Please grant permission.");
        }

        const source = this.audioContext.createMediaStreamSource(this.stream);
        
        this.receiverNode = new AudioWorkletNode(this.audioContext, 'receiver-processor', {
             processorOptions: {
                config: this.config
            }
        });

        this.receiverNode.port.onmessage = (event) => {
            if (event.data.type === 'data') {
                const payload = event.data.payload;
                try {
                    const text = new TextDecoder().decode(payload);
                    if (this.onReceiverData) {
                        this.onReceiverData(text);
                    }
                } catch(e) {
                    console.error("Error decoding received payload:", e);
                }
            } else if (event.data.type === 'debug') {
                console.log('Receiver:', event.data.message);
            } else if (event.data.type === 'state') {
                const stateChangeEvent = new CustomEvent('receiverstatechange', { detail: event.data });
                window.dispatchEvent(stateChangeEvent);
            }
        };

        source.connect(this.receiverNode);
        this.receiverNode.connect(this.audioContext.destination); // Optional: to hear mic input
    }
    
    stopReceiver() {
        if (this.receiverNode) {
            this.receiverNode.disconnect();
            this.receiverNode = null;
        }
        if (this.stream) {
            this.stream.getTracks().forEach(track => track.stop());
            this.stream = null;
        }
    }
}