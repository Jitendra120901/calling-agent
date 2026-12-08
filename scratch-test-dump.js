require('dotenv').config();
const fs = require('fs');
const WebSocket = require('ws');

const KEY = process.env.GNANI_API_KEY;
const pcm = fs.readFileSync('scratch-dump.pcm');
console.log('Loaded', pcm.length, 'bytes =', (pcm.length / 2 / 16000).toFixed(2), 'seconds');

const ws = new WebSocket('wss://api.vachana.ai/stt/v3/stream', {
  headers: {
    'x-api-key-id': KEY,
    model: 'prisma-v3.0',
    language_code: 'hi-IN',
    'x-sample-rate': '16000',
  },
});

ws.on('open', async () => {
  console.log('open, streaming dumped audio...');
  for (let i = 0; i < pcm.length; i += 1024) {
    ws.send(pcm.subarray(i, i + 1024));
    await new Promise((r) => setTimeout(r, 32));
  }
  ws.send(JSON.stringify({ type: 'commit' }));
  console.log('sent all frames + commit');
});
ws.on('message', (data) => console.log('MESSAGE:', data.toString()));
ws.on('close', (c, r) => {
  console.log('CLOSED', c, r.toString());
  process.exit(0);
});
ws.on('error', (e) => console.error('ERROR', e));
setTimeout(() => ws.close(), 15000);
