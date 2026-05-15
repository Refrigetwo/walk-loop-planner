import type { AMapNamespace } from './mapTypes';

let loadPromise: Promise<AMapNamespace> | null = null;

export function loadAmap(config: { key: string; securityCode: string }) {
  if (window.AMap) {
    return Promise.resolve(window.AMap);
  }

  if (loadPromise) {
    return loadPromise;
  }

  if (config.securityCode) {
    window._AMapSecurityConfig = {
      securityJsCode: config.securityCode
    };
  }

  loadPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = `https://webapi.amap.com/maps?v=2.0&key=${encodeURIComponent(config.key)}`;
    script.async = true;
    script.onload = () => {
      if (window.AMap) {
        resolve(window.AMap);
        return;
      }

      reject(new Error('高德地图加载失败'));
    };
    script.onerror = () => reject(new Error('高德地图脚本加载失败'));
    document.head.appendChild(script);
  });

  return loadPromise;
}
