import { useEffect, useRef, useState } from "react";
import { Maximize, Minimize, Pause, Play, Volume2, VolumeX } from "lucide-react";

const speeds = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
const button = "grid size-11 shrink-0 place-items-center rounded hover:bg-white/15 focus-visible:ring-2";
function clock(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
}

export function ReviewVideo({ id, src, label }: { id: number; src: string; label: string }) {
  const frame = useRef<HTMLDivElement>(null);
  const player = useRef<HTMLVideoElement>(null);
  const [speed, setSpeed] = useState(1);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [full, setFull] = useState(false);
  const [error, setError] = useState(false);

  useEffect(() => {
    const sync = () => setFull(document.fullscreenElement === frame.current);
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);

  async function fullscreen() {
    const video = player.current as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null;
    try {
      if (full) await document.exitFullscreen();
      else if (document.fullscreenEnabled && frame.current) await frame.current.requestFullscreen();
      else video?.webkitEnterFullscreen?.();
    } catch {
      video?.webkitEnterFullscreen?.();
    }
  }

  function toggle() {
    const video = player.current;
    if (!video) return;
    if (video.paused) {
      setError(false);
      video.play().catch(e => { if (e.name !== "AbortError") setError(true); });
    } else video.pause();
  }

  return (
    <div ref={frame} className="flex flex-col overflow-hidden rounded-lg bg-black text-white fullscreen:rounded-none">
      <video ref={player} src={src} autoPlay playsInline aria-label={label}
        className="rig-review-video block min-h-0 w-full cursor-pointer object-contain"
        data-testid={`video-rig-${id}`} onClick={toggle} onError={() => setError(true)}
        onPlaying={() => { setPlaying(true); setError(false); }} onPause={() => setPlaying(false)}
        onTimeUpdate={e => setTime(e.currentTarget.currentTime)}
        onDurationChange={e => setDuration(Number.isFinite(e.currentTarget.duration) ? e.currentTarget.duration : 0)}
        onVolumeChange={e => setMuted(e.currentTarget.muted || !e.currentTarget.volume)}
        onRateChange={e => setSpeed(e.currentTarget.playbackRate)}
      />
      {error && <p role="alert" className="text-center text-sm">Could not play video. Refresh and try again.</p>}
      <div className="shrink-0 px-1 pb-1 sm:px-3">
        <div className="flex items-center text-xs tabular-nums sm:text-sm">
          <button type="button" className={button} aria-label={playing ? "Pause" : "Play"} onClick={toggle}>
            {playing ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" />}
          </button>
          <span className="mr-auto">{clock(time)} / {clock(duration)}</span>
          <select aria-label="Playback speed" title="Playback speed" className="h-11 w-[4.25rem] cursor-pointer rounded bg-black px-1 text-sm font-bold text-white hover:bg-zinc-800"
            value={speed} onChange={e => {
              const rate = Number(e.target.value);
              if (player.current) player.current.playbackRate = rate;
              setSpeed(rate);
            }}>
            {!speeds.includes(speed) && <option value={speed}>{speed}×</option>}
            {speeds.map(rate => <option key={rate} value={rate}>{rate}×</option>)}
          </select>
          <button type="button" className={button} aria-label={muted ? "Unmute" : "Mute"} onClick={() => {
            const video = player.current;
            if (!video) return;
            if (!video.volume) video.volume = 1;
            video.muted = !muted;
          }}>
            {muted ? <VolumeX size={18} /> : <Volume2 size={18} />}
          </button>
          <input type="range" aria-label="Volume" min="0" max="1" step="0.05" defaultValue="1"
            className="hidden h-8 w-20 cursor-pointer accent-white sm:block" onChange={e => {
              if (!player.current) return;
              player.current.volume = Number(e.target.value);
              player.current.muted = false;
            }} />
          <button type="button" className={button} aria-label={full ? "Exit fullscreen" : "Fullscreen"} onClick={fullscreen}>
            {full ? <Minimize size={17} /> : <Maximize size={17} />}
          </button>
        </div>
        <input type="range" aria-label="Seek" min="0" max={duration} step="0.1" value={time} disabled={!duration}
          aria-valuetext={clock(time)} className="block h-6 w-full cursor-pointer accent-white"
          onChange={e => {
            if (player.current) player.current.currentTime = Number(e.target.value);
            setTime(Number(e.target.value));
          }} />
      </div>
    </div>
  );
}
