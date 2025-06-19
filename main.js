import { DataSound } from 'DataSound';
import { createSharedBuffer, SharedBufferReader, SharedBufferWriter } from 'SharedBuffer';

const messageInput = document.getElementById('message-input');
const sendButton = document.getElementById('send-button');
const listenButton = document.getElementById('listen-button');
const logOutput = document.getElementById('log-output');

let dataSound = null;
let isListening = false;
let audioContext;

// --- Sound Effects ---
const soundEffects = {};

function loadSound(url) {
    if (!audioContext) {
        audioContext = new (window.AudioContext || window.webkitAudioContext)();
    }
    return fetch(url)
        .then(response => response.arrayBuffer())
        .then(arrayBuffer => audioContext.decodeAudioData(arrayBuffer));
}

function playSound(buffer) {
    if (!buffer || !audioContext) return;
    const source = audioContext.createBufferSource();
    source.buffer = buffer;
    source.connect(audioContext.destination);
    source.start(0);
}

Promise.all([
    loadSound('send.mp3').then(buffer => soundEffects.send = buffer),
    loadSound('receive.mp3').then(buffer => soundEffects.receive = buffer)
]).then(() => {
    log('Sound effects loaded.');
});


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
        
        dataSound.onReceiverData = (data) => {
            playSound(soundEffects.receive);
            log(`Received: "${data}"`);
        };
        log('Audio system ready.');
    } catch (error) {
        log(`Error initializing audio: ${error.message}`);
        console.error(error);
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
        playSound(soundEffects.send);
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
        } catch (error) {
            log(`Error starting receiver: ${error.message}`);
            isListening = false;
        }
    } else {
        dataSound.stopReceiver();
        listenButton.textContent = 'Start Listening';
        listenButton.classList.remove('listening');
        log('Receiver stopped.');
    }
});

log('Page loaded. Ready to start.');

