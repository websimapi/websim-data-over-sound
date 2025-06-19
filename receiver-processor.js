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

const STATE = {
    IDLE: 0,
    RECEIVING: 1,
};

class ReceiverProcessor extends AudioWorkletProcessor {
    constructor(options) {
        super();
        this.config = options.processorOptions.config;
        this.state = STATE.IDLE;

        this.preambleSamples = this.generatePreambleSamples();
        this.buffer = new Float32Array(this.preambleSamples.length * 2);
        this.bufferCursor = 0;
        
        this.correlationThreshold = this.config.preambleSymbols * this.config.samplesPerSymbol * 0.7;
        
        this.frameSamples = [];
        this.remainingFrameSamples = 0;
        
        this.port.onmessage = (event) => {};
    }

    generatePreambleSamples() {
        const { preambleSymbols, samplesPerSymbol, carrierFreq } = this.config;
        const bits = [];
        let seed = 12345;
        for (let i = 0; i < preambleSymbols; i++) {
            seed = (seed * 16807) % 2147483647;
            bits.push(seed > 1073741823 ? 1 : 0);
        }

        const samples = new Float32Array(bits.length * samplesPerSymbol);
        const radPerSample = 2 * Math.PI * carrierFreq / sampleRate;

        for (let i = 0; i < bits.length; i++) {
            const phase = (bits[i] === 1) ? 0 : Math.PI;
            for (let j = 0; j < samplesPerSymbol; j++) {
                const sampleIdx = i * samplesPerSymbol + j;
                samples[sampleIdx] = Math.cos(sampleIdx * radPerSample + phase);
            }
        }
        return samples;
    }

    findPreamble(input) {
        // Simplified correlation
        this.buffer.set(this.buffer.subarray(input.length));
        this.buffer.set(input, this.buffer.length - input.length);

        let correlation = 0;
        for (let i = 0; i < this.preambleSamples.length; i++) {
            correlation += this.buffer[i] * this.preambleSamples[i];
        }

        if (correlation > this.correlationThreshold) {
            this.port.postMessage({type: 'debug', message: `Preamble detected! Correlation: ${correlation.toFixed(2)}`});
            return true;
        }
        return false;
    }

    demodulateAndDecode(samples) {
        const { samplesPerSymbol, carrierFreq } = this.config;
        const bits = [];
        const radPerSample = 2 * Math.PI * carrierFreq / sampleRate;

        const numSymbols = Math.floor(samples.length / samplesPerSymbol);

        for (let i = 0; i < numSymbols; i++) {
            let sumI = 0; // In-phase
            let sumQ = 0; // Quadrature
            for (let j = 0; j < samplesPerSymbol; j++) {
                const sampleIdx = i * samplesPerSymbol + j;
                sumI += samples[sampleIdx] * Math.cos(sampleIdx * radPerSample);
            }
            // For BPSK, if sumI is positive, phase was 0 (bit 1). If negative, phase was PI (bit 0).
            bits.push(sumI > 0 ? 1 : 0);
        }

        // Convert bits to bytes
        const bytes = new Uint8Array(Math.floor(bits.length / 8));
        for (let i = 0; i < bytes.length; i++) {
            let byte = 0;
            for (let j = 0; j < 8; j++) {
                if (bits[i*8+j]) {
                    byte |= (1 << j);
                }
            }
            bytes[i] = byte;
        }
        
        // --- DECODE FRAME ---
        // 1. Header CRC (4 bytes)
        const receivedHeaderCrc = new DataView(bytes.buffer, 0, 4).getUint32(0, true);
        const headerBytes = bytes.subarray(4, 6); // Header is bytes 4 and 5 (length)
        const calculatedHeaderCrc = crc32(headerBytes);

        if (receivedHeaderCrc !== calculatedHeaderCrc) {
             this.port.postMessage({type: 'debug', message: `Header CRC mismatch. Got ${receivedHeaderCrc}, expected ${calculatedHeaderCrc}`});
             return;
        }

        // 2. Payload Length
        const payloadLength = new DataView(headerBytes.buffer).getUint16(0, true);
        if (payloadLength > this.config.maxPayloadLength || payloadLength === 0) {
            this.port.postMessage({type: 'debug', message: `Invalid payload length: ${payloadLength}`});
            return;
        }

        // 3. Payload CRC (next 4 bytes)
        const payloadCrcBytes = bytes.subarray(6, 10);
        const receivedPayloadCrc = new DataView(payloadCrcBytes.buffer).getUint32(0, true);
        
        const payloadBytes = bytes.subarray(10, 10 + payloadLength);
        const calculatedPayloadCrc = crc32(payloadBytes);
        
        if (receivedPayloadCrc !== calculatedPayloadCrc) {
             this.port.postMessage({type: 'debug', message: `Payload CRC mismatch. Got ${receivedPayloadCrc}, expected ${calculatedPayloadCrc}`});
             return;
        }

        this.port.postMessage({ type: 'data', payload: payloadBytes });
    }

    process(inputs, outputs, parameters) {
        const input = inputs[0][0];
        if (!input) return true;

        if (this.state === STATE.IDLE) {
            if (this.findPreamble(input)) {
                this.state = STATE.RECEIVING;
                const headerAndPayloadBits = (2 + 4 + this.config.maxPayloadLength + 4) * 8;
                this.remainingFrameSamples = headerAndPayloadBits * this.config.samplesPerSymbol;
                this.frameSamples = [];
            }
        } else if (this.state === STATE.RECEIVING) {
            const samplesToTake = Math.min(this.remainingFrameSamples, input.length);
            this.frameSamples.push(...input.subarray(0, samplesToTake));
            this.remainingFrameSamples -= samplesToTake;

            if (this.remainingFrameSamples <= 0) {
                this.demodulateAndDecode(new Float32Array(this.frameSamples));
                this.state = STATE.IDLE; // Reset for next frame
            }
        }

        return true;
    }
}

registerProcessor('receiver-processor', ReceiverProcessor);

