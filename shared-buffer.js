// This is a simple implementation of a ring buffer using SharedArrayBuffer
// for communication between the main thread and AudioWorklet.
// This allows for zero-copy data transfer.

/**
 * Creates a shared buffer structure.
 * @param {number} size - The size of the buffer in bytes.
 * @returns {{sab: SharedArrayBuffer, states: Int32Array}}
 */
export function createSharedBuffer(size) {
    const sab = new SharedArrayBuffer(size + 8); // 4 bytes for read, 4 for write offset
    const states = new Int32Array(sab, 0, 2); // states[0] = read, states[1] = write
    return { sab, states };
}

/**
 * Writer for the shared buffer. To be used on the producer thread.
 */
export class SharedBufferWriter {
    /**
     * @param {{sab: SharedArrayBuffer, states: Int32Array}} sharedBuffer
     */
    constructor(sharedBuffer) {
        this.sab = sharedBuffer.sab;
        this.states = sharedBuffer.states;
        this.buffer = new Uint8Array(this.sab, 8);
        this.bufferSize = this.buffer.length;
    }

    /**
     * @param {Uint8Array} data
     * @returns {number} - Number of bytes written
     */
    write(data) {
        const readPos = Atomics.load(this.states, 0);
        const writePos = Atomics.load(this.states, 1);
        
        const available = (readPos - writePos - 1 + this.bufferSize) % this.bufferSize;
        if (available < data.length) {
            return 0; // Not enough space
        }

        const toWrite = data.length;
        const firstChunk = Math.min(toWrite, this.bufferSize - writePos);
        this.buffer.set(data.subarray(0, firstChunk), writePos);

        if (firstChunk < toWrite) {
            this.buffer.set(data.subarray(firstChunk), 0);
        }

        const newWritePos = (writePos + toWrite) % this.bufferSize;
        Atomics.store(this.states, 1, newWritePos);
        return toWrite;
    }
}

/**
 * Reader for the shared buffer. To be used on the consumer thread.
 */
export class SharedBufferReader {
    /**
     * @param {{sab: SharedArrayBuffer, states: Int32Array}} sharedBuffer
     */
    constructor(sharedBuffer) {
        this.sab = sharedBuffer.sab;
        this.states = sharedBuffer.states;
        this.buffer = new Uint8Array(this.sab, 8);
        this.bufferSize = this.buffer.length;
    }

    /**
     * @param {number} length
     * @returns {Uint8Array | null}
     */
    read(length) {
        const readPos = Atomics.load(this.states, 0);
        const writePos = Atomics.load(this.states, 1);
        
        let available = (writePos - readPos + this.bufferSize) % this.bufferSize;
        if (available < length) {
            return null; // Not enough data
        }

        const data = new Uint8Array(length);
        const firstChunk = Math.min(length, this.bufferSize - readPos);
        data.set(this.buffer.subarray(readPos, readPos + firstChunk));

        if (firstChunk < length) {
            data.set(this.buffer.subarray(0, length - firstChunk), firstChunk);
        }
        
        const newReadPos = (readPos + length) % this.bufferSize;
        Atomics.store(this.states, 0, newReadPos);
        return data;
    }
}