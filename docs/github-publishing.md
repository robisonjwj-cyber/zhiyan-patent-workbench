# GitHub 源码与软件下载发布

用户选择公开源码和下载包，GitHub账号为 `robisonjwj-cyber`，仓库名为 `zhiyan-patent-workbench`，自有代码与原创图标授权为 GPL-3.0-only。发布地址：https://github.com/robisonjwj-cyber/zhiyan-patent-workbench 。实际公开状态以远端仓库及 Releases 为准。

## 需要确定

1. 目标仓库：`robisonjwj-cyber/zhiyan-patent-workbench`，源码分支使用 `main`，Windows 下载包作为 Releases 附件。
2. 如需要个人或组织署名，提供希望公开的作者名；当前 package.json 作者为 Local Patent Workbench。根 LICENSE 已使用 GNU 发布的 GPLv3 完整文本，package.json 与锁文件声明 GPL-3.0-only；第三方许可证继续独立保留。
3. GitHub 登录授权。通过客户端连接或浏览器登录，不要在聊天里发送密码、Token 或模型 API Key。

## 发布结构

- 仓库保存源码、依赖锁文件、图标源文件、使用说明及第三方归属文件。
- 大型 EXE 作为 Releases 下载附件发布，不提交进源码仓库。当前 .gitignore 已排除 release、outputs、node_modules、.env 和本地数据目录。
- 上线前检查实际提交文件及历史，排除真实专利资料、个人凭证和测试录屏。仅凭 .gitignore 不能证明历史没有敏感文件。
- 完成来源和依赖许可证复核，保留 resources/patent-skill 与 resources/third-party 的原许可证；本项目的许可不能替代这些组件的许可。

## 操作顺序

1. 在 GitHub 新建 Public 空仓库。导入现有本地 Git 项目时，不在网页重复初始化 README、.gitignore 或 LICENSE。
2. 完成本地说明、实际提交与历史检查及第三方许可复核后，将源码推送到仓库。0.4.3公开下载包已经重新构建，包含GPL完整LICENSE，许可元数据及SHA-256校验文件同步更新。可运行 `node scripts/audit-publication.mjs` 对全部本地Git引用的历史对象进行常见密钥模式及敏感文件名扫描；该检查不保证识别所有敏感信息。
3. 为已验证的提交创建版本标签，在 Releases 中选择 Draft a new release，填入版本及更新说明。
4. 添加对应的 Windows EXE 和 SHA-256 校验文件，先保存草稿检查，最后发布。用户从 Releases 下载 EXE；开发者从 Code 获取源码。

当前程序是 Windows x64 便携版，下载后直接运行，无需安装 Node.js。未配置代码签名证书；公开发布不自动消除 Windows 的未知发布者提示。普通用户仍需填写自己的模型 API，发布包不应包含开发者的 API 配置。

## 官方说明

- [创建仓库](https://docs.github.com/en/repositories/creating-and-managing-repositories/creating-a-new-repository)
- [创建 Release 并添加下载附件](https://docs.github.com/en/repositories/releasing-projects-on-github/managing-releases-in-a-repository)
- [选择许可证](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/licensing-a-repository)

本文件是发布步骤说明，不表示许可证或敏感信息审查已经完成。
