# 后端技术文档

## 目标

后端负责托管前端静态文件、提供统一 POST API、代理高德 WebService、执行路线候选生成、做最小限流和短期内存缓存。

第一版不保存用户数据，不连接数据库。

## 技术栈

- Node.js
- Express
- TypeScript 建议启用
- PM2 管理生产进程
- Nginx 负责 HTTPS 和反向代理

## 模块拆分

建议目录：

```text
server/
  src/
    app.ts
    server.ts
    config/
      env.ts
    controllers/
      configController.ts
      healthController.ts
      mapController.ts
      routeController.ts
    services/
      routeGenerator.ts
      routeScoring.ts
      distanceRange.ts
    clients/
      amapClient.ts
    middleware/
      errorHandler.ts
      routeRateLimit.ts
      validateBody.ts
    utils/
      cache.ts
      response.ts
      geo.ts
```

## HTTP 层

所有业务接口使用 POST，并返回统一响应结构。

成功：

```json
{
  "ok": true,
  "data": {},
  "error": null
}
```

失败：

```json
{
  "ok": false,
  "data": null,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Invalid request."
  }
}
```

接口契约以 `docs/api.md` 为准。

## 环境变量

使用 `.env` 管理，提供 `.env.example`，真实 Key 不提交。

必需变量：

```env
AMAP_JS_KEY=
AMAP_JS_SECURITY_CODE=
AMAP_WEBSERVICE_KEY=
SERVER_PORT=3000
PUBLIC_BASE_URL=
AMAP_REQUEST_INTERVAL_MS=700
```

启动时校验必需变量。缺失时启动失败，并输出明确错误。

## 高德集成

### 前端 JS SDK

前端通过 `POST /api/config/public` 获取：

- `amapJsKey`
- `amapJsSecurityCode`

服务端 WebService Key 不返回给前端。

### WebService 代理

后端封装 `amapClient`，负责：

- 步行路径规划请求。
- 逆地理编码请求。
- 高德错误转为内部错误码。
- 超时控制。
- 请求节流，默认每 700ms 发送一个高德 WebService 请求，避免触发 QPS 限制。
- 必要日志脱敏。

## 路线生成

第一版只实现闭环路线，接口保留 `mode` 字段。

流程：

1. 校验起点、目标距离、模式、偏好和 `relaxed`。
2. 根据目标距离计算距离范围：
   - 默认上下 10%。
   - `relaxed: true` 时上下 25%。
3. 生成多组候选中间点。
4. 调用高德步行规划拼接路线。
5. 筛选真实距离落在范围内的路线。
6. 计算路线质量分数：强奖励大段直线，辅助奖励外框展开度，惩罚大段回头路。
7. 起终点附近 200m 内的折返不计入主要惩罚；超过 200m 强烈降权，超过 300m 过滤或施加强惩罚。
8. 暂时不单独优化过路口；转弯和短线段只作为路线复杂度辅助信号。
9. 按“偏安静”“偏绿道”“更随机”选择 3 条路线。
10. 返回路线 polyline、距离、预计时间、标签和 meta。

如果无法生成满足条件的路线，返回 `NO_ROUTE_FOUND`。即使 `relaxed: true`，也必须命中放宽后的距离范围。

## 缓存策略

### 逆地理编码

- 使用内存缓存。
- TTL：1 小时。
- Key：坐标取 5 位小数后的网格值。

### 路线生成

- 使用内存缓存。
- TTL：5 分钟。
- Key：完全相同请求体的稳定序列化值。
- 目的：防止重复点击和网络重试消耗额度。

## 限流

第一版只限制 `POST /api/route/generate`。

阈值：

- 每 IP 每分钟最多 5 次。
- 每 IP 每天最多 50 次。

超限返回：

```json
{
  "ok": false,
  "data": null,
  "error": {
    "code": "RATE_LIMITED",
    "message": "Route generation limit exceeded."
  }
}
```

## 错误码

第一版错误码：

- `VALIDATION_ERROR`
- `AMAP_REQUEST_FAILED`
- `NO_ROUTE_FOUND`
- `RATE_LIMITED`
- `CONFIG_ERROR`
- `INTERNAL_ERROR`

后端不直接向前端透传高德原始错误。

## 静态文件托管

生产环境由 Express 托管前端构建产物。

- API：`/api/*`
- 前端静态资源：Vite build 输出目录
- SPA fallback：非 API 路径返回 `index.html`

## VPS 部署

目标部署方式：

- Nginx 负责 HTTPS。
- Nginx 反向代理到本机 Node 端口。
- Node 进程由 PM2 管理。
- 前端构建产物由后端托管。

## 测试策略

第一版写后端核心单元测试，前端暂不强制自动化测试。

重点测试：

- 参数校验。
- 目标距离范围计算。
- `relaxed` 放宽逻辑。
- 候选路线筛选。
- 统一响应结构。
- 错误码转换。
- 路线生成限流。
- 缓存命中。
- 回头路评分对明显折返路线给出更高惩罚。

## 验收标准

- 后端启动时能校验环境变量。
- 所有业务接口都是 POST。
- API 响应符合统一结构。
- `POST /api/config/public` 不泄露 WebService Key。
- `POST /api/health` 只暴露配置布尔状态。
- `POST /api/route/generate` 能返回 3 条候选路线或明确错误。
- 默认路线优先包含 300m 以上长直线，500m 以上长直线获得更高奖励。
- 默认路线尽量避免除起终点附近 200m 外的大段原路返回。
- 路线生成接口限流生效。
- 逆地理编码缓存 TTL 为 1 小时。
- 路线生成缓存 TTL 为 5 分钟。
- 生产模式能托管前端静态文件。
