// @vitest-environment jsdom
import { QuizDetail } from '@/components/quiz-detail';
import { getGetQuizQueryKey, getGetQuizStatusQueryKey } from '@workspace/api-client-react';
import { createRoot } from 'react-dom/client';
import React, { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { getListLibraryItemsQueryKey, getGetUserUpdateQueryKey, getListUpdatesQueryKey } from '@workspace/api-client-react';
import { afterEach, beforeEach, expect, onTestFinished, test, vi } from 'vitest';
import { FoUpdateDetail, LibraryDetail } from './more';

const session = { userId: 7, user: { id: 7, role: 'fo', language: 'hi' } };
vi.mock('@/lib/session', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/session')>(),
  useSession: () => session,
}));
vi.mock('wouter', () => ({Link: 'a'}));
vi.mock('@/components/pdf-scroller', () => ({PdfScroller: () => null}));
const client = new QueryClient();
const item = {id:3, title:'Guide', topic:'Safety', folder:'A/B', body:'English', contentType:'document', updatedAt:'2026-01-01',
  versions:[{language:'hi', title:'Hindi', body:'Translated guide', contentType:'document'}]};
const post = {...item, publishedAt:'2026-01-01', publishedByName:'Staff', userStatus:'opened'};
function render(component: typeof LibraryDetail, id: number) {
  return renderToStaticMarkup(h(QueryClientProvider, {client}, h(component,{id})));
}
beforeEach(() => {
  vi.stubGlobal('React', React);
  vi.stubGlobal('localStorage', {getItem: () => null});
  session.user.role = 'fo';
});
afterEach(() => { client.clear(); vi.unstubAllGlobals(); });

test('deep link expands only the selected nested item with the reading gate and language options', () => {
  client.setQueryData([...getListLibraryItemsQueryKey(),'reader',7,'fo',3],[{...item,id:2,title:'Other item'},item]);
  const html = render(LibraryDetail,3);
  expect(html).toContain('Safety / A/B');
  expect(html).toContain('Translated guide');
  expect(html).toContain('toggle-library-language-3');
  expect(html).toContain('Read to the end to unlock Acknowledge');
  expect(html).not.toContain('Other item');
});
test('a missing item does not fall back to a different document', () => {
  client.setQueryData([...getListLibraryItemsQueryKey(),'reader',7,'fo',4],[item]);
  const html = render(LibraryDetail,4);
  expect(html).toContain('Item unavailable');
  expect(html).not.toContain('Guide');
});
test('FO can acknowledge an opened update; staff see only a preview', () => {
  client.setQueryData(getGetUserUpdateQueryKey(7,3),post);
  const html = render(FoUpdateDetail,3);
  expect(html).toContain('button-acknowledge');
  expect(html).toContain('Translated guide');
  session.user.role = 'trainer';
  client.setQueryData([...getListUpdatesQueryKey(),'preview',7,3],[post]);
  const preview = render(FoUpdateDetail,3);
  expect(preview).toContain('Translated guide');
  expect(preview).not.toContain('button-acknowledge');
});

test.each([false,true])('shared quiz checks account, assignment and completion (supervisor: %s)', supervisor => {
  const detail = {...item,kind:'standalone',audience:{supervisors:supervisor},passMark:70,versions:[],questions:[{question:'Private question',options:['A','B']}]};
  const key = [...getGetQuizStatusQueryKey(3),'reader',7,supervisor];
  const status = {id:3,title:item.title,kind:'standalone',supervisors:supervisor,passMark:70,allowRetake:true,attemptCount:0,passed:false};
  const view = () => renderToStaticMarkup(h(QueryClientProvider,{client},h(QuizDetail,{id:3,supervisor})));
  client.setQueryData([...getGetQuizQueryKey(3),'reader',7,supervisor],detail);
  client.setQueryData(key,status);
  session.user.role = supervisor ? 'fo' : 'supervisor';
  expect(view()).toContain('Quiz unavailable');
  session.user.role = supervisor ? 'supervisor' : 'fo';
  expect(view()).toContain('Private question');
  client.setQueryData(key,{...status,passed:true,bestScore:90});
  expect(view()).toContain('Already passed');
  expect(view()).not.toContain('Private question');
  client.setQueryData(key,{...status,attemptCount:1,allowRetake:false});
  expect(view()).toContain('retakes are not allowed');
  expect(view()).not.toContain('Private question');
  for (const mismatch of [{kind:'update'},{kind:'ojt_final'},{id:4},{supervisors:!supervisor}]) {
    client.setQueryData(key,{...status,...mismatch});
    expect(view()).toContain('Quiz unavailable');
  }
});

