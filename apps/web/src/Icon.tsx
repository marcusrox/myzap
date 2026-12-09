import type { CSSProperties } from 'react';

const paths = {
  close: 'M6 6l12 12M18 6 6 18',
  reply: 'M9 10H6l5-5M6 10l5 5m-2-5h6a5 5 0 0 1 5 5v3',
  send: 'm21 3-7 18-4-7-7-4L21 3ZM10 14 21 3',
  options: 'M12 4h.01M12 12h.01M12 20h.01',
  alert: 'M12 3 2 21h20L12 3Zm0 6v5m0 3h.01',
  images: 'M7 3h14v14M3 7h14v14H3V7Zm0 11 4-4 3 3 2-2 5 5M7 10h.01',
  chat: 'M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8z',
  settings: 'm9 3-.5 2.5-2 1.2L4 6l-2 3 2 2v2l-2 2 2 3 2.5-.7 2 1.2L9 21h6l.5-2.5 2-1.2 2.5.7 2-3-2-2v-2l2-2-2-3-2.5.7-2-1.2L15 3H9Zm3 5a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z',
  sliders: 'M4 7h9m4 0h3M4 17h3m4 0h9M13 4v6M7 14v6',
  logout: 'M9 4H4v16h5m5-12 4 4-4 4m-6-4h13',
  refresh: 'M20 7v5h-5M4 17v-5h5M6.1 7a7 7 0 0 1 11.6-1L20 9M4 15l2.3 3A7 7 0 0 0 17.9 17',
  more: 'M12 5v14M5 12h14',
  back: 'M15 18l-6-6 6-6',
  group: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m20 0v-2a4 4 0 0 0-3-3.87M9 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8Zm8 .13a4 4 0 0 1 0 7.75',
  sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5',
  moon: 'M20.9 13A9 9 0 0 1 11 3.1 9 9 0 1 0 20.9 13Z',
  clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 4v5l3 2',
  check: 'm5 12 4 4L19 6',
  checks: 'M18 6 7 17l-5-5m20-6L11 17l-3-3',
  user: 'M20 21v-2a6 6 0 0 0-6-6h-4a6 6 0 0 0-6 6v2M12 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z',
  download: 'M12 3v12m-5-5 5 5 5-5M5 16v5h14v-5',
};

export function Icon({ name, className = '' }: { name: keyof typeof paths; className?: string }) {
  return <svg className={`icon ${className}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d={paths[name]}/></svg>;
}

export function avatarStyle(id: string): CSSProperties {
  let hash = 0;
  for (const char of id) hash = ((hash << 5) - hash + char.charCodeAt(0)) | 0;
  return { '--avatar-hue': [153, 205, 265, 27, 335][Math.abs(hash) % 5] } as CSSProperties;
}
