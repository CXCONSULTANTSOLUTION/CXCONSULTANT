import type { MetadataRoute } from 'next';

/** Makes the site installable: "Add to Home Screen" gives a CX icon that opens full-screen. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'CX Solutions',
    short_name: 'CX',
    description: '订单、收款、提醒和 AI 回复 Orders, payments, reminders and AI replies',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    orientation: 'portrait',
    background_color: '#FFFFFF',
    theme_color: '#FF5A36',
    lang: 'zh',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
    shortcuts: [
      { name: '提醒 Reminders', url: '/reminders' },
      { name: 'AI 回复 AI replies', url: '/assistant' },
      { name: '新订单 New order', url: '/orders/new' },
    ],
  };
}