const questionsUrl = '/api/quizzes/3';
const statusUrl = `${questionsUrl}/status`;
function mountQuiz({passed = false, failOnceAt, code}: {passed?: boolean; failOnceAt?: string; code?: number}) {
  const status = {id:3,title:'Safety',kind:'standalone',supervisors:false,passMark:70,allowRetake:true,attemptCount:passed ? 1 : 0,passed,bestScore:passed ? 90 : null};
  const requests: string[] = [];
  vi.stubGlobal('fetch', async (url: string) => {
    requests.push(url);
    if (url === failOnceAt) {
      failOnceAt = undefined;
      if (code) return Response.json({error:'Unavailable'}, {status:code});
      throw new TypeError('Failed to fetch');
    }
    return Response.json(url === statusUrl ? status :
      {...status,questions:[{question:'Private question',options:['A','B']}]});
  });
  const host = document.createElement('div');
  const root = createRoot(host);
  onTestFinished(() => root.unmount());
  root.render(h(QueryClientProvider,{client},h(QuizDetail,{id:3,supervisor:false})));
  const retry = () => host.querySelector<HTMLButtonElement>('[data-testid="button-retry"]');
  return {host, requests, retry};
}

test.each([false,true])('opening a shared quiz requests only its status and any needed questions (passed: %s)', async passed => {
  const {host, requests} = mountQuiz({passed});
  await vi.waitFor(() => expect(host.textContent).toContain(passed ? 'Best score: 90%' : 'Private question'));
  expect(requests).toEqual(passed ? [statusUrl] : [statusUrl, questionsUrl]);
});

for (const failOnceAt of [statusUrl, questionsUrl]) {
  const initial = failOnceAt === statusUrl ? [statusUrl] : [statusUrl, questionsUrl];

  test(`Try again recovers a dropped connection at ${failOnceAt}`, async () => {
    const {host, requests, retry} = mountQuiz({failOnceAt});
    await vi.waitFor(() => expect(retry()?.textContent).toContain('Try again'));
    expect(host.textContent).not.toContain('Private question');
    expect(requests).toEqual(initial);
    retry()!.click();
    await vi.waitFor(() => expect(host.textContent).toContain('Private question'));
    expect(retry()).toBeNull();
    expect(requests).toEqual([statusUrl, failOnceAt, questionsUrl]);
  });

  test.each([403, 404])(`shared quiz is unavailable without retry for ${failOnceAt} returning %i`, async code => {
    const {host, requests, retry} = mountQuiz({failOnceAt, code});
    await vi.waitFor(() => expect(host.textContent).toContain('Quiz unavailable'));
    expect(retry()).toBeNull();
    expect(host.textContent).not.toContain('Private question');
    expect(requests).toEqual(initial);
  });
}

