import '@fontsource-variable/rubik';
import { createRoot } from 'react-dom/client';
import { App } from './app/app.tsx';
import './style.css';

createRoot(document.getElementById('root')!).render(<App />);
if (import.meta.env.PROD) void navigator.serviceWorker?.register('/sw.js');
