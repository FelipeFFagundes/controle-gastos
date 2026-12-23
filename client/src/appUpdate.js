// Aviso de versão nova do app (novo deploy).
// Cada build grava a sua versão no código (VITE_APP_VERSION) e em /version.json (ver vite.config.js).
// A página aberta consulta /version.json de tempos em tempos; se for diferente da sua, mostra o aviso.
import { useEffect, useState } from 'react';

const CURRENT_VERSION = import.meta.env.VITE_APP_VERSION;
const CHECK_INTERVAL_MS = 5 * 60 * 1000;

async function fetchLatestVersion() {
  // Sem cache em lugar nenhum: navegador, CDN e service worker (sw.js ignora /version.json).
  const response = await fetch(`/version.json?t=${Date.now()}`, { cache: 'no-store' });
  if (!response.ok) return null;
  const { version } = await response.json();
  return version || null;
}

export function useAppUpdateAvailable() {
  const [available, setAvailable] = useState(false);

  useEffect(() => {
    // Em desenvolvimento o Vite já recarrega sozinho.
    if (!import.meta.env.PROD || !CURRENT_VERSION || available) return;
    let stopped = false;

    const check = () => {
      if (document.visibilityState !== 'visible' || !navigator.onLine) return;
      fetchLatestVersion()
        .then(latest => { if (!stopped && latest && latest !== CURRENT_VERSION) setAvailable(true); })
        .catch(() => {});
    };

    check();
    const timer = setInterval(check, CHECK_INTERVAL_MS);
    // Celular: o app fica aberto em segundo plano por dias; confere ao voltar para ele.
    document.addEventListener('visibilitychange', check);
    window.addEventListener('focus', check);
    window.addEventListener('online', check);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('focus', check);
      window.removeEventListener('online', check);
    };
  }, [available]);

  return available;
}

const withTimeout = (promise, ms) => Promise.race([promise, new Promise(resolve => setTimeout(resolve, ms))]);

// Joga fora tudo o que o service worker guardou e recarrega: a página volta direto da rede.
export async function applyAppUpdate() {
  try {
    const registration = await navigator.serviceWorker?.getRegistration();
    if (registration) await withTimeout(registration.update(), 3000);
    if ('caches' in window) {
      const names = await caches.keys();
      await Promise.all(names.map(name => caches.delete(name)));
    }
  } catch {
    // Mesmo se falhar, recarregar já pega a versão nova na maioria dos casos.
  }
  window.location.reload();
}
