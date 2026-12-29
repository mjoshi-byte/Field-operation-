import { expect, test } from 'vitest';
import { readerPath, publishedForReader } from './shared-content';

test.each(['/fo/updates/12', '/fo/library/2147483647'])('keeps internal reader path %s', path => {
  expect(readerPath(path)).toBe(path);
});
test.each([undefined, ['x'], '//other.test', 'https://other.test/fo/library/1', '/staff', '/api/storage/file', '/fo/library/0', '/fo/updates/2147483648', '/fo/library/2?next=x', '/fo/library/3/../4', '/fo/updates/1#x', '/fo/library/%32'])('drops invalid sign-in destination %j', value => {
  expect(readerPath(value)).toBeUndefined();
});
test('supervisor updates never use the all-FO default and future posts stay hidden', () => {
  const post = { publishedAt: new Date(0), audience: { supervisors: true } };
  expect(publishedForReader(post, 'fo')).toBe(false);
  expect(publishedForReader(post, 'supervisor')).toBe(true);
  expect(publishedForReader({...post, audience: {}}, 'fo')).toBe(true);
  expect(publishedForReader({...post, publishedAt: new Date(Date.now()+60000)}, 'trainer')).toBe(false);
});
