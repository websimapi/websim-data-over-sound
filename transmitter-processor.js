/**
 * Pre-calculated CRC32 table.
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

function crc32(bytes) {
    let crc = -1;
    for (let i = 0; i < bytes.length; i++) {
        crc = (crc >>> 8) ^ crc32Table[(crc ^ bytes[i]) & 0xFF];
    }
    return (crc ^ -1) >>> 0;
}

class TransmitterProcessor extends AudioWorkletProcessor {
    constructor(options) {
        super();
        this.config = options.processorOptions.config;
        this.frame = options.processorOptions.frame;

        this.samples = this.encodeFrameToSamples(this.frame);
        this.sampleCursor = 0;
        
        this.gain = 0.5; // Gain reduction
    }

    encodeFrameToSamples(frame) {
        // 1. Create preamble
        // Using a pseudo-random sequence for the preamble
        const preambleBits = [];
        let seed = 12345;
        for (let i = 0; i < this.config.preambleSymbols; i++) {
            seed = (seed * 16807) % 2147483647;
            preambleBits.push(seed > 1073741823 ? 1 : 0);
        }

        // 2. Extract header and payload for CRC calculation
        const headerBytes = frame.subarray(0, 2); // 2 bytes for length
        const payloadAndCrcBytes = frame.subarray(2);

        // 3. Calculate header CRC
        const headerCrc = crc32(headerBytes);
        const headerCrcBytes = new Uint8Array(4);
        new DataView(headerCrcBytes.buffer).setUint32(0, headerCrc, true);
        
        // 4. Assemble full bit stream
        const fullPacket = new Uint8Array(headerCrcBytes.length + frame.length);
        fullPacket.set(headerCrcBytes, 0);
        fullPacket.set(frame, headerCrcBytes.length);

        const dataBits = [];
        fullPacket.forEach(byte => {
            for (let i = 0; i < 8; i++) {
                dataBits.push((byte >> i) & 1);
            }
        });

        const allBits = preambleBits.concat(dataBits);

        // 5. Modulate bits to samples (BPSK) and upconvert
        const { samplesPerSymbol, carrierFreq } = this.config;
        const totalSamples = allBits.length * samplesPerSymbol;
        const samples = new Float32Array(totalSamples);
        const radPerSample = 2 * Math.PI * carrierFreq / sampleRate;

        for (let i = 0; i < allBits.length; i++) {
            const bit = allBits[i];
            const phase = (bit === 1) ? 0 : Math.PI; // BPSK: 1 -> phase 0, 0 -> phase PI
            for (let j = 0; j < samplesPerSymbol; j++) {
                const sampleIdx = i * samplesPerSymbol + j;
                samples[sampleIdx] = Math.cos(sampleIdx * radPerSample + phase);
            }
        }

        return samples;
    }

    process(inputs, outputs, parameters) {
        const output = outputs[0];
        const channel = output[0];
        const bufferSize = channel.length;

        if (this.sampleCursor >= this.samples.length) {
            // We're done transmitting
            this.port.postMessage({ type: 'done' });
            return false; // Stop processing
        }

        const remainingSamples = this.samples.length - this.sampleCursor;
        const samplesToCopy = Math.min(bufferSize, remainingSamples);

        for (let i = 0; i < samplesToCopy; i++) {
            channel[i] = this.samples[this.sampleCursor + i] * this.gain;
        }
        
        // Fill rest with silence
        for (let i = samplesToCopy; i < bufferSize; i++) {
            channel[i] = 0;
        }

        this.sampleCursor += samplesToCopy;

        return true;
    }
}

registerProcessor('transmitter-processor', TransmitterProcessor);