// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { StaffPeople } from './people';

vi.mock('@/lib/session', () => ({useSession: () => ({user: {role: 'admin'}}), useRefreshAll: vi.fn()}));
vi.mock('@/components/bulk-people', () => ({BulkPeopleDialog: () => null}));
vi.mock('@/components/city-input', () => ({CityInput: () => null}));
vi.mock('@workspace/api-client-react', () => ({
  useListUsers: () => ({data: []}), useDeleteUser: () => ({}), useUpdateUser: () => ({}), useCreateUser: () => ({}),
}));

it('shows only Trainer for OJT and only IC for Production', () => {
  vi.stubGlobal('React', React);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const find = (id: string) => document.querySelector<HTMLSelectElement>(`[data-testid="${id}"]`);
  try {
    act(() => root.render(React.createElement(StaffPeople)));
    act(() => find('button-add-person')!.click());
    for (const stage of ['ojt', 'production', 'ojt']) {
      act(() => {
        const field = find('select-person-stage')!;
        field.value = stage;
        field.dispatchEvent(new Event('change', { bubbles: true }));
      });
      expect(!!find('select-person-trainer')).toBe(stage === 'ojt');
      expect(!!find('select-person-ic')).toBe(stage === 'production');
      if (stage === 'ojt') expect(find('select-person-trainer')?.getAttribute('aria-label')).toBe('Trainer');
    }
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
