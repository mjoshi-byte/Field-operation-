import { useEffect, useRef, useState } from "react";
import { Video } from "lucide-react";

// Encode while recording rather than asking the phone to transcode a large file later.
function preferredFormat() {
  if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === "undefined" || !MediaRecorder.isTypeSupported) return;
  return ["video/mp4;codecs=avc1.42E01F,mp4a.40.2", "video/webm;codecs=vp8,opus", "video/mp4"]
    .find(type => MediaRecorder.isTypeSupported(type));
}

export function FastRecord({ limit, onChoose }: { limit: number; onChoose: (file: File) => void }) {
  const [phase, setPhase] = useState<"idle" | "opening" | "ready" | "recording" | "saving">("idle");
  const [error, setError] = useState("");
  const [seconds, setSeconds] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const session = useRef(0);
  const format = preferredFormat();

  function release() {
    session.current++;
    const current = recorder.current;
    recorder.current = null;
    if (current?.state === "recording") current.stop();
    current?.stream.getTracks().forEach(track => track.stop());
    if (video.current) video.current.srcObject = null;
  }
  useEffect(() => release, []);
  useEffect(() => {
    if (phase !== "recording") return;
    const timer = window.setInterval(() => setSeconds(s => s + 1), 1000);
    return () => window.clearInterval(timer);
  }, [phase]);

  function close(message = "") {
    release();
    dialog.current?.close();
    setError(message);
    setPhase("idle");
  }

  async function open() {
    if (!format) return;
    const id = ++session.current;
    setError("");
    setPhase("opening");
    let stream: MediaStream | undefined;
    try {
      dialog.current!.showModal();
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 24, max: 30 } },
        audio: true,
      });
      if (session.current !== id) { stream.getTracks().forEach(track => track.stop()); return; }
      const capture = new MediaRecorder(stream, { mimeType: format, videoBitsPerSecond: 2400000, audioBitsPerSecond: 96000 });
      recorder.current = capture;
      video.current!.srcObject = stream;
      const chunks: Blob[] = [];
      let size = 0;
      capture.ondataavailable = ({ data }) => {
        if (session.current !== id || !data.size) return;
        size += data.size;
        if (size > limit) { close("Recording reached the size limit. Record a shorter video."); return; }
        chunks.push(data);
        if (size >= limit * 0.99 && capture.state === "recording") stop();
      };
      capture.onerror = () => {
        if (session.current === id) close("Recording failed. Try the regular Record option.");
      };
      capture.onstop = () => {
        if (session.current !== id) return;
        if (!size) { close("No video captured. Please record again."); return; }
        const type = format.split(";")[0];
        const file = new File(chunks, `rig-${Date.now()}.${type.split("/")[1]}`, { type });
        close();
        onChoose(file);
      };
      setPhase("ready");
    } catch {
      stream?.getTracks().forEach(track => track.stop());
      if (session.current === id) close("Could not open the camera and microphone. Allow access or use Record or From phone.");
    }
  }

  function start() {
    try {
      recorder.current!.start(1000);
      setSeconds(0);
      setPhase("recording");
    } catch { close("Cannot start recording. Try the regular Record option."); }
  }
  function stop() {
    setPhase("saving");
    if (recorder.current?.state === "recording") recorder.current.stop();
  }
  if (!format) return null;
  const action = "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-[#1d5c54] px-4 text-sm font-bold text-white";
  return <div className="mt-3">
    <button type="button" className={action} onClick={open}><Video size={16} /> Fast record</button>
    <p className="mt-1 text-xs text-[#5b6f6c]">Targets 720p with sound for smaller uploads. Not saved to your gallery.</p>
    {error && <p role="alert" className="mt-2 text-sm text-destructive">{error}</p>}
    <dialog ref={dialog} aria-label="Fast record" className="m-auto w-[94vw] max-w-lg rounded-xl bg-white p-3 backdrop:bg-black/70"
      onCancel={event => { event.preventDefault(); if (phase === "opening" || phase === "ready") close(); }}>
      <video ref={video} autoPlay muted playsInline className="max-h-[60dvh] w-full rounded-lg bg-black" />
      <div className="mt-3 flex flex-wrap items-center justify-center gap-3">
        {phase === "opening" && <span>Opening camera…</span>}
        {phase === "ready" && <button type="button" className={action} onClick={start}>Start recording</button>}
        {(phase === "ready" || phase === "opening") && <button type="button" className="min-h-11 px-3" onClick={() => close()}>Cancel</button>}
        {phase === "recording" && <><span className="font-bold text-red-700">Recording {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}</span><button type="button" className={action} onClick={stop}>Stop recording</button></>}
        {phase === "saving" && <span>Preparing video…</span>}
      </div>
    </dialog>
  </div>;
}
