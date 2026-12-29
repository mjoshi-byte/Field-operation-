// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { ReviewVideo } from './review-video';

it('changes playback up to 2× and reflects native player changes', () => {
  vi.stubGlobal('React', React);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    act(() => root.render(React.createElement(ReviewVideo, {id: 1, src: 'clip.mp4', label: 'Rig preview'})));
    const video = host.querySelector('video')!;
    const select = host.querySelector('select')!;
    expect(select.nextElementSibling?.getAttribute("aria-label")).toBe("Mute");
    expect(video.controls).toBe(false);
    act(() => { (select.nextElementSibling as HTMLButtonElement).click(); video.dispatchEvent(new Event("volumechange")); });
    expect(video.muted).toBe(true);
    expect(select.nextElementSibling?.getAttribute("aria-label")).toBe("Unmute");
    expect(select.value).toBe('1');
    for (const rate of [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2]) {
      act(() => {
        select.value = String(rate);
        select.dispatchEvent(new Event('change', {bubbles:true}));
      });
      expect(video.playbackRate).toBe(rate);
      expect(select.value).toBe(String(rate));
    }
    act(() => {
      video.playbackRate = 1;
      video.dispatchEvent(new Event('ratechange'));
    });
    expect(select.value).toBe('1');
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
