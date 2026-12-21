# Arkham Desk 提交与发布

- “commit”只在本地提交。“push”提交当前全部项目改动并推送 main，除非用户指定其他范围或分支。保护个人资料和凭据，普通推送不带标签。
- 仅当用户明确要求发布时才发版。核对远端 main、最新正式版和现有标签，默认递增补丁号，指定版本时按指定值。已有同版本失败任务优先修复或重跑，不覆盖已发布标签。
- 同步 VERSION、desktop/Cargo.toml、desktop/Cargo.lock 中 ARKHAM 包及 desktop/tauri.conf.json 的版本，运行 desktop/release.py check 时将 GITHUB_REF_NAME 设为 vX.Y.Z。提交并推送 main。
- 根据上次正式版以来的变更撰写面向用户的中文更新说明，作为附注标签 vX.Y.Z 的正文。标签指向已推送的发布提交，单独推送该标签触发 Release 工作流。不要提前创建公开 Release。
- 等待 Release 工作流结束，低频查看状态。确认最新正式版、标签提交、Windows 安装版和便携版、两种 Mac 架构的 DMG 和 ZIP、SHA256SUMS.txt 以及公开下载链接。报告结果和未通过的检查。失败时检查对应步骤，保留上一正式版。
