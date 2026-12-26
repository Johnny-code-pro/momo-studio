# MoMo Studio 客户分发与在线推送更新运维手册

本客户端已内置 **`electron-updater`** 自动更新引擎（`src/main/updater.ts`），并在「设置 → 外观与更新」提供了**检查更新、下载进度条、一键重启安装**功能。

当有客户安装使用你的 **MoMo Studio** 后，后期推新版本完全不需要让客户手动去网盘重下覆盖，按下面任一方案即可实现全自动 OTA 推送更新。

---

## 一、推荐方案对比（个人/初创团队首选方案 A 或 B）

| 方案 | 托管位置 | 国内下载速度 | 成本 | 适用场景 |
| :--- | :--- | :--- | :--- | :--- |
| **方案 A（最推荐给国内客户）** | 阿里云 OSS / 腾讯云 COS / 七牛云 + 静态域名 | 极快（不卡顿） | 几乎免费（几元/月） | 面向国内付费或试用客户 |
| **方案 B（零服务器成本）** | GitHub Releases | 国内偶有波动 | 完全免费 | 开源用户或海外客户 |
| **方案 C（内网/私有部署）** | 自建 Nginx 静态目录 | 局域网满速 | 自有服务器 | 企业内网私有交付 |

---

## 二、每次发新版本的 3 步标准流程（方案 A / C 通用）

### 第 1 步：升级版本号并打包
修改 `package.json` 中的 `"version"`（例如从 `"0.2.0"` 改为 `"0.2.1"`），然后执行：
```powershell
npm run build
npx electron-builder --win --config.electronDist="node_modules/electron/dist"
```
打包完成后，`dist/` 目录会生成 3 个关键发布文件：
- `MoMo Studio Setup 0.2.1.exe`（新版本安装包）
- `MoMo Studio Setup 0.2.1.exe.blockmap`（用于**增量差量更新**，客户只下载变动字节，极省流量！）
- `latest.yml`（版本清单与 SHA512 校验值，客户端检查更新全靠它）

### 第 2 步：上传这 3 个文件到你的静态目录（如 OSS/COS）
将上述 3 个文件上传到同一个公开可读的 HTTPS 目录，例如：
```text
https://releases.yourdomain.com/momo-studio/
├── latest.yml
├── MoMo Studio Setup 0.2.1.exe
└── MoMo Studio Setup 0.2.1.exe.blockmap
```
*(注意：给 `latest.yml` 设置 `Cache-Control: no-cache`，防止 CDN 缓存旧版本号。)*

### 第 3 步：客户侧自动收到更新
1. 首次交付给客户前，你可以在 `src/main/store.ts` 的 `DEFAULT_UPDATE_CONFIG.feedUrl` 里预先写死你的更新域名（`https://releases.yourdomain.com/momo-studio/`）并开启 `autoCheck: true`；
2. 客户打开软件（或在「设置 → 外观与更新」点「检查更新」），客户端会自动拉取 `latest.yml` 对比版本；
3. 发现新版本后弹出下载按钮 $\rightarrow$ 下载差量包 $\rightarrow$ 校验 SHA512 完整性 $\rightarrow$ 客户点「立即重启并安装」，全程保留原有配置与聊天记录，3 秒完成升级。

---

## 三、方案 B：使用 GitHub Releases 自动发版（免费）

1. 在 `package.json` 的 `"build"` 中加入：
   ```json
   "publish": [
     {
       "provider": "github",
       "owner": "你的GitHub用户名",
       "repo": "momo-studio"
     }
   ]
   ```
2. 设置环境变量 `GH_TOKEN` 后运行 `npx electron-builder --win --publish always`，即可自动创建 Release 并上传 `.exe` + `.blockmap` + `latest.yml`。

---

## 四、给商业客户交付时的 3 个避坑提示

1. **Windows SmartScreen 蓝屏拦截提示**：
   - 未购买代码签名证书的 `.exe` 首次安装时，Windows 会提示“Windows 已保护你的电脑”，需点「更多信息 → 仍要运行」。
   - 如果未来付费客户多，可以购买 **EV / OV 代码签名证书**（如 DigiCert / Sectigo / 阿里云签发），并将 `package.json` 中 `signAndEditExecutable` 改为 `true` 即可彻底消除蓝屏警告。
2. **灰度发布 / 紧急回滚**：
   - 如果发现新版本 `0.2.1` 有严重 Bug，只需把 OSS 目录里的 `latest.yml` 换回 `0.2.0` 的 `latest.yml` 即可立刻止损，新客户不会再升到坏版本。
3. **绝对不要覆盖客户本地数据**：
   - 用户的 API Key（`electron-store`）和聊天/知识库（IndexedDB）都存在 `%APPDATA%\MoMo Studio`，NSIS 覆盖安装与自动更新均**不会清空**用户数据。
