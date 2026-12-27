import { attachApiNotFoundHandler, createApiApp } from '../server/apiApp.js';

const app = createApiApp();
attachApiNotFoundHandler(app);

export default app;
