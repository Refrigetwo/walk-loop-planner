import { createApp } from './app.js';
import { getEnv } from './config/env.js';

const env = getEnv();
const app = createApp(env);

app.listen(env.serverPort, () => {
  console.log(`Walking route planner server listening on ${env.serverPort}`);
});
