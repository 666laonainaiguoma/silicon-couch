# 轻量更新提示（Update notice）

硅基躺椅在页脚提供一个轻量更新检查：启动时（默认开启，最多每天一次）或点击 **检查更新** 时，向 GitHub Releases 查询最新公开版本。如果比当前版本新，页面顶部会出现一条可关闭的提示，附 **查看更新 →** 链接。

它**不会下载、安装或重启应用**：没有自动更新器，也没有系统推送通知。看到提示后由你自己打开 Release 页面决定是否下载。

## 行为

- **自动检查。** 页脚「启动时自动检查 / Check on launch」默认勾选。页面加载时，如果距离上一次成功检查超过 24 小时（或还没有检查过），客户端请求一次 `/api/update-check`。失败时保持安静，不弹提示。
- **手动检查。** 随时可点 **检查更新 / Check for updates**，它会绕过后端缓存（`?force=1`），并在页脚显示结果：「发现新版本 · vX.Y.Z」「已是最新版本 · vX.Y.Z」或「检查更新失败，请稍后再试。」
- **更新提示条。** 有新版本时，顶部显示「新版本 vX.Y.Z 已发布 · 查看更新 →」（英文页对应英文）。点 × 关闭后，同一版本不会再次自动提示；出现更新的版本或手动再次检查时会重新显示。
- **关闭自动检查。** 取消勾选后，页面加载不再请求更新；提示条会隐藏，手动 **检查更新** 仍然可用。偏好保存在浏览器/桌面应用的 `localStorage`。
- **服务端缓存。** 成功结果在内存中缓存 10 分钟，多个标签页或重复自动检查不会反复请求 GitHub；手动检查绕过缓存。失败不缓存。
- **版本规则。** 只比较数字版本（`0.7.0`、`v0.7.0`、`1.2.3.4`）；`tag_name` 不符合这种形式时视为检查失败，不会提示错误版本。GitHub 的 `/releases/latest` 本身不返回 draft 或 pre-release。当前版本比线上新（例如本地开发版）时不提示。
- **链接安全。** 只接受 `https://` 的 Release 链接；不安全的 `html_url` 会被拒绝，避免把用户导向非 HTTPS 地址。

## 发送了什么

开启自动检查或点击 **检查更新** 时，唯一的网络请求是本机服务端向 Release feed 发出的一个 **HTTPS GET**：

- 请求头：`Accept: application/vnd.github+json`、`User-Agent: silicon-couch/<当前版本>`、`X-GitHub-Api-Version: 2022-11-28`；没有 `Authorization`、Cookie 或请求体。
- GitHub（或运营者配置的 feed）会像任何 HTTP 请求一样看到发起方的 IP 地址与 User-Agent。请求由本机服务端发出，不在浏览器里直连（页面的 CSP 是 `connect-src 'self'`）。
- **不发送**逐字稿、会话 ID、GAD-7 分数、API Key 或任何使用统计；没有遥测、下载统计、短链或点击追踪。提示条里的链接是普通的 GitHub Release 链接。
- 自托管运营者可以用 `COUCH_UPDATE_CHECK=off` 完全关闭该功能（页脚控件随之隐藏），或用 `COUCH_UPDATE_FEED` 指向自己的 release feed。

本地只保存更新偏好与最近一次成功结果，键为 `localStorage['silicon-couch.update.v1']`：

```json
{
  "auto": true,
  "lastCheckedAt": 1798852247410,
  "latest": "0.8.0",
  "hasUpdate": true,
  "releaseUrl": "https://github.com/666laonainaiguoma/silicon-couch/releases/tag/v0.8.0",
  "dismissed": null
}
```

这些字段不会写入会话 JSON，也不会进入导出的报告；清除站点数据即可重置。

## API 与环境变量

`GET /api/update-check`（可选 `?force=1`）：

```json
{
  "enabled": true,
  "current": "0.7.0",
  "latest": "0.8.0",
  "hasUpdate": true,
  "releaseUrl": "https://github.com/666laonainaiguoma/silicon-couch/releases/tag/v0.8.0",
  "releaseName": "Silicon Couch 0.8.0",
  "publishedAt": "2027-01-10T00:00:00Z"
}
```

- 部署关闭检查时返回 `{ "enabled": false, "current": "0.7.0" }`；`GET /api/meta` 也会带 `updateCheckEnabled: false`，前端据此隐藏页脚控件。
- 上游失败返回 HTTP 502 与 `{ "error": { "code": "UPDATE_CHECK_FAILED", "message": "检查更新失败，请稍后再试。", "retryable": true } }`，不暴露上游地址或内部错误。

| 环境变量 | 作用 |
| --- | --- |
| `COUCH_UPDATE_CHECK=off` | 完全关闭更新检查；优先级最高 |
| `COUCH_UPDATE_FEED=<url>` | 使用另一个 GitHub Releases 兼容的 JSON feed（`http(s)`；`off` 等同关闭） |
| `COUCH_REPO_URL=<url>` | 未设置 feed 时，用它推导 GitHub `owner/repo` 的 Releases API 地址 |

未配置任何变量时，feed 从 `package.json` 的 GitHub 仓库地址推导为 `https://api.github.com/repos/666laonainaiguoma/silicon-couch/releases/latest`。

## 实现与测试

- [`src/updates.mjs`](../src/updates.mjs)：版本解析/比较、GitHub feed 推导、环境变量解析、`fetchLatestRelease`（超时、状态码、标签与 HTTPS 链接校验）、`createUpdateChecker`（内存缓存与并发去重）。
- [`src/server.mjs`](../src/server.mjs)：`/api/update-check` 路由、10 分钟缓存、`updateCheckEnabled` 元信息、上游错误到 502 的映射。
- [`public/app.js`](../public/app.js)：页脚控件、24 小时节流、提示条、关闭与偏好持久化；`public/index.html` / `index.en.html` 提供静态文案，`public/styles.css` 提供样式。
- [`tests/updates.test.mjs`](../tests/updates.test.mjs)：12 项测试覆盖版本比较、feed 推导、环境开关、请求头与无凭据、正常/相等/更旧版本、错误响应、非法 tag、不安全链接、超时、缓存与强制刷新、并发去重、失败不缓存、HTTP 端到端、上游失败 502 与禁用部署。

浏览器端另经无头 Edge 验证：中文/英文提示条与页脚、自动检查只发一次请求、24 小时内重载不再请求、关闭后不再自动请求、手动检查的新版本/已最新/失败三种状态、关闭自动后手动仍可用、部署禁用时控件隐藏，以及 390×844 移动端不横向溢出。

## 不做的事

- 不自动下载或安装更新（没有 `electron-updater`、没有后台服务、没有系统通知）。
- 不向社交平台或项目服务器发送任何更新事件。
- 目前安装包仍未签名；即使以后加入自动下载安装，也建议等 SignPath Foundation 审核通过并启用签名后再做，避免把未签名的可执行文件作为自动更新分发。
