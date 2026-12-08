require('dotenv').config();
const fs = require('fs');
const WebSocket = require('ws');

const KEY = process.env.GNANI_API_KEY;
const text = 'नमस्ते, मैं Priya बोल रही हूँ, SpeciGo से। क्या मैं आपसे दो मिनट बात कर सकती हूँ अपने लैब के बारे में?';

const ws = new WebSocket('wss://api.vachana.ai/api/v1/tts', { headers: { 'X-API-Key-ID': KEY } });
const chunks = [];

ws.on('open', () => {
  ws.send(JSON.stringify({
    text,
    voice: 'Shivani',
    model: 'timbre-v3.0',
    language: 'hi-IN',
    audio_config: { sample_rate: 16000, container: 'wav' },
  }));
});
ws.on('message', (data) => {
  const msg = JSON.parse(data.toString());
  if (msg.type === 'audio') {
    chunks.push(Buffer.from(msg.data.audio, 'base64'));
  } else if (msg.type === 'complete') {
    fs.writeFileSync('priya-greeting.wav', Buffer.concat(chunks));
    console.log('Wrote priya-greeting.wav');
    ws.close();
  } else if (msg.type === 'error') {
    console.error(msg.message);
    process.exit(1);
  }
});
ws.on('error', (e) => console.error(e));
