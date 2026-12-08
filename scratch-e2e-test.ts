// One-off end-to-end test of the voice-agent pipeline against the local
// LiveKit server: boots the real VoiceAgentService (joins as "priya"), and
// simulates a caller via a second rtc-node connection that (a) publishes a
// synthesized Hindi test line as its "speech", and (b) subscribes to
// Priya's track and transcribes her reply back to text, so the whole loop
// is observable in the terminal without a mic/speaker. Delete after use.
import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { Module } from '@nestjs/common';
import {
  AudioFrame,
  AudioSource,
  AudioStream,
  LocalAudioTrack,
  Room,
  RoomEvent,
  TrackKind,
  TrackPublishOptions,
  TrackSource,
} from '@livekit/rtc-node';
import { AccessToken } from 'livekit-server-sdk';
import { VoiceAgentModule } from './src/voice-agent/voice-agent.module';
import { VoiceAgentService } from './src/voice-agent/voice-agent.service';
import { GnaniTtsService } from './src/voice-agent/gnani-tts.service';
import { GnaniSttService } from './src/voice-agent/gnani-stt.service';

@Module({ imports: [ConfigModule.forRoot({ isGlobal: true }), VoiceAgentModule] })
class TestAppModule {}

const ROOM_NAME = 'test-room-' + Date.now();

async function main() {
  const app = await NestFactory.createApplicationContext(TestAppModule);
  const config = app.get(ConfigService);
  const voiceAgent = app.get(VoiceAgentService);
  const ttsService = app.get(GnaniTtsService);
  const sttService = app.get(GnaniSttService);

  // Start Priya in the background; joinCall() resolves only when the room
  // disconnects, so we don't await it here.
  const priyaDone = voiceAgent.joinCall(ROOM_NAME).catch((err) => {
    console.error('Priya crashed:', err);
  });

  // --- simulate the caller ---
  const callerAt = new AccessToken(config.getOrThrow('LIVEKIT_API_KEY'), config.getOrThrow('LIVEKIT_API_SECRET'), {
    identity: 'caller',
  });
  callerAt.addGrant({ roomJoin: true, room: ROOM_NAME, canPublish: true, canSubscribe: true });
  const callerToken = await callerAt.toJwt();

  const callerRoom = new Room();
  const callerAudioSource = new AudioSource(16000, 1);
  const callerTrack = LocalAudioTrack.createAudioTrack('caller-voice', callerAudioSource);

  callerRoom.on(RoomEvent.TrackSubscribed, (track) => {
    if (track.kind === TrackKind.KIND_AUDIO) {
      console.log('[caller] subscribed to Priya\'s audio, transcribing her reply...');
      transcribePriya(track, sttService).catch((err) => console.error('transcribe error:', err));
    }
  });

  await callerRoom.connect(config.getOrThrow('LIVEKIT_URL'), callerToken, {
    autoSubscribe: true,
    dynacast: true,
  });
  await callerRoom.localParticipant!.publishTrack(
    callerTrack,
    new TrackPublishOptions({ source: TrackSource.SOURCE_MICROPHONE }),
  );
  console.log('[caller] joined room, waiting for Priya to actually join and subscribe...');
  await new Promise<void>((resolve) => {
    const check = () => {
      if (callerRoom.numParticipants >= 1) {
        resolve();
      } else {
        setTimeout(check, 200);
      }
    };
    check();
  });
  // Extra buffer: participant-present != her audio subscription has fully
  // established on our side yet.
  await new Promise((r) => setTimeout(r, 2000));
  console.log('[caller] Priya is present, proceeding.');

  const testLine = 'Mera lab abhi Excel se manage hota hai, bahut time lagta hai.';
  console.log('[caller] speaking:', testLine);
  const ttsSession = await ttsService.startSession('Shivani');
  // Large (~1s) frames, not small 20ms ones — see voice-agent.service.ts's
  // captureFrame() comment: small frames measurably corrupt audio here.
  const ONE_SEC_BYTES = 16000 * 2;
  let carry = Buffer.alloc(0);
  const captureChunk = async (buf: Buffer) => {
    const int16 = new Int16Array(buf.byteLength / 2);
    for (let i = 0; i < int16.length; i++) int16[i] = buf.readInt16LE(i * 2);
    await callerAudioSource.captureFrame(new AudioFrame(int16, 16000, 1, int16.length));
  };
  for await (const chunk of ttsSession.synthesize(testLine, 'hi-IN')) {
    carry = Buffer.concat([carry, chunk]);
    while (carry.length >= ONE_SEC_BYTES) {
      await captureChunk(carry.subarray(0, ONE_SEC_BYTES));
      carry = carry.subarray(ONE_SEC_BYTES);
    }
  }
  if (carry.length > 0) await captureChunk(carry);
  ttsSession.close();
  console.log('[caller] done speaking. Waiting up to 20s for Priya\'s reply...');

  await new Promise((r) => setTimeout(r, 20000));

  console.log('Test complete, tearing down.');
  await callerRoom.disconnect();
  await app.close();
  process.exit(0);
}

async function transcribePriya(track: any, sttService: GnaniSttService) {
  let full = '';
  const session = await sttService.startSession('hi-IN', (t) => {
    if (t.isFinal) {
      full += t.text;
      console.log('[Priya said]:', full);
    }
  });
  const stream = new AudioStream(track, { sampleRate: 16000, numChannels: 1, frameSizeMs: 32 });
  for await (const frame of stream) {
    const buf = Buffer.from(frame.data.buffer, frame.data.byteOffset, frame.data.byteLength);
    session.sendFrame(buf);
  }
}

main().catch((err) => {
  console.error('FAILED:', err);
  process.exit(1);
});
