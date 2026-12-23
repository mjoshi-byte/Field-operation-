import { useCallback, useRef, useState, useEffect } from "react";
import {
  Play,
  Pause,
  Repeat,
  Volume2,
  VolumeX,
  ChevronUp,
  ChevronDown,
} from "lucide-react";
import VideoTemplate, { SCENE_DURATIONS } from "./VideoTemplate";
import { useSceneControls } from "./useSceneControls";
const SCENE_DETAILS: Record<string, { title: string; filePath: string }> = {
  Welcome: { title: "Welcome", filePath: "src/components/video/Welcome.tsx" },
  Access: { title: "Access", filePath: "src/components/video/Access.tsx" },
  Tabs: {
    title: "Tabs",
    filePath: "src/components/video/Tabs.tsx",
  },
  Home: { title: "Home", filePath: "src/components/video/Home.tsx" },
  Timer: {
    title: "Timer",
    filePath: "src/components/video/Timer.tsx",
  },
  Updates: { title: "Updates", filePath: "src/components/video/Updates.tsx" },
  Quizzes: { title: "Quizzes", filePath: "src/components/video/Quizzes.tsx" },
  Library: { title: "Library", filePath: "src/components/video/Library.tsx" },
  Rig: { title: "Rig", filePath: "src/components/video/Rig.tsx" },
  Upload: { title: "Upload", filePath: "src/components/video/Upload.tsx" },
  Review: { title: "Review", filePath: "src/components/video/Review.tsx" },
};

function announceSceneSelection(index: number, sceneKeys: string[]) {
  const key = sceneKeys[index];
  const details = SCENE_DETAILS[key];
  // The workspace rejects selections without a source locator.
  if (!details?.filePath) return;
  window.parent.postMessage(
    {
      type: "REPLIT_VIDEO_SCENE_SELECTED",
      payload: {
        sceneIndex: index,
        sceneCount: sceneKeys.length,
        sceneTitle: details.title || key,
        filePath: details.filePath,
        lineNumber: 1,
      },
    },
    "*",
  );
}

export default function VideoWithControls() {
  const isIframed = typeof window !== "undefined" && window.self !== window.top;

  const {
    sceneKeys,
    activeIndex,
    locked,
    paused,
    mountKey,
    tick,
    durations,
    activeDuration,
    activeStartTime,
    totalDuration,
    onSceneChange,
    jumpTo,
    toggleLock,
    togglePause,
  } = useSceneControls(SCENE_DURATIONS);

  const handleJumpTo = useCallback(
    (index: number) => {
      jumpTo(index);
      announceSceneSelection(index, sceneKeys);
    },
    [jumpTo, sceneKeys],
  );
  // Freeze in-flight DOM animations: CSS animations/transitions and WAAPI,
  // which covers framer-motion's transform/opacity tweens. Resume only the
  // ones this effect paused so finished animations don't restart.
  useEffect(() => {
    if (!paused) return;
    const frozen = document
      .getAnimations()
      .filter((animation) => animation.playState === "running");
    frozen.forEach((animation) => animation.pause());
    return () => frozen.forEach((animation) => animation.play());
  }, [paused]);
  const [muted, setMuted] = useState(false);
  const sensorRef = useRef<HTMLDivElement | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [hovering, setHovering] = useState(false);
  const [tapPinned, setTapPinned] = useState(false);

  const handlePointerEnter = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.pointerType === "mouse") setHovering(true);
    },
    [],
  );
  const handlePointerLeave = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.pointerType === "mouse") setHovering(false);
    },
    [],
  );
  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.pointerType === "mouse") return;
      if (collapsed) setTapPinned(true);
    },
    [collapsed],
  );
  const handleToggleCollapsed = useCallback(() => {
    setCollapsed((c) => {
      // Clear any stale hover/tap-pin state so the chevron click wins.
      if (!c) {
        setHovering(false);
        setTapPinned(false);
      }
      return !c;
    });
  }, []);

  // Clear tapPinned when the user taps outside the sensor.
  useEffect(() => {
    if (!(collapsed && tapPinned)) return;
    const onDocPointerDown = (e: PointerEvent) => {
      if (e.pointerType === "mouse") return;
      const sensor = sensorRef.current;
      if (sensor && !sensor.contains(e.target as Node)) setTapPinned(false);
    };
    document.addEventListener("pointerdown", onDocPointerDown);
    return () => document.removeEventListener("pointerdown", onDocPointerDown);
  }, [collapsed, tapPinned]);

  const barVisible = !collapsed || hovering || tapPinned;
  // Export path: no props, preserves recording markers
  if (!isIframed) return <VideoTemplate />;

  return (
    <div className="relative w-full h-screen">
      <VideoTemplate
        key={mountKey}
        durations={durations}
        loop
        paused={paused}
        muted={muted}
        onSceneChange={onSceneChange}
      />
      <div
        ref={sensorRef}
        className="absolute bottom-0 left-0 right-0 z-50 flex flex-col justify-end"
        style={{ height: "25%" }}
        onPointerEnter={handlePointerEnter}
        onPointerLeave={handlePointerLeave}
        onPointerDown={handlePointerDown}
      >
        <div className="flex-1 w-full" aria-hidden="true" />
        <ControlBar
          muted={muted}
          toggleMute={() => setMuted((v) => !v)}
          visible={barVisible}
          collapsed={collapsed}
          locked={locked}
          paused={paused}
          sceneKeys={sceneKeys}
          activeIndex={activeIndex}
          activeDuration={activeDuration}
          activeStartTime={activeStartTime}
          totalDuration={totalDuration}
          tick={tick}
          onTogglePause={togglePause}
          onToggleLock={toggleLock}
          onJumpTo={handleJumpTo}
          onToggleCollapsed={handleToggleCollapsed}
        />
      </div>
    </div>
  );
}
const PROGRESS_TICK_MS = 60;

