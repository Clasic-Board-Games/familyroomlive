import { Room, RoomEvent, Track, VideoQuality, type Participant, type RemoteParticipant, type RemoteTrack, type RemoteTrackPublication } from 'livekit-client';
import { getToken } from './auth.js';
import { SERVER_HTTP } from './config.js';
import { av, type AvSettings } from './launcher-av.js';

/**
 * Cameras are drawn onto the 3D table's canvas, so their <video> elements are never shown on the page.
 * They still live in this tiny, see-through box inside the viewport, because some browsers stop
 * decoding (or pause) a video that is not in the document or sits off screen.
 */
function videoHost(): HTMLElement {
  let el = document.getElementById('lt-video-host');
  if (!el) {
    el = document.createElement('div');
    el.id = 'lt-video-host';
    el.setAttribute('aria-hidden', 'true');
    el.style.cssText = 'position:fixed;left:0;bottom:0;width:2px;height:2px;overflow:hidden;opacity:0.01;pointer-events:none;z-index:-1';
    document.body.appendChild(el);
  }
  return el;
}

/** Mic options for LiveKit from the launcher's Audio & video settings. */
function micOptions(s: AvSettings) {
  return { deviceId: s.micId || undefined, noiseSuppression: s.noiseSuppression, echoCancellation: s.echoCancellation, autoGainControl: s.autoGainControl };
}

/**
 * One LiveKit room at a time: the lobby room (push-to-talk) or the table room (open mic by default).
 * The server only hands table tokens to seated players, so spectators never hear or see players.
 * Devices, volumes and voice options come from the launcher (launcher-av.ts) and apply live.
 */
export class Voice {
  room: Room | null = null;
  key = '';
  micOn = false;
  camOn = false;
  /** Video element per participant identity (players' cameras). */
  videos = new Map<string, HTMLVideoElement>();
  localVideo: HTMLVideoElement | null = null;
  speaking = new Set<string>();
  blocked = new Set<string>();
  mutedByMe = new Set<string>();
  people: { id: string; name: string }[] = [];
  /** Set by a game that runs its own push-to-talk button and key, so the launcher's talk key stays out of the way. */
  ownPushToTalk = false;
  private pttHeld = false;
  private audio = new Map<string, HTMLMediaElement[]>();
  private listeners = new Set<() => void>();

  constructor() {
    av.onChange((now, before) => void this.applySettings(now, before));
    // Launcher party voice: while the party has the mic, the game's own mic stays off. When the
    // player switches to the game's voice, the mic opens here (unless push-to-talk is on).
    av.onParty((now, before) => {
      if (!this.room) return;
      if (av.partyHasMic && this.micOn) void this.applyMic(false);
      else if (now.tableVoice && !before.tableVoice && !this.micOn && !this.launcherPushToTalk && !this.ownPushToTalk) void this.applyMic(true);
      else this.emit();
    });
    // Launcher push-to-talk: hold the talk key to open the mic (the party's mic while the party has it,
    // because key presses inside the game frame never reach the launcher page).
    addEventListener('keydown', e => {
      const s = av.get();
      if (!s.pushToTalk || this.ownPushToTalk || e.code !== s.pttKey || e.repeat || av.typing()) return;
      if (av.partyHasMic) { e.preventDefault(); this.pttHeld = true; av.partyTalk(true); return; }
      if (!this.room) return;
      e.preventDefault();
      this.pttHeld = true;
      void this.setMic(true);
    });
    const release = (e?: KeyboardEvent) => {
      if (!this.pttHeld || (e && e.code !== av.get().pttKey)) return;
      this.pttHeld = false;
      if (av.partyHasMic) { av.partyTalk(false); return; }
      void this.setMic(false);
    };
    addEventListener('keyup', e => release(e));
    addEventListener('blur', () => release());
  }

  /** True while the player's launcher party has the mic: the game's mic stays off and MIC can show "PARTY". */
  get partyHasMic() { return av.partyHasMic; }

  /** True when the launcher's push-to-talk is on and this game doesn't run its own. */
  get launcherPushToTalk() { return av.get().pushToTalk && !this.ownPushToTalk; }

  onChange(f: () => void) { this.listeners.add(f); return () => this.listeners.delete(f); }
  private emit() { this.listeners.forEach(f => f()); }

