// Optional scene metadata for Replit workspace integrations. When the
// workspace's scene controls are enabled for this project, a viewer's click on
// a scene segment scopes their next chat request to that scene's source file.
// Fill one entry per SCENE_DURATIONS key in VideoTemplate.tsx only when a
// skill reference asks for it; otherwise leave the map empty. Scenes missing
// from the map still play and can be jumped to.
//
// Example:
//   export const SCENE_DETAILS: Record<string, SceneDetails> = {
//     open: { title: 'Intro', filePath: 'src/components/video/video_scenes/Scene1.tsx' },
//   };

export interface SceneDetails {
  title: string;
  filePath: string;
}

export const SCENE_DETAILS: Record<string, SceneDetails> = {
  title: { title: 'Title', filePath: 'src/components/video/video_scenes/Scene1.tsx' },
  open: { title: 'Find the tab', filePath: 'src/components/video/video_scenes/Scene2.tsx' },
  details: { title: 'Rig details', filePath: 'src/components/video/video_scenes/Scene3.tsx' },
  items: { title: 'The 10 items', filePath: 'src/components/video/video_scenes/Scene4.tsx' },
  upload: { title: 'Upload an item', filePath: 'src/components/video/video_scenes/Scene5.tsx' },
  review: { title: 'QA review', filePath: 'src/components/video/video_scenes/Scene6.tsx' },
  rigs: { title: 'More rigs', filePath: 'src/components/video/video_scenes/Scene7.tsx' },
  deadline: { title: '9 AM deadline', filePath: 'src/components/video/video_scenes/Scene8.tsx' },
  finish: { title: 'All sent', filePath: 'src/components/video/video_scenes/Scene9.tsx' },
};
