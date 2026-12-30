import '@fontsource-variable/rubik';
import { createRoot } from 'react-dom/client';
import { App } from './app/app.tsx';
import './style.css';

createRoot(document.getElementById('root')!).render(<App />);
// Without it, in a browser that refuses, everything works but opening the app offline.
if (import.meta.env.PROD) navigator.serviceWorker?.register('/sw.js').catch(() => undefined);