  /** mic: open the mic on joining (the launcher's "join muted" and push-to-talk can keep it off). cam: this game shows cameras. */
  async join(key: string, opts: { mic: boolean; cam?: boolean }) {
    if (this.key === key && this.room) return;
    await this.leave();
    const r = await fetch(`${SERVER_HTTP}/api/voice-token`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${getToken()}` }, body: JSON.stringify({ room: key }) });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? 'Voice is unavailable');
    const { url, token } = await r.json();
    const s = av.get();
    const room = new Room({
      // adaptiveStream must stay off: it pauses a remote camera whose <video> element is not visible on
      // the page, and ours never are (they are painted onto the table canvas). With it on, remote
      // players' cameras froze on their first frame. We pick the layer ourselves in attach().
      adaptiveStream: false, dynacast: true,
      audioCaptureDefaults: micOptions(s),
      videoCaptureDefaults: { deviceId: s.camId || undefined, resolution: { width: 640, height: 480, frameRate: 24 } },
      audioOutput: s.speakerId ? { deviceId: s.speakerId } : undefined,
    });
    this.room = room;
    this.key = key;
    room
      .on(RoomEvent.TrackSubscribed, (track, pub, p) => this.attach(track, pub, p))
      .on(RoomEvent.TrackUnsubscribed, (track, _pub, p) => this.detach(track, p))
      // Turning a camera off mutes its track; turning it back on unmutes it (same track, new camera
      // feed). Drop the card's video while muted and attach a fresh element on unmute, so the card goes
      // back to live video instead of staying on "camera off" or the last frame.
      .on(RoomEvent.TrackMuted, (pub, p) => {
        if (pub.kind !== Track.Kind.Video || p === room.localParticipant) return;
        this.dropVideo(p.identity, pub.track as RemoteTrack | undefined);
        this.emit();
      })
      .on(RoomEvent.TrackUnmuted, (pub, p) => {
        if (pub.kind !== Track.Kind.Video || p === room.localParticipant || !pub.track) return;
        this.attachVideo(pub.track as RemoteTrack, pub as RemoteTrackPublication, p as RemoteParticipant);
        this.emit();
      })
      .on(RoomEvent.ActiveSpeakersChanged, (sp: Participant[]) => { this.speaking = new Set(sp.map(s => s.identity)); this.emit(); })
      .on(RoomEvent.ParticipantConnected, () => this.refreshPeople())
      .on(RoomEvent.ParticipantDisconnected, (p: RemoteParticipant) => { this.videos.get(p.identity)?.remove(); this.videos.delete(p.identity); this.refreshPeople(); })
      .on(RoomEvent.LocalTrackPublished, () => this.emit())
      .on(RoomEvent.Disconnected, () => { if (this.room === room) { this.room = null; this.key = ''; this.videos.clear(); av.inGameVoice(false); this.emit(); } });
    await room.connect(url, token);
    await room.startAudio().catch(() => {});
    this.refreshPeople();
    av.inGameVoice(true);
    // In a launcher party the party keeps the mic; the player still hears this room.
    await this.applyMic(opts.mic && !s.joinMuted && !(s.pushToTalk && !this.ownPushToTalk) && !av.partyHasMic);
    if (opts.cam && s.joinCamera) await this.setCamera(true);
  }

  /** A setting changed on the launcher: switch devices and options on the live call. */
  private async applySettings(now: AvSettings, before: AvSettings) {
    const room = this.room;
    if (room) {
      if (now.speakerId !== before.speakerId) await room.switchActiveDevice('audiooutput', now.speakerId || 'default').catch(() => {});
      if (now.camId !== before.camId && this.camOn) await room.switchActiveDevice('videoinput', now.camId || 'default').catch(() => {});
      const micChanged = now.micId !== before.micId || now.noiseSuppression !== before.noiseSuppression
        || now.echoCancellation !== before.echoCancellation || now.autoGainControl !== before.autoGainControl;
      const track = room.localParticipant.getTrackPublication(Track.Source.Microphone)?.audioTrack;
      if (micChanged && track) await track.restartTrack(micOptions(now)).catch(() => {});
      if (now.pushToTalk && !before.pushToTalk && !this.ownPushToTalk && this.micOn && !this.pttHeld) await this.setMic(false);
    }
    if (now.speakerVolume !== before.speakerVolume) this.reapply(); else this.emit();
  }

  async leave() {
    const r = this.room;
    this.room = null; this.key = ''; this.micOn = false; this.camOn = false; this.localVideo?.remove(); this.localVideo = null;
    this.videos.forEach(e => e.remove()); this.videos.clear(); this.speaking.clear(); this.people = [];
    this.audio.forEach(els => els.forEach(e => e.remove())); this.audio.clear();
    if (r) { av.inGameVoice(false); await r.disconnect(); }
    this.emit();
  }

  private refreshPeople() {
    const r = this.room;
    this.people = r ? [r.localParticipant, ...r.remoteParticipants.values()].map(p => ({ id: p.identity, name: p.name || p.identity })) : [];
    this.emit();
  }

  private attach(track: RemoteTrack, pub: RemoteTrackPublication, p: RemoteParticipant) {
    if (track.kind === Track.Kind.Audio) {
      const el = track.attach();
      el.style.display = 'none';
      document.body.appendChild(el);
      this.audio.set(p.identity, [...(this.audio.get(p.identity) ?? []), el]);
      this.applyVolume(p);
    } else if (track.kind === Track.Kind.Video && !pub.isMuted) {
      this.attachVideo(track, pub, p);
    }
    this.emit();
  }

  private attachVideo(track: RemoteTrack, pub: RemoteTrackPublication, p: RemoteParticipant) {
    // Seat cards are about 300 px wide, so the middle simulcast layer is plenty.
    pub.setVideoQuality(VideoQuality.MEDIUM);
    this.dropVideo(p.identity, track);
    const el = track.attach() as HTMLVideoElement;
    el.muted = true; el.playsInline = true; el.autoplay = true;
    el.width = 320; el.height = 240;
    videoHost().appendChild(el);
    this.videos.set(p.identity, el);
    void el.play().catch(() => {});
  }

  private dropVideo(identity: string, track?: RemoteTrack) {
    const old = this.videos.get(identity);
    if (!old) return;
    track?.detach(old);
    old.remove();
    this.videos.delete(identity);
  }

  private detach(track: RemoteTrack, p: RemoteParticipant) {
    track.detach().forEach(e => e.remove());
    if (track.kind === Track.Kind.Video) this.videos.delete(p.identity);
    this.emit();
  }

  private applyVolume(p: RemoteParticipant) {
    const off = this.blocked.has(p.identity) || this.mutedByMe.has(p.identity);
    p.setVolume(off ? 0 : av.get().speakerVolume / 100);
  }

  setMuted(identity: string, muted: boolean) { muted ? this.mutedByMe.add(identity) : this.mutedByMe.delete(identity); this.reapply(); }
  setBlocked(identity: string, b: boolean) { b ? this.blocked.add(identity) : this.blocked.delete(identity); this.reapply(); }
  reapply() { this.room?.remoteParticipants.forEach(p => this.applyVolume(p)); this.emit(); }

  /**
   * Turn the mic on or off (MIC buttons, hold-to-talk). While a launcher party has the mic, turning it on
   * here means "talk at this table": the launcher hands the mic over and the party listener above opens it.
   * Hold-to-talk (this game's own, or the launcher's talk key) talks in the party instead.
   */
  async setMic(on: boolean) {
    if (av.partyHasMic && this.room) {
      if (this.ownPushToTalk || this.launcherPushToTalk) av.partyTalk(on);
      else if (on) av.useTableVoice(true);
      this.emit();
      return;
    }
    await this.applyMic(on);
  }

  private async applyMic(on: boolean) {
    this.micOn = on;
    if (this.room) await this.room.localParticipant.setMicrophoneEnabled(on, micOptions(av.get())).catch(() => (this.micOn = false));
    this.emit();
  }

  async setCamera(on: boolean) {
    if (!this.room) return;
    try {
      const pub = await this.room.localParticipant.setCameraEnabled(on, { deviceId: av.get().camId || undefined });
      this.camOn = on;
      const t = pub?.videoTrack;
      // Always start from a fresh element: after off/on the camera has a new feed.
      if (this.localVideo) { t?.detach(this.localVideo); this.localVideo.remove(); }
      this.localVideo = on && t ? (t.attach() as HTMLVideoElement) : null;
      if (this.localVideo) {
        this.localVideo.muted = true; this.localVideo.playsInline = true;
        videoHost().appendChild(this.localVideo);
        void this.localVideo.play().catch(() => {});
      }
    } catch { this.camOn = false; this.localVideo?.remove(); this.localVideo = null; }
    this.emit();
  }

  isTalking(identity: string, self: boolean) {
    if (self) return this.micOn && this.speaking.has(identity);
    return this.speaking.has(identity) && !this.blocked.has(identity) && !this.mutedByMe.has(identity);
  }
}

export const voice = new Voice();
