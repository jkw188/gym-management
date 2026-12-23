// Tầng kiểm thử giao diện: thông báo nổi của PT/Staff/Admin ẩn đi khi chuyển sang trang khác.
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link, MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import * as auth from '../auth/AuthProvider';
import { notificationFeed } from './notification-feed';
import { NotificationToast } from './NotificationToast';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it('Sửa lỗi chạy thử: thông báo nổi hiện khi có tin mới và mất khi chuyển trang', async () => {
  let items: unknown[] = [];
  let notify = () => {};
  vi.spyOn(auth, 'useAuth').mockReturnValue({ user: { id: 'pt', fullName: 'PT', phone: '+84901234567', roleCode: 'TRAINER' } } as never);
  vi.spyOn(notificationFeed, 'getItems').mockImplementation(() => items as never);
  vi.spyOn(notificationFeed, 'subscribe').mockImplementation(listener => { notify = listener as () => void; return () => {}; });
  render(<MemoryRouter initialEntries={['/trainer']}><Link to="/trainer/shifts">Ca làm</Link><NotificationToast /></MemoryRouter>);
  items = [{ id: 'n1', title: 'Đã đặt lịch PT', body: 'Có buổi mới', source: null }];
  act(() => notify());
  expect(await screen.findByText('Đã đặt lịch PT')).toBeDefined();
  await userEvent.click(screen.getByRole('link', { name: 'Ca làm' }));
  expect(screen.queryByText('Đã đặt lịch PT')).toBeNull();
});