interface ControlBarProps {
  visible: boolean;
  collapsed: boolean;
  locked: boolean;
  paused: boolean;
  sceneKeys: string[];
  activeIndex: number;
  activeDuration: number;
  activeStartTime: number;
  totalDuration: number;
  tick: number;
  muted: boolean;
  toggleMute: () => void;
  onTogglePause: () => void;
  onToggleLock: () => void;
  onJumpTo: (index: number) => void;
  onToggleCollapsed: () => void;
}

function ControlBar({
  visible,
  collapsed,
  locked,
  paused,
  sceneKeys,
  activeIndex,
  activeDuration,
  muted,
  toggleMute,
  activeStartTime,
  totalDuration,
  tick,
  onTogglePause,
  onToggleLock,
  onJumpTo,
  onToggleCollapsed,
}: ControlBarProps) {
  return (
    <div
      className={`flex items-center gap-1 md:gap-3 bg-black/50 backdrop-blur-sm px-1 md:px-5 py-2 transition-all duration-200 ease-out ${
        visible
          ? "translate-y-0 opacity-100 pointer-events-auto"
          : "translate-y-full opacity-0 pointer-events-none"
      }`}
      aria-hidden={!visible}
    >
      <button
        onClick={onTogglePause}
        className="w-8 h-10 md:w-14 md:h-14 flex items-center justify-center text-white/60 hover:text-white hover:bg-white/10 transition-colors rounded-lg shrink-0"
        title={paused ? "Play" : "Pause"}
        aria-label={paused ? "Play" : "Pause"}
      >
        {paused ? <Play className="w-8 h-8" /> : <Pause className="w-8 h-8" />}
      </button>
      <button
        onClick={onToggleLock}
        className={`w-8 h-10 md:w-14 md:h-14 flex items-center justify-center transition-colors rounded-lg shrink-0 ${
          locked
            ? "text-white bg-white/15 hover:bg-white/25"
            : "text-white/60 hover:text-white hover:bg-white/10"
        }`}
        title={locked ? "Loop current scene: on" : "Loop current scene: off"}
        aria-label={
          locked ? "Loop current scene: on" : "Loop current scene: off"
        }
        aria-pressed={locked}
      >
        <Repeat className="w-8 h-8" />
      </button>

      <button
        onClick={toggleMute}
        className="w-8 h-10 md:w-14 md:h-14 flex justify-center items-center text-white/80"
        aria-label={muted ? "Unmute" : "Mute"}
      >
        {muted ? <VolumeX size={32} /> : <Volume2 size={32} />}
      </button>
      <div className="w-px self-stretch bg-white/15" aria-hidden="true" />

      <PlaybackStatus
        sceneKeys={sceneKeys}
        activeIndex={activeIndex}
        activeDuration={activeDuration}
        activeStartTime={activeStartTime}
        totalDuration={totalDuration}
        tick={tick}
        paused={paused}
        onJumpTo={onJumpTo}
      />

      <button
        onClick={onToggleCollapsed}
        className="w-8 h-10 md:w-14 md:h-14 flex items-center justify-center text-white/60 hover:text-white hover:bg-white/10 transition-colors rounded-lg shrink-0"
        title={collapsed ? "Show controls" : "Hide controls"}
        aria-label={collapsed ? "Show controls" : "Hide controls"}
        aria-expanded={!collapsed}
      >
        {collapsed ? (
          <ChevronUp className="w-10 h-10" />
        ) : (
          <ChevronDown className="w-10 h-10" />
        )}
      </button>
    </div>
  );
}
function PlaybackStatus({
  sceneKeys,
  activeIndex,
  activeDuration,
  activeStartTime,
  totalDuration,
  tick,
  paused,
  onJumpTo,
}: {
  sceneKeys: string[];
  activeIndex: number;
  activeDuration: number;
  activeStartTime: number;
  totalDuration: number;
  tick: number;
  paused: boolean;
  onJumpTo: (index: number) => void;
}) {
  const [elapsed, setElapsed] = useState(0);
  // Elapsed time accumulated before the current run of the interval, so the
  // timer resumes where it froze instead of restarting the scene at 0.
  const elapsedBaseRef = useRef(0);

  useEffect(() => {
    setElapsed(0);
    elapsedBaseRef.current = 0;
  }, [tick]);

  useEffect(() => {
    if (paused) return;
    const start = performance.now();
    const id = window.setInterval(() => {
      setElapsed(elapsedBaseRef.current + (performance.now() - start));
    }, PROGRESS_TICK_MS);
    return () => {
      window.clearInterval(id);
      elapsedBaseRef.current += performance.now() - start;
    };
  }, [tick, paused]);

  const progress =
    activeDuration > 0 ? Math.min(1, elapsed / activeDuration) : 0;
  const totalElapsed = Math.min(
    totalDuration,
    activeStartTime + Math.min(elapsed, activeDuration),
  );

  return (
    <>
      <div className="flex-1 flex items-center gap-0.5 md:gap-1.5">
        {sceneKeys.map((key, i) => {
          const isActive = i === activeIndex;
          const fill = isActive ? progress * 100 : 0;
          return (
            <button
              key={key}
              onClick={() => onJumpTo(i)}
              className="flex-1 h-3 bg-white/20 rounded-full overflow-hidden cursor-pointer hover:h-4 hover:bg-white/25 transition-all relative min-h-[12px]"
              aria-label={`Jump to scene ${i + 1}`}
              aria-current={isActive ? "true" : undefined}
            >
              <div
                className="absolute inset-y-0 left-0 bg-white/90 rounded-full transition-[width] duration-100"
                style={{ width: `${fill}%` }}
              />
            </button>
          );
        })}
      </div>

      <div className="text-xs md:text-xl text-white/60 font-mono tabular-nums shrink-0">
        {activeIndex + 1}/{sceneKeys.length}
      </div>

      <div
        className="min-w-[11ch] text-right text-xs md:text-xl text-white/80 font-mono tabular-nums shrink-0"
        role="timer"
        aria-label={`Playback time ${formatPlaybackTime(totalElapsed)} of ${formatPlaybackTime(totalDuration)}`}
      >
        {formatPlaybackTime(totalElapsed)} / {formatPlaybackTime(totalDuration)}
      </div>
    </>
  );
}

function formatPlaybackTime(durationMs: number): string {
  const totalSeconds = Math.max(0, Math.floor(durationMs / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}
