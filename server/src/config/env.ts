import dotenv from 'dotenv';

dotenv.config();

export type Env = {
  amapJsKey: string;
  amapJsSecurityCode: string;
  amapWebServiceKey: string;
  serverPort: number;
  publicBaseUrl: string;
  appVersion: string;
  amapRequestIntervalMs: number;
};

export function getEnv(): Env {
  const env = {
    amapJsKey: getRequired('AMAP_JS_KEY'),
    amapJsSecurityCode: getRequired('AMAP_JS_SECURITY_CODE'),
    amapWebServiceKey: getRequired('AMAP_WEBSERVICE_KEY'),
    serverPort: getPort('SERVER_PORT', 3000),
    publicBaseUrl: process.env.PUBLIC_BASE_URL || 'http://localhost:3000',
    appVersion: process.env.npm_package_version || '0.1.0',
    amapRequestIntervalMs: getPositiveInteger('AMAP_REQUEST_INTERVAL_MS', 700)
  };

  return env;
}

function getRequired(name: string) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }

  return value;
}

function getPort(name: string, fallback: number) {
  const raw = process.env[name];
  if (!raw) {
    return fallback;
  }

  const port = Number(raw);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error(`Invalid port in ${name}: ${raw}`);
  }

  return port;
}

function getPositiveInteger(name: string, fallback: number) {
  const raw = process.env[name];
  if (!raw) {
    return fallback;
  }

  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`Invalid positive integer in ${name}: ${raw}`);
  }

  return value;
}
