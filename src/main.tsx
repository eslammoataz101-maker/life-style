import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

// Clean up any stale dev service workers left over from previous builds so dev preview
// never serves outdated HTML in place of module scripts.
if (import.meta.env.DEV && 'serviceWorker' in navigator) {
  navigator.serviceWorker
    .getRegistrations()
    .then((registrations) => {
      const hadDevSw = registrations.length > 0;
      return Promise.all(registrations.map((reg) => reg.unregister())).then(() => hadDevSw);
    })
    .then(async (hadDevSw) => {
      if (hadDevSw && 'caches' in window) {
        const keys = await caches.keys();
        await Promise.all(
          keys
            .filter((k) => k.includes('workbox') || k.includes('precache'))
            .map((k) => caches.delete(k))
        );
      }
    })
    .catch(() => undefined);
}

// Gracefully recover once if a stale cached HTML shell requests an outdated lazy JS chunk
// across a production PWA deployment.
const CHUNK_RELOAD_KEY = 'lsg_chunk_reload_once';
window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault();
  if (!sessionStorage.getItem(CHUNK_RELOAD_KEY)) {
    sessionStorage.setItem(CHUNK_RELOAD_KEY, '1');
    window.location.reload();
  }
});

createRoot(document.getElementById('root')!).render(<App />);
