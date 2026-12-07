import { vi } from 'vitest';
import { Socket } from 'node:net';
vi.spyOn(Socket.prototype, 'connect').mockImplementation(() => { throw new Error('Unexpected network connection in local tests'); });
vi.stubGlobal('fetch', () => { throw new Error('Unexpected fetch in local tests'); });
