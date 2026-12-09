# 8-Bit-Mail

极简像素风、本地记忆优先的移动端聊天客户端。基于 Web（Vite + 原生 JS）+ Capacitor，打包为 Android 原生应用。所有记忆、日志、头像与 API Key 仅保存在设备本地。

本仓库是一份可直接二次开发的开源骨架：改应用名、包名、默认接口地址后即可构建你自己的版本。

## 目录结构

```
index.html              页面骨架
vite.config.js          Vite 配置
capacitor.config.json   Capacitor 应用配置（appId / 应用名）
package.json            依赖与脚本
src/
  app.js                主逻辑与界面流程
  config.js             默认 API 配置、提示词规则、常量
  memory.js             本地记忆与日志
  storage.js            本地存储封装
  styles.css            像素风样式
  utils.js              工具函数
public/pixel_font.ttf   像素字体（Zpix）
scripts/gen_assets.py   生成 Android 图标/启动图资源
android/                Capacitor Android 工程
```

> `android/` 中的 `capacitor.settings.gradle`、`app/capacitor.build.gradle`、`capacitor-cordova-android-plugins/` 由 `cap sync` 生成，已包含在仓库中以方便直接构建，重新执行 `npm run sync` 会自动更新。

## 环境要求

- Node.js 18+
- JDK 21
- Android SDK（build-tools 35、platform 35）
- 首次运行 Android 构建前，配置 `android/local.properties` 中的 `sdk.dir`，或设置 `ANDROID_HOME` 环境变量

## 开发

```bash
npm install
```

```bash
# 浏览器中预览（Web 端存储能力受限，仅用于看界面）
npm run dev
```

## 构建 Android

```bash
# 先构建 Web 产物并同步到 Android 工程
npm run sync
```

```bash
# 打包 debug APK
cd android && ./gradlew assembleDebug
```

产物位于 `android/app/build/outputs/apk/debug/app-debug.apk`。也可直接用 Android Studio 打开 `android/` 目录运行。

## 隐私说明

- 仓库内不含任何 API Key、密钥、证书或 `.env` 文件。
- API Key 由使用者在应用的首次引导或设置页自行填写，仅存本机设备存储，不会随仓库分发。
- 聊天记忆、日志、头像等数据全部保存在设备本地。
- 应用通过用户自配的大模型接口收发消息，请自行评估所填接口的隐私政策。

## 二次开发需要修改的位置

- 应用名：`capacitor.config.json` 的 `appName`、`android/app/src/main/res/values/strings.xml`
- 包名 / appId：`capacitor.config.json`、`android/app/build.gradle`（`namespace`、`applicationId`）、`android/app/src/main/res/values/strings.xml`、`android/app/src/main/java/` 下的 Java 包路径；改完执行 `npm run sync`
- 默认接口地址与提示词：`src/config.js`

## 字体许可

`public/pixel_font.ttf`（Zpix 最像素字体）版权归原作者所有，使用请遵循其原始许可协议。

## 许可证

本仓库未附带许可证文件。如需开源发布，请自行添加（如 MIT）。
