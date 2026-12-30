import { createApp } from './app.js';
import { AppConfig } from './config.js';

const app = await createApp();
app.enableShutdownHooks();
await app.listen(app.get(AppConfig).port, '0.0.0.0');
