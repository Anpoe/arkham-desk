# ARKHAM

ARKHAM 使用 Tauri 2 管理本地服务。启动管理面板后，服务在 http://127.0.0.1:19481/ 运行。点击「打开 ARKHAM」即可在默认浏览器中使用。默认关闭面板会留在托盘，从托盘退出会同时停止服务。旧版网页启动器仍在运行时，先保存编辑，再点「接管服务」。

## 日常使用

| 版本 | 入口 | 资料目录 |
| --- | --- | --- |
| Windows x64 安装版 | 开始菜单中的 ARKHAM | %LOCALAPPDATA%\com.anpoe.arkham |
| Windows x64 便携版 | 完整解压后打开 ARKHAM.exe | 与程序同级的 profile 文件夹 |
| macOS 15 及以上 | 把 ARKHAM.app 拖入「应用程序」 | ~/Library/Application Support/com.anpoe.arkham |

首次使用新资料目录时，按提示建立管理员账号。恢复了原有账号后会直接显示登录页。data 保存数据库、上传内容、角色资料包和本机密钥，library 保存规则书、地图、音乐等资源。运行日志为 service.log，管理器错误写入 manager.log。

面板会记住局域网访问、开机自动启动、自动打开浏览器和关闭窗口时留在托盘的选择。开机启动和自动打开浏览器默认关闭。开机启动在 Windows 使用当前用户的 Run 项，macOS 使用用户 LaunchAgent。开机时面板隐藏。所有入口都使用同一个静态网页和 API 服务。服务异常退出会尝试恢复两次。

「数据备份」将数据库与密钥保存至资料目录的 backups 子目录，不含上传文件和 library。检查更新读取 GitHub 最新正式发布版本，确认前往下载页时会先执行同一备份。安装由用户手动完成。

关闭应用后再复制资料目录。分享时只发送原始安装包或未使用过的便携压缩包。**请勿分享自己的 profile、data 或日志**。便携版更新时先备份 profile，再替换程序文件和 service 目录，保留 portable.flag。安装版和便携版各自保存数据。当前构建没有自动更新或云同步。

## 手机和异地访问

先在本机创建管理员账号。两个入口初始关闭，可以分别启用，沿用同一资料库、账号和权限。**最小化到托盘后仍可访问**。停止服务或退出 ARKHAM 会断开连接，关闭前请让其他人保存编辑。

- **局域网访问**　手机连接同一局域网，打开开关后扫码。面板会记住开关选择，服务启动时按当前网卡恢复。点地址可再次查看二维码。只允许同一 IPv4 子网访问，HTTP 明文传输，请仅用于可信网络。切换到不可信网络前请关闭开关。若手机无法连接，检查访客网络隔离和电脑防火墙。
- **Cloudflare 临时公网**　点「创建并打开」，首次使用会从 Cloudflare 官方 GitHub 下载并校验 cloudflared。分配到的随机 HTTPS 网址会直接显示，点击即可复制。本机验证通过后会自动打开浏览器。若显示「待确认」，通道仍然开放，可点击二维码用手机移动网络测试。用完点「关闭通道」使网址失效，下次创建会生成新网址。

知道网址的人可以访问网站的公开页面和登录入口。请使用强密码，仅向可信的人提供网址。访问流量经过 Cloudflare，资料仍保存在本机。[Quick Tunnels](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/) 用于临时测试，无可用性保证，不支持 SSE，最多同时处理 200 个请求。

## 本机构建

需要 Rust stable、Node.js 24、Python 3.12+ 和 uv。Windows 需要 MSVC C++ 构建工具和 WebView2。macOS 需要 Xcode 命令行工具，Intel Mac 额外需要 Homebrew 的 openssl@3 和 swig 编译原生依赖。在仓库根目录运行以下命令。

```sh
uv python install 3.12
python desktop/prepare.py
python desktop/package.py
```

产物位于 desktop/out。构建会在临时目录运行 npm ci 和前端构建，将独立 Python、后端、简体中文与英文 OCR、FFmpeg 打包。修改前后端源码后可用 `python desktop/prepare.py --sources-only` 复用当前平台的运行时。打包前使用临时资料目录验证服务启动与重启、端口冲突、文件锁、OCR、FFmpeg 和首次设置页。请先退出本机 ARKHAM 以释放测试端口。

GitHub Actions 中手动运行 ARKHAM desktop，可分别构建 Windows x64、macOS Apple Silicon 和 macOS Intel。工作流只上传构建产物，不创建 Release。Windows 包没有发布者签名，Mac 包只有本地临时签名，没有 Developer ID 签名和公证。正式对外分发前需完成相应的签名和平台测试。

## 从工作区自动构建

先按构建说明准备 stage/service，在 desktop 目录执行 `cargo build --locked --release --features live`，将生成的 target/release/ARKHAM.exe 复制到 stage/panel/ARKHAM.exe 后运行。macOS 使用对应无扩展名的二进制。工作区面板需能找到 Node 和 npm。发行包不监听本机源码。

面板在启动时检查离线改动，在运行时监听工作区。修改 frontend/src、static、scripts、依赖清单或构建配置后会自动构建，成功后刷新网页即可，无需重启服务。修改后端时先在临时资料目录验证启动，再短暂重启本机服务。构建失败会保留上一版，具体原因见资料目录的 manager.log。数据库迁移会直接作用于本机资料，测试迁移前请另行完整备份。

更新 Python 依赖需重新准备 stage/service。修改管理进程后需重新启动面板，修改 Rust 或面板界面后需要重新编译桌面程序。发行包按本机构建流程单独生成。
