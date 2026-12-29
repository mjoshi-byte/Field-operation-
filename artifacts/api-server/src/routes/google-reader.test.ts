import { afterEach, expect, test, vi } from 'vitest';
import router from './google-auth';

vi.mock('../lib/notify', () => ({ appOrigin: () => 'https://example.test' }));
vi.mock('../lib/google', () => ({ googleKeys: () => ({ id: 'test', secret: 'fixture' }) }));
vi.mock('../lib/rig-media', () => ({}));
vi.mock('./auth', () => ({ startSession: vi.fn() }));
vi.mock('@workspace/db', () => ({
  usersTable: { email: 'email' },
  db: { select: () => ({ from: () => ({ where: async () => [{role:'fo'}] }) }) },
}));

afterEach(() => vi.unstubAllGlobals());
test.each([
  ['/fo/library/42', '/fo/library/42'],
  ['/fo/updates/9', '/fo/updates/9'],
  ['/fo/quizzes/24', '/fo/quizzes/24'],
  ['/staff/supervisor/quizzes/8', '/staff/supervisor/quizzes/8'],
  ['/staff/supervisor/quizzes/8?next=x', '/fo'],
  ['/fo/quizzes/2147483648', '/fo'],
  ['/staff/quizzes/8', '/fo'],
  ['//other.test', '/fo'],
  ['/api/storage/private', '/fo'],
])('Google sign-in returns only to reader destinations: %s', async (returnTo, expected) => {
  vi.stubGlobal('fetch', vi.fn()
    .mockResolvedValueOnce(Response.json({access_token:'fixture'}))
    .mockResolvedValueOnce(Response.json({email:'test@example.invalid', email_verified:true})));
  const handler = (path: string) => router.stack.find(layer => layer.route?.path === path)!.route!.stack[0]!.handle;
  const res = {cookie: vi.fn(), clearCookie: vi.fn(), redirect: vi.fn()};
  await Reflect.apply(handler('/auth/google'), null, [{query:{returnTo}},res]);
  const state = new URL(res.redirect.mock.calls[0][0]).searchParams.get('state');
  const [key,value] = res.cookie.mock.calls[0];
  const req = { cookies:{[key]:value}, query:{state, code:'fixture', returnTo:'/staff'} };
  await Reflect.apply(handler('/auth/google/callback'), null, [req,res]);
  expect(res.redirect).toHaveBeenLastCalledWith(expected);
});
