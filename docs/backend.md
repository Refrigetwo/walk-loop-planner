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
AMAP_REQUEST_INTERVAL_MS=350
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
- 请求节流，默认每 350ms 发送一个高德 WebService 请求，约 2.86 QPS，贴近当前步行路径规划 3 QPS 配额但留少量余量。
- 遇到高德 QPS 超限错误时，自动退避重试，避免一次瞬时超限直接导致路线生成失败。
- 必要日志脱敏。

## 路线生成

第一版只实现闭环路线，接口保留 `mode` 字段。

流程：

1. 校验起点、目标距离、模式、路线形状和 `relaxed`。
2. 根据目标距离计算距离范围：
   - 1-5km：目标距离 -5% 到 +25%。
   - 5-12km：目标距离 -5% 到 +15%。
   - 12-25km：目标距离 -5% 到 +10%。
   - `relaxed: true` 第一版暂不进一步放宽距离下限，避免返回明显偏短路线。
3. 按 1-5km、5-12km、12-25km 分档生成街区外框候选，长距离自动放大每段长度并减少尝试次数。
4. 对外框四角调用高德步行规划并拼接路线。
5. 对高德返回的 polyline 做短折返毛刺剪枝，剪掉为经过虚拟外框角点产生的局部掉头，并修正展示距离和时间。
6. 筛选真实距离落在范围内的路线，并检查每条外框边的真实路线是否贴近计划边。
7. 计算路线质量分数：奖励大段直线和外框展开度，惩罚反向近距离重复路段、短折返毛刺、过多转弯和短线段。
8. 短折返毛刺硬过滤；长折返作为次级问题降权保留，避免为了追求零折返而返回明显不自然的小回头。
9. 暂时不单独优化过路口；转弯和短线段只作为路线复杂度辅助信号。
10. 按综合质量分选择最多 2 条“推荐路线”。找不到合格路线时允许返回最多 2 条近似候选并附 warning。
11. 返回路线 polyline、距离、预计时间、标签和 meta。

如果无法生成满足条件的路线，返回 `NO_ROUTE_FOUND`。即使 `relaxed: true`，也必须命中放宽后的距离范围。

## 缓存策略

### 逆地理编码

- 使用内存缓存。
- TTL：1 小时。
- Key：坐标取 5 位小数后的网格值。

### 坐标转换

- 浏览器定位按 GPS/WGS84 输入。
- 后端调用高德坐标转换服务，`coordsys=gps`，返回高德坐标后再给前端移动地图。
- 使用内存缓存，TTL：24 小时。

### 地点搜索

- 前端提交关键词和当前地图中心。
- 后端先用当前中心逆地理编码得到城市，再调用高德关键字搜索。
- 当前城市无结果时降级全国搜索。
- 返回最多 8 条结果，不分页。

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

固定联调起点使用匿名化城市商业区 POI 示例，避免在仓库记录个人常用位置：

- 名称：示例商业区入口
- 高德坐标：使用本地 `.env` 或手工测试记录中的私有坐标，不写入仓库。
- 默认验证参数：2km、闭环、随机程度 60%、不勾选避开主干道、不勾选偏好绿道/公园。

候选搜索策略：

- 随机程度低于 50%：最多 20 个外框候选。
- 随机程度 50% 及以上：最多 60 个外框候选。
- 找到 2 条无短折返的干净路线即可提前返回。
- 若第 30 次以后已找到 1 条无短折返路线，也可提前返回。
- 默认距离范围为目标距离 -5% 到 +25%，不返回明显偏短路线。
- 若完美路线和无短折返备用路线都不存在，则返回评分最好的 1 条距离合格候选，并附加“未找到完美路线”warning，避免长时间搜索后空结果。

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
- 短折返毛刺检测能识别并过滤“走两步再回头”的候选。

## 验收标准

- 后端启动时能校验环境变量。
- 所有业务接口都是 POST。
- API 响应符合统一结构。
- `POST /api/config/public` 不泄露 WebService Key。
- `POST /api/health` 只暴露配置布尔状态。
- `POST /api/route/generate` 能返回 1-2 条候选路线或明确错误。
- 默认路线优先包含 300m 以上长直线，500m 以上长直线获得更高奖励。
- 默认路线尽量避免除起终点附近 200m 外的大段原路返回。
- 路线生成接口限流生效。
- 逆地理编码缓存 TTL 为 1 小时。
- 路线生成缓存 TTL 为 5 分钟。
- 生产模式能托管前端静态文件。
