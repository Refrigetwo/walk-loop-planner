# 进度记录

## 当前阶段

规划完成，准备进入项目骨架搭建和第一版实现。

## 已确认决策

- 地图服务使用高德地图。
- 起点通过地图中心准星手动确认。
- 第一版只实现闭环路线，接口预留非闭环模式。
- 默认目标距离 2km。
- 目标距离范围 1-5km，步进 0.1km。
- 默认距离误差为目标距离上下 10%。
- 一键放宽条件时使用目标距离上下 25%。
- 一次生成 3 条候选路线。
- 候选标签为“偏安静”“偏绿道”“更随机”。
- 路线只展示，不做实时导航，不跳转高德导航。
- 前端使用 React + Vite + TypeScript。
- 后端使用 Node.js + Express。
- 所有业务接口使用 POST。
- 后端托管前端静态文件，API 走 `/api/*`。
- 部署到自己的 VPS，同一个域名。
- VPS 方案为 Nginx + PM2 + Node。
- 地图 JS SDK 前端加载，业务 API 走后端代理。
- 使用 `.env` 和 `.env.example` 管理配置。
- 路线生成接口做最小限流：每 IP 每分钟 5 次，每天 50 次。
- 逆地理编码内存缓存 1 小时。
- 路线生成完全相同请求缓存 5 分钟。
- 第一版不保存任何用户数据。
- 第一版写后端核心单元测试，前端暂不强制自动化测试。

## 待办任务

- [x] 搭建前端 React + Vite + TypeScript 项目。
- [x] 搭建后端 Node.js + Express 项目。
- [ ] 配置 TypeScript、lint、format 和基础脚本。
- [x] 增加 `.env.example`。
- [x] 实现统一 API 响应结构。
- [x] 实现环境变量校验。
- [x] 实现 `POST /api/config/public`。
- [x] 实现 `POST /api/health`。
- [x] 实现高德 WebService client。
- [x] 实现 `POST /api/map/reverse-geocode` 和 1 小时缓存。
- [x] 实现路线生成限流。
- [x] 实现路线生成 5 分钟缓存。
- [x] 实现闭环候选点生成。
- [x] 实现高德步行规划调用与路线拼接。
- [x] 实现距离筛选和标签分型。
- [x] 实现 `POST /api/route/generate`。
- [x] 实现前端高德地图加载。
- [x] 实现中心准星选点。
- [x] 实现目标距离和偏好控件。
- [x] 实现生成状态进度条和阶段文案。
- [x] 实现 3 条候选路线卡片。
- [x] 实现路线 polyline 绘制和选中高亮。
- [x] 实现失败提示、重新生成和一键放宽条件。
- [x] 实现轻量设置弹层。
- [ ] 编写后端核心单元测试。
- [ ] 编写本地运行文档。
- [ ] 编写 VPS 部署说明。

## 已完成任务

- [x] 完成产品需求拆解。
- [x] 完成第一版范围确认。
- [x] 完成技术架构确认。
- [x] 创建 `SPEC.md`。
- [x] 创建 `docs/frontend.md`。
- [x] 创建 `docs/backend.md`。
- [x] 创建 `docs/api.md`。
- [x] 创建 `PROGRESS.md`。
- [x] 创建后端 Express 项目骨架。
- [x] 创建 `.env` 和 `.env.example`。
- [x] 后端 TypeScript 检查通过。
- [x] 后端构建通过。
- [x] 使用 dummy Key 冒烟测试 `POST /api/health` 和 `POST /api/config/public`。
- [x] 浏览器验证前端地图加载、起点确认、路线生成和路线绘制。

## 验收标准

- [x] 移动端视口下能直接操作地图。
- [x] 高德地图加载成功。
- [x] 用户能通过中心准星确认起点。
- [x] 未确认起点时不能生成路线。
- [x] 用户能设置 1-5km 目标距离，步进 0.1km。
- [x] 用户能设置避开主干道、偏好绿道/公园、随机程度。
- [x] 能生成 3 条闭环候选路线。
- [x] 每条路线展示距离和预计时间。
- [x] 3 条路线同时显示在地图上，选中路线高亮。
- [ ] 失败时能重新生成或一键放宽条件。
- [ ] 路线生成接口限流生效。
- [ ] `POST /api/config/public` 不泄露 WebService Key。
- [ ] `POST /api/health` 不泄露 Key 原文。
- [ ] 后端核心单元测试通过。
- [ ] VPS 同域部署后前端和 `/api/*` 都能访问。

## 变更记录

### 2026-05-15

- 确认第一版需求和非目标。
- 确认高德地图、React/Vite/TypeScript、Node/Express 技术栈。
- 确认同域名 VPS 部署，使用 Nginx + PM2。
- 确认全部业务接口使用 POST 和统一响应结构。
- 写入产品规格、前端技术文档、后端技术文档、API 契约和进度记录。
- 搭建后端 Express + TypeScript 骨架。
- 增加 `.env`、`.env.example`、环境变量校验、统一响应、缓存、限流和高德 client。
- 实现 4 个后端 POST 接口的第一版代码。
- 使用真实 Key 联调时发现高德 QPS 限制，已加入高德 WebService 请求节流。
- 修正 `relaxed: true` 时返回距离范围外路线的问题，路线生成必须命中当前距离范围。
- 使用真实 Key 验证 `POST /api/health`、`POST /api/map/reverse-geocode` 和默认 2km `POST /api/route/generate` 通过。
- 搭建前端 React + Vite + TypeScript 第一版界面。
- 前端构建输出到 `server/public`，由后端同域托管。
- 浏览器验证生产页面，完成地图加载、起点确认、路线生成和路线绘制检查。

## 下一步

填入真实高德 Key 后联调 `POST /api/map/reverse-geocode` 和 `POST /api/route/generate`，再开始前端地图加载。