test.each([
  { passed:false, attemptCount:0 },
  { passed:false, attemptCount:1 },
  { passed:true, attemptCount:1 },
])('shared quiz checks wait time only for retakes (passed: $passed, attempts: $attemptCount)', async ({passed,attemptCount}) => {
  const status = {id:3,title:'Safety',kind:'standalone',supervisors:false,passMark:70,allowRetake:true,attemptCount,passed,bestScore:passed ? 90 : attemptCount ? 40 : null};
  const fetch = vi.fn(async (url: string) => Response.json(url.endsWith('/status') ? status :
    url.endsWith('/attempts') ? [{quizId:3,passed:false,retakeWaitMs:120000}] :
    {...status,questions:[{question:'Private question',options:['A','B']}]}));
  vi.stubGlobal('fetch',fetch);
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    root.render(h(QueryClientProvider,{client},h(QuizDetail,{id:3,supervisor:false})));
    await vi.waitFor(() => expect(host.textContent).toContain(passed ? 'Best score: 90%' : 'Private question'));
    const expected = ['/api/quizzes/3/status'];
    if (!passed) expected.push('/api/quizzes/3');
    if (!passed && attemptCount) {
      expected.push('/api/users/7/attempts');
      await vi.waitFor(() => expect(host.textContent).toContain('You can submit again in'));
    }
    await vi.waitFor(() => expect(fetch.mock.calls.map(([url]) => url)).toEqual(expected));
  } finally {
    root.unmount();
  }
});

test.each([true, false])('shared quiz keeps the detailed result through refresh until reopened (passed: %s)', async passed => {
  const status = {id: 3, title: 'Safety', kind: 'standalone', supervisors: false, passMark: 70,
    allowRetake: passed, attemptCount: 0, passed: false};
  const question = {question: 'Which protects your head?', options: ['Helmet', 'Gloves']};
  const score = passed ? 100 : 0;
  const completed = passed ? 'Already passed' : 'retakes are not allowed';
  const feedback = passed ? 'Every answer correct' : 'Correct: Helmet';
  let submitted = false;
  let finishRefresh!: () => void;
  const refreshing = new Promise<void>(resolve => { finishRefresh = resolve; });
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/quizzes/3/attempts' && init?.method === 'POST') {
      submitted = true;
      return Response.json({passed, score, passMark: 70, correctCount: passed ? 1 : 0, total: 1,
        wrong: passed ? [] : [{...question, questionIndex: 0, selectedIndex: 1, correctIndex: 0}]});
    }
    if (url === '/api/quizzes/3/status') {
      if (!submitted) return Response.json(status);
      await refreshing;
      // A changed title proves React rendered the refreshed status, not just the mutation.
      return Response.json({...status, title: 'Updated safety quiz', passed, attemptCount: 1, bestScore: score});
    }
    if (url === '/api/quizzes/3') return Response.json({...status, questions: [question]});
    throw new Error(`Unexpected request: ${url}`);
  });
  vi.stubGlobal('fetch', fetch);
  vi.stubGlobal('scrollTo', vi.fn());
  const host = document.createElement('div');
  const root = createRoot(host);
  const open = (key: string) => root.render(h(QueryClientProvider, {client}, h(QuizDetail, {key, id: 3, supervisor: false})));
  const button = (id: string) => host.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`)!;
  try {
    open('first');
    await vi.waitFor(() => expect(host.textContent).toContain(question.question));
    button(`option-0-${passed ? 0 : 1}`).click();
    await vi.waitFor(() => expect(button('button-submit-quiz').disabled).toBe(false));
    button('button-submit-quiz').click();
    await vi.waitFor(() => expect(host.textContent).toContain(feedback));
    finishRefresh();
    await vi.waitFor(() => expect(host.textContent).toContain('Updated safety quiz'));
    expect(host.textContent).toContain(feedback);
    expect(host.querySelector('[data-testid="text-score"]')?.textContent).toBe(`${score}%`);
    expect(host.textContent).not.toContain(completed);

    open('reopened');
    await vi.waitFor(() => expect(host.textContent).toContain(completed));
    expect(host.textContent).toContain(`Best score: ${score}%`);
    expect(host.querySelector('[data-testid="quiz-result"]')).toBeNull();
    expect(host.textContent).not.toContain(question.question);
  } finally {
    finishRefresh();
    root.unmount();
  }
});
