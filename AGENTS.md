# Arkham Desk 提交与发布

- “commit”只在本地提交。“push”提交当前全部项目改动并推送 main，除非用户指定其他范围或分支。保护个人资料和凭据，普通推送不带标签。
- “发布新版本”等发版请求始终包含先同步全部项目改动。先检查已暂存、未暂存和未跟踪文件，提交全部项目改动并将所有本地提交推送到 main，再执行版本更新和发布。保留个人资料和凭据在本机，无需用户另说 push。
- 仅当用户明确要求发布时才发版。核对远端 main、最新正式版和现有标签，默认递增补丁号，指定版本时按指定值。不覆盖已发布标签。仅当失败任务对应当前发布提交时可直接重跑。
- 同步 VERSION、desktop/Cargo.toml、desktop/Cargo.lock 中 ARKHAM 包及 desktop/tauri.conf.json 的版本，运行 desktop/release.py check 时将 GITHUB_REF_NAME 设为 vX.Y.Z。提交并推送 main。
- 根据上次正式版以来的变更撰写面向用户的中文更新说明，作为附注标签 vX.Y.Z 的正文。打标签前再次确认工作区干净，且本地 HEAD 与远端 main 一致。有新增改动就重新提交、推送并核对。推送或核对失败时不得发版。标签指向已核实的发布提交，单独推送该标签触发 Release 工作流。不要提前创建公开 Release。
- 每次正式发布必须同时提供 Windows x64 安装版与便携版、macOS Apple Silicon（arm64）和 Intel（x86_64）各自的 DMG 与 ZIP。任一平台构建、上传或校验失败时保留草稿，不能降级为仅 Windows 或仅源码发布。
- 等待 Release 工作流结束，低频查看状态。确认最新正式版、标签提交、Windows 安装版和便携版、两种 Mac 架构的 DMG 和 ZIP、SHA256SUMS.txt 以及公开下载链接。报告结果和未通过的检查。失败时检查对应步骤，保留上一正式版。
