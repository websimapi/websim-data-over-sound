import { DataSound } from 'DataSound';

const messageInput = document.getElementById('message-input');
const sendButton = document.getElementById('send-button');
const listenButton = document.getElementById('listen-button');
const logOutput = document.getElementById('log-output');
const receivingIndicator = document.getElementById('receiving-indicator');
const receivingStatusText = document.getElementById('receiving-status-text');

let dataSound = null;
let isListening = false;
let audioContextForSounds; // For sound effects only

// --- Sound Effects ---
const soundEffects = {};

async function loadSound(url) {
    if (!audioContextForSounds) {
        return; // Can't load yet
    }
    try {
        const response = await fetch(url);
        const arrayBuffer = await response.arrayBuffer();
        soundEffects[url] = await audioContextForSounds.decodeAudioData(arrayBuffer);
    } catch (e) {
        console.error(`Failed to load sound ${url}:`, e);
    }
}

function playSound(url) {
    if (!audioContextForSounds || !soundEffects[url]) return;
    // Resume context if it's suspended, which can happen.
    if (audioContextForSounds.state === 'suspended') {
        audioContextForSounds.resume();
    }
    const source = audioContextForSounds.createBufferSource();
    source.buffer = soundEffects[url];
    source.connect(audioContextForSounds.destination);
    source.start(0);
}

function log(message) {
    const timestamp = new Date().toLocaleTimeString();
    logOutput.textContent = `[${timestamp}] ${message}\n` + logOutput.textContent;
}

async function initializeDataSound() {
    if (dataSound) return;
    try {
        log('Initializing audio system...');
        dataSound = new DataSound();
        await dataSound.init();
        
        // Use the DataSound audio context for our sound effects to avoid multiple contexts
        audioContextForSounds = dataSound.audioContext;
        // Now that we have a context, load the sounds
        await Promise.all([
            loadSound('send.mp3'),
            loadSound('receive.mp3')
        ]);
        log('Sound effects loaded.');

        dataSound.onReceiverData = (data) => {
            playSound('receive.mp3');
            log(`Received: "${data}"`);
        };
        log('Audio system ready.');
    } catch (error) {
        log(`Error initializing audio: ${error.message}`);
        console.error(error);
        dataSound = null; // Reset on failure
    }
}

sendButton.addEventListener('click', async () => {
    const message = messageInput.value;
    if (!message) {
        log('Cannot send an empty message.');
        return;
    }
    
    if (!dataSound) {
        await initializeDataSound();
    }

    if (!dataSound) {
        log('Audio system not available.');
        return;
    }

    try {
        log(`Sending: "${message}"`);
        sendButton.disabled = true;
        sendButton.textContent = 'Sending...';
        await dataSound.transmit(message);
        playSound('send.mp3');
        log('Message sent successfully.');
        messageInput.value = '';
    } catch (error) {
        log(`Error sending message: ${error.message}`);
        console.error(error);
    } finally {
        sendButton.disabled = false;
        sendButton.textContent = 'Send';
    }
});

listenButton.addEventListener('click', async () => {
    if (!dataSound) {
        await initializeDataSound();
    }
    
    if (!dataSound) {
        log('Audio system not available.');
        return;
    }
    
    isListening = !isListening;
    if (isListening) {
        try {
            await dataSound.startReceiver();
            listenButton.textContent = 'Stop Listening';
            listenButton.classList.add('listening');
            log('Receiver started. Listening for transmissions...');
            updateReceiverStatus('idle'); // Set initial listening state
        } catch (error) {
            log(`Error starting receiver: ${error.message}`);
            isListening = false;
            updateReceiverStatus('idle');
        }
    } else {
        dataSound.stopReceiver();
        listenButton.textContent = 'Start Listening';
        listenButton.classList.remove('listening');
        log('Receiver stopped.');
        updateReceiverStatus('idle');
    }
});

function updateReceiverStatus(state) {
    receivingIndicator.classList.remove('detecting', 'receiving');
    switch (state) {
        case 'detect':
            receivingIndicator.classList.add('detecting');
            receivingStatusText.textContent = 'Preamble Detected';
            break;
        case 'receiving':
            receivingIndicator.classList.add('receiving');
            receivingStatusText.textContent = 'Receiving Frame...';
            break;
        case 'idle':
        default:
            receivingStatusText.textContent = isListening ? 'Listening...' : 'Idle';
            break;
    }
}

// Listen for custom state change events from the receiver
window.addEventListener('receiverstatechange', (e) => {
    if (isListening) {
        updateReceiverStatus(e.detail.state);
    }
});

log('Page loaded. Ready to start.');