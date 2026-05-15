# API 契约

## 通用约定

- 所有业务接口使用 POST。
- 所有接口路径以 `/api` 开头。
- 请求和响应均为 JSON。
- 不使用用户登录态。
- 不保存用户数据。

## 统一响应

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

## 错误码

- `VALIDATION_ERROR`：请求参数非法。
- `AMAP_REQUEST_FAILED`：高德服务请求失败或响应不可用。
- `NO_ROUTE_FOUND`：未找到满足条件的路线。
- `RATE_LIMITED`：路线生成过于频繁。
- `CONFIG_ERROR`：服务配置缺失或不可用。
- `INTERNAL_ERROR`：未预期的服务端错误。

## POST /api/config/public

返回前端可见配置。

### Request

```json
{}
```

### Response

```json
{
  "ok": true,
  "data": {
    "amapJsKey": "public-js-key",
    "amapJsSecurityCode": "public-security-code",
    "appVersion": "0.1.0",
    "defaults": {
      "targetDistanceKm": 2,
      "minDistanceKm": 1,
      "maxDistanceKm": 5,
      "distanceStepKm": 0.1
    }
  },
  "error": null
}
```

### Notes

- 不返回 `AMAP_WEBSERVICE_KEY`。
- `amapJsSecurityCode` 是前端 JS SDK 所需的公开配置，不作为服务端密钥使用。

## POST /api/health

返回健康状态和配置布尔状态。

### Request

```json
{}
```

### Response

```json
{
  "ok": true,
  "data": {
    "status": "ok",
    "version": "0.1.0",
    "checks": {
      "amapJsKey": true,
      "amapJsSecurityCode": true,
      "amapWebServiceKey": true
    }
  },
  "error": null
}
```

### Notes

- 不返回任何 Key 或环境变量原始值。

## POST /api/map/reverse-geocode

把坐标转换成人类可读位置，用于起点确认展示。

### Request

```json
{
  "location": {
    "lng": 121.4737,
    "lat": 31.2304
  }
}
```

### Response

```json
{
  "ok": true,
  "data": {
    "formattedAddress": "上海市黄浦区人民大道",
    "location": {
      "lng": 121.4737,
      "lat": 31.2304
    }
  },
  "error": null
}
```

### Caching

- 内存缓存 1 小时。
- 坐标按 5 位小数归一化后作为缓存 Key。

## POST /api/route/generate

生成 3 条候选散步路线。

### Request

```json
{
  "origin": {
    "lng": 121.4737,
    "lat": 31.2304
  },
  "targetDistanceKm": 2,
  "mode": "loop",
  "preferences": {
    "avoidMainRoads": true,
    "preferGreen": false,
    "randomness": 0.6
  },
  "relaxed": false
}
```

### Request Fields

- `origin.lng`：经度。
- `origin.lat`：纬度。
- `targetDistanceKm`：目标距离，范围 1-5，步进由前端控制为 0.1。
- `mode`：第一版只支持 `loop`。
- `preferences.avoidMainRoads`：是否偏好避开主干道。
- `preferences.preferGreen`：是否偏好绿道/公园。
- `preferences.randomness`：随机程度，范围 0-1。
- `relaxed`：是否放宽距离范围。

### Response

```json
{
  "ok": true,
  "data": {
    "routes": [
      {
        "id": "route_1",
        "label": "quiet",
        "labelText": "偏安静",
        "distanceMeters": 1960,
        "durationMinutes": 24,
        "polyline": [
          { "lng": 121.4737, "lat": 31.2304 },
          { "lng": 121.4742, "lat": 31.2311 }
        ],
        "summary": "约 2.0km · 24分钟",
        "warnings": []
      },
      {
        "id": "route_2",
        "label": "green",
        "labelText": "偏绿道",
        "distanceMeters": 2030,
        "durationMinutes": 25,
        "polyline": [
          { "lng": 121.4737, "lat": 31.2304 },
          { "lng": 121.4729, "lat": 31.232 }
        ],
        "summary": "约 2.0km · 25分钟",
        "warnings": []
      },
      {
        "id": "route_3",
        "label": "random",
        "labelText": "更随机",
        "distanceMeters": 1880,
        "durationMinutes": 23,
        "polyline": [
          { "lng": 121.4737, "lat": 31.2304 },
          { "lng": 121.4751, "lat": 31.2296 }
        ],
        "summary": "约 1.9km · 23分钟",
        "warnings": []
      }
    ],
    "meta": {
      "targetDistanceKm": 2,
      "distanceRangeMeters": [1800, 2200],
      "attempts": 18,
      "relaxed": false
    }
  },
  "error": null
}
```

### Labels

- `quiet` / `偏安静`
- `green` / `偏绿道`
- `random` / `更随机`

### Caching

- 完全相同请求缓存 5 分钟。
- 重新生成如果需要绕过缓存，后续可增加 `nonce`，第一版不实现。

### Rate Limit

- 每 IP 每分钟最多 5 次。
- 每 IP 每天最多 50 次。

### Failure Example

```json
{
  "ok": false,
  "data": null,
  "error": {
    "code": "NO_ROUTE_FOUND",
    "message": "No walking route found within the target distance range."
  }
}
```
