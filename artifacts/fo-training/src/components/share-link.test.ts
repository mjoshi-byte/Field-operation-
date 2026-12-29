import { expect, test, vi } from 'vitest';
import { readerUrl, sendLink } from './share-link';

const url = readerUrl('library', 42, 'https://example.test', '/learn/');
test('mobile share sends only the app link and cancellation is silent', async () => {
  const share = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce({name:'AbortError'}).mockRejectedValueOnce(new Error());
  const device = {share} as unknown as Navigator;
  expect(await sendLink(url, true, device)).toBe('shared');
  expect(share).toHaveBeenCalledWith({url:'https://example.test/learn/fo/library/42'});
  expect(await sendLink(url, true, device)).toBe('cancelled');
  expect(await sendLink(url, true, device)).toBe('manual');
});
test('desktop copy reports only confirmed success and offers manual copy on failure', async () => {
  const writeText = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error());
  const device = {clipboard:{writeText}} as unknown as Navigator;
  expect(await sendLink(readerUrl('updates', 6, 'https://example.test', '/'), false, device)).toBe('copied');
  expect(writeText).toHaveBeenCalledWith('https://example.test/fo/updates/6');
  expect(await sendLink(url, false, device)).toBe('manual');
  expect(await sendLink(url, false, {} as Navigator)).toBe('manual');
});

test.each([['quizzes','/fo/quizzes/17'],['supervisor-quizzes','/staff/supervisor/quizzes/17']] as const)('shares and copies %s under the app base', async (kind,path) => {
  const link = readerUrl(kind,17,'https://example.test','/training/');
  expect(link).toBe(`https://example.test/training${path}`);
  const share = vi.fn(), writeText = vi.fn();
  const device = {share,clipboard:{writeText}} as unknown as Navigator;
  expect(await sendLink(link,true,device)).toBe('shared');
  expect(share).toHaveBeenCalledWith({url:link});
  expect(await sendLink(link,false,device)).toBe('copied');
  expect(writeText).toHaveBeenCalledWith(link);
  expect(await sendLink(link,true,{} as Navigator)).toBe('manual');
});
