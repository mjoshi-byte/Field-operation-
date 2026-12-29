// @vitest-environment jsdom
import React, { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { getGetQuizQueryKey, getGetQuizStatusQueryKey, type Quiz } from '@workspace/api-client-react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { QuizDetail } from './quiz-detail';
import { QuizRunner } from './quiz-runner';

vi.mock('@/lib/session', () => ({
  useSession: () => ({ userId: 7, user: { role: 'fo' } }), useRefreshAll: () => vi.fn(),
}));
vi.mock('wouter', () => ({ Link: 'a' }));
const quiz: Quiz = {
  id: 3, title: 'Safety', kind: 'standalone', passMark: 70, allowRetake: true,
  createdAt: '2026-01-01T00:00:00Z', questions: [{ question: 'Ready?', options: ['Yes', 'No'] }],
};
const host = document.createElement('div');
let root: ReturnType<typeof createRoot>;
let client: QueryClient;
const button = (id: string) => host.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`)!;
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
function mount(view: React.ReactElement) {
  client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData([...getGetQuizStatusQueryKey(3), 'reader', 7, false], { ...quiz, supervisors: false, passed: false, attemptCount: 2 });
  client.setQueryData([...getGetQuizQueryKey(3), 'reader', 7, false], quiz);
  root = createRoot(host);
  act(() => root.render(h(QueryClientProvider, { client }, view)));
}
function close() {
  act(() => root.unmount());
  client.clear();
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-04-01T12:03:00Z'));
  vi.stubGlobal('React', React);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('fetch', vi.fn(async () => Response.json([
    { quizId: 4, passed: false, createdAt: '2026-04-01T12:03:00Z', retakeWaitMs: 300_000 },
    { quizId: 3, passed: false, createdAt: '2026-04-01T11:00:00Z', retakeWaitMs: 0 },
    { quizId: 3, passed: false, createdAt: '2026-04-01T12:00:00Z', retakeWaitMs: 120_000 - performance.now() },
  ])));
});
afterEach(() => { close(); vi.useRealTimers(); vi.unstubAllGlobals(); });

test('a 429 after another tab fails reloads history and keeps the selected answer through expiry', async () => {
  const previous = { quizId: 3, passed: false, createdAt: '2026-04-01T11:55:00Z', retakeWaitMs: 0 };
  const otherTab = { ...previous, createdAt: '2026-04-01T12:02:00Z' };
  vi.mocked(fetch)
    .mockResolvedValueOnce(Response.json([previous]))
    .mockResolvedValueOnce(Response.json({ error: 'Please wait before submitting another attempt.' }, { status: 429 }))
    .mockImplementationOnce(async () => Response.json([previous, { ...otherTab, retakeWaitMs: 240_000 - performance.now() }]));

  mount(h(QuizRunner, { quiz, userId: 7, retrying: true }));
  await advance(10);
  act(() => button('option-0-1').click());
  const submit = () => button('button-submit-quiz');
  expect(submit().disabled).toBe(false);
  act(() => submit().click());
  await advance(10);
  expect(fetch).toHaveBeenCalledTimes(3);
  const [initial, submission, reload] = vi.mocked(fetch).mock.calls;
  expect(initial[0]).toContain('/users/7/attempts');
  expect(submission[1]?.method).toBe('POST');
  expect(reload[0]).toBe(initial[0]);
  await advance(10);

  const expectSelection = () => {
    expect(button('option-0-1').classList.contains('bg-accent')).toBe(true);
    expect(submit().textContent).toContain('1/1');
  };
  expect(host.querySelector('[role="timer"]')?.textContent).toContain('4:00');
  expect(submit().disabled).toBe(true);
  expectSelection();
  await advance(Date.parse('2026-04-01T12:07:00Z') - Date.now() - 1);
  expect(host.textContent).toContain('0:01');
  expect(submit().disabled).toBe(true);
  expectSelection();
  await advance(1);
  expect(host.textContent).toContain('submit again now');
  expect(submit().disabled).toBe(false);
  expectSelection();
});

test('after a 429, failed history blocks Submit and Retry preserves the answer while rechecking', async () => {
  const recent = { quizId: 3, passed: false, createdAt: '2026-04-01T12:02:00Z' };
  vi.mocked(fetch)
    .mockResolvedValueOnce(Response.json([]))
    .mockResolvedValueOnce(Response.json({ error: 'Please wait' }, { status: 429 }))
    .mockResolvedValueOnce(Response.json({ error: 'History unavailable' }, { status: 503 }))
    .mockImplementationOnce(() => new Promise(resolve =>
      setTimeout(() => resolve(Response.json([{ ...recent, retakeWaitMs: 240_000 - performance.now() }])), 100)));

  mount(h(QuizRunner, { quiz, userId: 7, retrying: true }));
  await advance(10);
  act(() => button('option-0-1').click());
  const submit = () => button('button-submit-quiz');
  const expectBlockedWithAnswer = () => {
    expect(submit().disabled).toBe(true);
    expect(button('option-0-1').classList.contains('bg-accent')).toBe(true);
    expect(submit().textContent).toContain('1/1');
  };
  expect(submit().disabled).toBe(false);
  act(() => submit().click());
  await advance(10);
  await advance(10);
  expect(fetch).toHaveBeenCalledTimes(3);
  const [initial, submission, reload] = vi.mocked(fetch).mock.calls;
  expect(initial[0]).toContain('/users/7/attempts');
  expect(submission[1]?.method).toBe('POST');
  expect(reload[0]).toBe(initial[0]);
  expect(button('state-error').textContent).toContain('History unavailable');
  expectBlockedWithAnswer();

  act(() => button('button-retry').click());
  await advance(10);
  expect(fetch).toHaveBeenCalledTimes(4);
  expect(vi.mocked(fetch).mock.calls[3][0]).toBe(initial[0]);
  expect(host.textContent).toContain('Checking when you can submit again');
  expectBlockedWithAnswer();

  await advance(100);
  expect(host.querySelector('[data-testid="state-error"]')).toBeNull();
  expect(host.querySelector('[role="timer"]')?.textContent).toContain('4:00');
  expectBlockedWithAnswer();
  await advance(Date.parse('2026-04-01T12:07:00Z') - Date.now());
  expect(submit().disabled).toBe(false);
  expect(button('option-0-1').classList.contains('bg-accent')).toBe(true);
  expect(fetch).toHaveBeenCalledTimes(4);
});


test.each([-8, 0, 8])('reload uses the latest matching failure and unlocks exactly at expiry with %i minutes of clock skew', async (skew) => {
  vi.setSystemTime(Date.now() + skew * 60_000);
  const view = h(QuizDetail, { id: 3, supervisor: false });
  mount(view);
  await advance(10);
  expect(host.textContent).toContain('2:00');
  close();
  await advance(60_000);
  mount(view);
  act(() => button('option-0-0').click());
  expect(button('button-submit-quiz').disabled).toBe(true);
  await advance(10);
  expect(host.textContent).toContain('1:00');
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(vi.mocked(fetch).mock.calls[1][0]).toContain('/users/7/attempts');
  await advance(59_979);
  expect(host.textContent).toContain('0:01');
  expect(button('button-submit-quiz').disabled).toBe(true);
  await advance(1);
  expect(host.textContent).toContain('submit again now');
  expect(button('button-submit-quiz').disabled).toBe(false);
});

test('returning from phone sleep clears the paused countdown without losing the answer', async () => {
  mount(h(QuizRunner, { quiz, userId: 7, retrying: true }));
  await advance(10);
  act(() => button('option-0-0').click());
  const timer = () => host.querySelector('[role="timer"]');
  const submit = () => button('button-submit-quiz');
  expect(timer()?.textContent).toContain('2:00');
  expect(submit().disabled).toBe(true);

  const visibility = vi.spyOn(document, 'visibilityState', 'get');
  const changeVisibility = (state: DocumentVisibilityState) => {
    visibility.mockReturnValue(state);
    act(() => { document.dispatchEvent(new Event('visibilitychange', { bubbles: true })); });
  };
  try {
    changeVisibility('hidden');
    // Move only the wall clock: no countdown ticks or performance.now() progress.
    const pausedAt = performance.now();
    vi.setSystemTime(Date.now() + 180_000);
    expect(performance.now()).toBe(pausedAt);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(timer()?.textContent).toContain('2:00');
    vi.mocked(fetch).mockResolvedValueOnce(Response.json([
      { quizId: 3, passed: false, createdAt: '2026-04-01T12:00:00Z', retakeWaitMs: 0 },
    ]));
    changeVisibility('visible');
    await advance(10);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(vi.mocked(fetch).mock.calls[1][0]).toContain('/users/7/attempts');
    expect(timer()).toBeNull();
    expect(host.textContent).toContain('submit again now');
    expect(button('option-0-0').classList.contains('bg-accent')).toBe(true);
    expect(submit().disabled).toBe(false);
  } finally {
    visibility.mockRestore();
  }
});

test('a final OJT quiz never uses historical attempts for the countdown', () => {
  mount(h(QuizRunner, { quiz: { ...quiz, kind: 'ojt_final' }, userId: 7, retrying: true }));
  act(() => button('option-0-0').click());
  expect(fetch).not.toHaveBeenCalled();
  expect(host.textContent).not.toContain('submit again');
  expect(button('button-submit-quiz').disabled).toBe(false);
});
