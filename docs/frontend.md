# 前端技术文档

## 目标

前端提供移动端优先的地图工具界面：用户通过地图中心准星确认起点，设置目标距离和偏好，生成并比较 3 条候选闭环路线。

第一版不做营销页，不做账号，不保存路线历史。

## 技术栈

- React
- Vite
- TypeScript
- 高德 JS API
- CSS Modules 或普通 CSS，编码时按项目结构选择

## 页面结构

第一版是单页应用。

### 主视图

主视图由三部分组成：

- 地图区域：全屏主体，展示高德地图、中心准星和路线 polyline。
- 顶部状态区：展示服务状态、设置入口或轻量提示。
- 底部抽屉：承载起点确认、距离、偏好、生成按钮和候选路线卡片。

### 设置弹层

设置弹层只展示轻量信息：

- 地图服务状态
- API 配置状态
- 应用版本

不做完整设置页。

## 状态管理

第一版使用 React 本地状态和自定义 hooks，不引入 Zustand 或 Redux。

核心状态：

- `mapReady`
- `originDraft`
- `originConfirmed`
- `targetDistanceKm`
- `mode`
- `preferences`
- `generationStatus`
- `generationProgress`
- `routes`
- `selectedRouteId`
- `error`

第一版 `mode` 固定为 `loop`，但类型保留 `point_to_point` 等未来模式。

## 地图模块

高德地图集成要封装成独立模块，避免页面组件直接堆 SDK 细节。

建议目录：

```text
src/features/map/
  amapLoader.ts
  mapTypes.ts
  useAmap.ts
  routeRenderer.ts
  crosshairSelection.ts
```

职责：

- 加载高德 JS SDK。
- 初始化地图。
- 读取地图中心点。
- 管理中心准星选点交互。
- 绘制 3 条路线。
- 高亮选中路线，淡化未选路线。
- 清理旧路线覆盖物。

## UI 交互

### 起点选择

- 用户拖动地图，让中心准星对准起点。
- 点击“设为起点”后，把当前地图中心保存为 confirmed origin。
- 未确认起点时，生成按钮禁用。
- 地图拖动后不自动修改 confirmed origin。

### 目标距离

- 默认值：2km。
- 范围：1-5km。
- 步进：0.1km。
- 第一版误差范围：目标距离上下 10%。
- 用户点击“一键放宽条件”后，请求带 `relaxed: true`，后端可放宽到上下 25%。

### 偏好控件

第一版包含：

- 避开主干道：开关。
- 偏好绿道/公园：开关。
- 随机程度：滑块，建议值域 0-1。

不做夜间偏好。

### 路线生成

生成过程显示进度条和阶段性文字。

建议阶段：

- `preparing`：正在准备参数
- `sampling`：正在生成候选点
- `routing`：正在计算步行路线
- `filtering`：正在筛选接近目标距离的路线
- `done`：完成
- `failed`：失败

由于第一版后端接口一次性返回结果，前端进度条可以先使用阶段模拟和请求生命周期组合，不要求服务端流式进度。

### 候选路线展示

- 一次展示 3 条路线卡片。
- 标签为“偏安静”“偏绿道”“更随机”。
- 每条卡片展示距离和预计步行时间。
- 点击卡片后选中路线。
- 地图上 3 条路线同时显示；选中路线加粗高亮，未选路线变细变淡。
- 只支持整体重新生成，不支持单条重抽。

## API 调用

所有业务接口使用 POST。

前端需要调用：

- `POST /api/config/public`
- `POST /api/health`
- `POST /api/map/reverse-geocode`
- `POST /api/route/generate`

接口契约以 `docs/api.md` 为准。

## 错误处理

前端按后端错误码展示文案。

基础映射：

- `VALIDATION_ERROR`：请检查起点或路线参数。
- `AMAP_REQUEST_FAILED`：地图服务暂时不可用，请稍后重试。
- `NO_ROUTE_FOUND`：附近未找到满足条件的路线。
- `RATE_LIMITED`：生成太频繁，请稍后再试。
- `CONFIG_ERROR`：服务配置不完整。
- `INTERNAL_ERROR`：服务异常，请稍后重试。

当错误为 `NO_ROUTE_FOUND` 时，展示：

- 重新生成
- 一键放宽条件

## 验收标准

- 移动端视口下首屏是可操作地图工具，不是营销页。
- 高德地图能正常加载。
- 用户能用中心准星确认起点。
- 未确认起点时不能生成路线。
- 目标距离支持 1-5km，步进 0.1km。
- 用户能调整 3 个偏好控件。
- 能生成并展示 3 条候选路线。
- 候选卡片和地图路线选中状态同步。
- 路线生成失败时能看到明确提示，并能重新生成或放宽条件。
- 设置弹层能展示 health/config 相关状态。
