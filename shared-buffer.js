// A simple SAB-based ring buffer for single-producer, single-consumer.
// The first 2 u32s are the read and write pointers.

const U32_SIZE = 4;
const HEADER_SIZE = 2 * U32_SIZE;

export function createSharedBuffer(size) {
    const sab = new SharedArrayBuffer(size + HEADER_SIZE);
    const u32 = new Uint32Array(sab);
    // write pointer
    Atomics.store(u32, 0, 0);
    // read pointer
    Atomics.store(u32, 1, 0);
    return sab;
}

export class SharedBufferWriter {
    constructor(sab) {
        this.sab = sab;
        this.u32 = new Uint32Array(sab);
        this.u8 = new Uint8Array(sab, HEADER_SIZE);
        this.size = this.u8.length;
    }

    write(data) {
        const writePtr = Atomics.load(this.u32, 0);
        const readPtr = Atomics.load(this.u32, 1);

        let available = readPtr - writePtr - 1;
        if (writePtr >= readPtr) {
            available += this.size;
        }

        if (data.length > available) {
            console.warn('SharedBuffer: Not enough space to write, dropping data.');
            return false;
        }

        let bytesWritten = 0;
        if (writePtr + data.length <= this.size) {
            this.u8.set(data, writePtr);
        } else {
            const firstChunkSize = this.size - writePtr;
            this.u8.set(data.subarray(0, firstChunkSize), writePtr);
            this.u8.set(data.subarray(firstChunkSize), 0);
        }
        
        Atomics.store(this.u32, 0, (writePtr + data.length) % this.size);
        return true;
    }
}

export class SharedBufferReader {
    constructor(sab) {
        this.sab = sab;
        this.u32 = new Uint32Array(sab);
        this.u8 = new Uint8Array(sab, HEADER_SIZE);
        this.size = this.u8.length;
    }

    read(length) {
        const writePtr = Atomics.load(this.u32, 0);
        const readPtr = Atomics.load(this.u32, 1);
        
        if (readPtr === writePtr) {
            return null; // Buffer is empty
        }

        let available = writePtr - readPtr;
        if (writePtr < readPtr) {
            available += this.size;
        }

        const readLength = Math.min(length, available);
        const buffer = new Uint8Array(readLength);

        if (readPtr + readLength <= this.size) {
            buffer.set(this.u8.subarray(readPtr, readPtr + readLength));
        } else {
            const firstChunkSize = this.size - readPtr;
            buffer.set(this.u8.subarray(readPtr, this.size), 0);
            buffer.set(this.u8.subarray(0, readLength - firstChunkSize), firstChunkSize);
        }

        Atomics.store(this.u32, 1, (readPtr + readLength) % this.size);
        return buffer;
    }
}

