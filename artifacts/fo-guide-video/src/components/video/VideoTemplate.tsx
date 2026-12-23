/// <reference lib="dom" />
/// <reference lib="dom.iterable" />
import {
  VideoCanvas,
  VideoPausedContext,
  useVideoPlayer,
  type VideoAspectRatio,
} from "@/lib/video";
import { AnimatePresence } from "framer-motion";
import { useEffect, useRef } from "react";
import { Welcome } from "./Welcome";
import { Access } from "./Access";
import { Tabs } from "./Tabs";
import { Home } from "./Home";
import { Timer } from "./Timer";
import { Updates } from "./Updates";
import { Quizzes } from "./Quizzes";
import { Library } from "./Library";
import { Rig } from "./Rig";
import { Upload } from "./Upload";
import { Review } from "./Review";
export const SCENE_DURATIONS = {
  Welcome: 3800,
  Access: 6550,
  Tabs: 6550,
  Home: 3850,
  Timer: 3800,
  Updates: 6550,
  Quizzes: 3850,
  Library: 5450,
  Rig: 5450,
  Upload: 9250,
  Review: 4900,
};
const scenes = {
  Welcome,
  Access,
  Tabs,
  Home,
  Timer,
  Updates,
  Quizzes,
  Library,
  Rig,
  Upload,
  Review,
};
const VIDEO_ASPECT_RATIO: VideoAspectRatio = "16:9";
const SCENE_START_SEC: Record<string, number> = {};
let total = 0;
for (const [key, ms] of Object.entries(SCENE_DURATIONS)) {
  SCENE_START_SEC[key] = total / 1000;
  total += ms;
}
export default function VideoTemplate({
  durations = SCENE_DURATIONS,
  loop = true,
  paused = false,
  muted = false,
  onSceneChange,
}: {
  durations?: Record<string, number>;
  loop?: boolean;
  paused?: boolean;
  muted?: boolean;
  onSceneChange?: (key: string) => void;
} = {}) {
  const { currentSceneKey } = useVideoPlayer({ durations, loop, paused });
  const base = currentSceneKey.replace(/_r[12]$/, "") as keyof typeof scenes;
  const Scene = scenes[base];
  const ref = useRef<HTMLAudioElement>(null),
    last = useRef("");
  useEffect(() => {
    onSceneChange?.(currentSceneKey);
  }, [currentSceneKey, onSceneChange]);
  useEffect(() => {
    const a = ref.current;
    if (!a) return;
    a.volume = 0.45;
    if (paused) {
      a.pause();
      return;
    }
    if (last.current !== currentSceneKey) {
      last.current = currentSceneKey;
      const target = SCENE_START_SEC[base] ?? 0;
      if (Math.abs(a.currentTime - target) > 0.18) a.currentTime = target;
    }
    a.play().catch(() => {});
  }, [currentSceneKey, base, muted, paused]);
  return (
    <VideoPausedContext.Provider value={paused}>
      <VideoCanvas
        aspectRatio={VIDEO_ASPECT_RATIO}
        style={{ backgroundColor: "#114850" }}
      >
        <AnimatePresence mode="sync">
          <Scene key={currentSceneKey} />
        </AnimatePresence>
        <div className="tape" />
        <audio
          ref={ref}
          src={`${import.meta.env.BASE_URL}audio/bg_music.mp3`}
          preload="auto"
          muted={muted}
          autoPlay
        />
      </VideoCanvas>
    </VideoPausedContext.Provider>
  );
}
