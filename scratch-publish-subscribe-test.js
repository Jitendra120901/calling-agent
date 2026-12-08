// Publishes a known-clean WAV file (not TTS-chunked) through LiveKit and
// dumps what the subscriber actually receives, to isolate whether the
// generic publish/subscribe path itself is clean.
require('dotenv').config();
const fs = require('fs');
const { AccessToken } = require('livekit-server-sdk');
const { Room, RoomEvent, TrackKind, AudioSource, AudioStream, LocalAudioTrack, AudioFrame, TrackPublishOptions, TrackSource } = require('@livekit/rtc-node');

const ROOM = 'iso-test-' + Date.now();

function generateTone(freqHz, durationSec, sampleRate) {
  const numSamples = Math.floor(durationSec * sampleRate);
  const buf = Buffer.alloc(numSamples * 2);
  for (let i = 0; i < numSamples; i++) {
    const sample = Math.round(Math.sin((2 * Math.PI * freqHz * i) / sampleRate) * 16000);
    buf.writeInt16LE(sample, i * 2);
  }
  return buf;
}

async function makeToken(identity) {
  const at = new AccessToken(process.env.LIVEKIT_API_KEY, process.env.LIVEKIT_API_SECRET, { identity });
  at.addGrant({ roomJoin: true, room: ROOM, canPublish: true, canSubscribe: true });
  return at.toJwt();
}

(async () => {
  const pcm = generateTone(440, 2, 16000); // pure 440Hz tone, 2 seconds, 16kHz mono 16-bit
  console.log('Generated', pcm.length, 'bytes of clean 440Hz test tone');

  // Subscriber joins first.
  const subRoom = new Room();
  const received = [];
  subRoom.on(RoomEvent.TrackSubscribed, (track) => {
    if (track.kind === TrackKind.KIND_AUDIO) {
      (async () => {
        const stream = new AudioStream(track, { sampleRate: 16000, numChannels: 1, frameSizeMs: 32 });
        for await (const frame of stream) {
          received.push(Buffer.from(frame.data.buffer, frame.data.byteOffset, frame.data.byteLength));
        }
      })();
    }
  });
  await subRoom.connect(process.env.LIVEKIT_URL, await makeToken('sub'), { autoSubscribe: true, dynacast: true });

  // Publisher joins and sends the file as fixed-size frames, matching exactly
  // how the real caller-simulation does it.
  const pubRoom = new Room();
  const source = new AudioSource(16000, 1);
  const track = LocalAudioTrack.createAudioTrack('pub', source);
  await pubRoom.connect(process.env.LIVEKIT_URL, await makeToken('pub'), { autoSubscribe: true, dynacast: true });
  await pubRoom.localParticipant.publishTrack(track, new TrackPublishOptions({ source: TrackSource.SOURCE_MICROPHONE }));

  await new Promise((r) => setTimeout(r, 1000));

  // Match the official publish-wav example: one big frame instead of many
  // small ones, to test whether small-frame chunking itself is the bug.
  const allInt16 = new Int16Array(pcm.length / 2);
  for (let i = 0; i < allInt16.length; i++) allInt16[i] = pcm.readInt16LE(i * 2);
  await source.captureFrame(new AudioFrame(allInt16, 16000, 1, allInt16.length));
  console.log('finished publishing, waiting for playout + buffer...');
  await new Promise((r) => setTimeout(r, 3000));

  fs.writeFileSync('scratch-received.pcm', Buffer.concat(received));
  console.log('Wrote scratch-received.pcm, bytes=', Buffer.concat(received).length);

  await subRoom.disconnect();
  await pubRoom.disconnect();
  process.exit(0);
})().catch((e) => {
  console.error('FAILED', e);
  process.exit(1);
});
