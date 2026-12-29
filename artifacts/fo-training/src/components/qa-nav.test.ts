import { expect, test, vi } from 'vitest';
import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { StaffShell } from './shell';
vi.mock('@/lib/session', () => ({ useSession: () => ({ user: { role: 'qa', name: 'QA Tester', city: 'Pune' } }) }));
vi.mock('wouter', () => ({ useLocation: () => ['/staff/rig-media', vi.fn()], Link: 'a' }));
vi.mock('./language-select', () => ({ LanguageSelect: () => null }));
vi.mock('@workspace/api-client-react', () => ({ getHealthCheckQueryKey: () => ['health'], useHealthCheck: () => ({}) }));
test('QA desktop and mobile menus only link to Rig media', () => {
  vi.stubGlobal("React", React);
  const markup = renderToStaticMarkup(createElement(StaffShell, {children:'Review queue'}));
  vi.unstubAllGlobals();
  expect(markup).toContain('<aside');
  expect(markup).toContain('QA Tester');
  expect(markup).toContain('Review queue');
  expect(markup.match(/href="[^"]+"/g)).toEqual(['href="/staff/rig-media"', 'href="/staff/rig-media"']);
  expect(markup).not.toContain('status-api');
});
