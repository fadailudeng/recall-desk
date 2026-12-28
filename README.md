# Recall Desk

**给 DeepSeek Harness（DSH）用的跨会话记忆插件。** 换个对话，接着上次的项目继续聊。

**0.6.2**　[下载桌面版插件 ZIP](https://github.com/fadailudeng/recall-desk/releases/download/v0.6.2/recall-desk-dsh-0.6.2.zip)　·　[下载命令行安装包](https://github.com/fadailudeng/recall-desk/releases/download/v0.6.2/recall-desk-dsh-0.6.2.tgz)　·　[版本说明与校验值](https://github.com/fadailudeng/recall-desk/releases/tag/v0.6.2)　·　[使用手册](docs/usage.md)

比如，项目最初用 CSV 导出，后来为了保留多个工作表改用 Excel。新开对话，助手可以接着最新方案聊。追问“当时为什么改”，它还能回查原话。

**[下载 40 秒演示（MP4 · 23.5 MB）](https://github.com/fadailudeng/recall-desk/releases/download/v0.6.2/Recall-Desk-0.6.2-Demo.mp4)**　·　[查看万轮检索结果和已知限制](https://github.com/fadailudeng/recall-desk/blob/main/docs/verification-0.6.2.md)

[![五级记忆预览，从新对话里的个人偏好，到项目改用 Excel 的原因和最初的 CSV 导出原话。点击下载完整演示。](docs/images/demo-0.6.2.webp)](https://github.com/fadailudeng/recall-desk/releases/download/v0.6.2/Recall-Desk-0.6.2-Demo.mp4)

## 同一件事，提过几次？发生几次？

假设你在不同对话里说了下面这些话。

| 用户原话 | 模型对事件的判断 | 累计提及 | 累计发生 |
| --- | --- | ---: | ---: |
| 昨天导出短片时崩溃了一次。 | 新发生 | 1 | 1 |
| 我刚才说的就是昨天那次。 | 重述 | 2 | 1 |
| 同一件事今天又发生了两次。 | 新发生两次 | 3 | 3 |
| 我已经换了驱动，准备再试。 | 进展 | 4 | 3 |

这是示例。判断交给当前对话模型，插件按用户原句和已关联的来源记账。无法确定时只保留可回查的原话，先不加次数。识别为只读的追问不会被当作一次新的确认。模型可能误判，重要记录可以打开变化过程核对。

## 安装 0.6.2

**直接用仓库地址安装**　打开 DSH 的 **插件 → 添加插件 → 安装第三方插件**，在“包名或地址”里粘贴下面这行，点击 **安装**。这种方式跟随仓库默认分支。

```text
https://github.com/fadailudeng/recall-desk
```

**用 ZIP 安装**　下载上面的 ZIP，完整解压到准备长期保留的目录。在同一个输入框粘贴解压后 `recall-desk-dsh` 文件夹的完整路径。打开该文件夹应该能直接看到 `package.json` 和 `cordis.patch.yml`。本地目录安装后请保留这个文件夹。

按 DSH 提示重启，打开 **设置 → Recall Desk** 即可。想让助手了解安装前的聊天，点 **记忆库 → 一键导入旧会话**。默认扫描本机全部工作区，也可只选当前工作区。重复导入会跳过已有回合。原话按原工作区保存，导入过程不调用模型。

<details>
<summary>命令行安装、兼容性与旧版升级</summary>

准备好 `recall-desk-dsh-0.6.2.tgz` 后，在下载目录打开终端。先启动过一次 DSH 桌面版，然后完全退出，再运行下面的命令。

```powershell
dsh plugin --profile desktop add ./recall-desk-dsh-0.6.2.tgz --prefer-offline
```

插件需要 Node.js 24 或更新版本，声明支持的 DSH 范围为 `>=0.2.2-rc.5 <0.4.0`。无需额外 npm 运行依赖，也无需安装 Ollama。本地包仍可能触发 DSH 检查其他已装插件的依赖，缺少缓存时请允许联网。

**升级旧版**　先完全退出 DSH 并备份记忆数据目录。保留原来的 `dataDir`，再更新插件。如桌面端提示已安装，按宿主提示先卸载旧插件再安装。避免同时运行两份插件写入同一数据库。首次加载会在本机补充索引，原有记录无需重复导入。

**下载备用入口**　[仓库中的安装包](https://github.com/fadailudeng/recall-desk/tree/v0.6.2/dist) · [SHA-256 校验文件](https://github.com/fadailudeng/recall-desk/releases/download/v0.6.2/SHA256SUMS.txt)

</details>

## 试一次跨会话记忆

1. 在一个工作区告诉助手“请记住，风铃项目每周用 ZIP 归档”。
2. 在同一工作区新开对话，说“风铃项目改用 tar.gz 归档，因为需要保留 Linux 启动脚本的执行权限”。
3. 再开一个对话，问“风铃项目用什么格式归档？为什么改过？”。
4. 打开 **设置 → Recall Desk → 预览**，在四级看变化过程，在五级查原话。预览在本机运行，不消耗模型额度。

| 记忆库与旧会话导入 | 四级预览与决策变化 |
|:---:|:---:|
| [![查看记忆条目、来源与一键导入入口](docs/images/memory.png)](docs/images/memory.png) | [![回顾风铃项目从 ZIP 改成 tar.gz 的过程](docs/images/timeline.png)](docs/images/timeline.png) |

## 助手会读到多少

默认每轮先带入少量个人偏好和项目线索，再由当前模型按需跳级。下表是**同一轮记忆正文的累计上限**，各层可以调整。

| 层级 | 内容 | 默认上限（估算 token） |
|---|---|---:|
| 1 · 认知 | 常用偏好和重要线索 | 500 |
| 2 · 经历 | 技能、习惯和近期经历 | 1,500 |
| 3 · 项目 | 目标、当前决定和进度 | 3,000 |
| 4 · 经过 | 历次变化、理由和来源 | 6,000 |
| 5 · 原文 | 原始对话、相邻回合及分页 | 10,000 |

- **追问和确认**　“我上次怎么做的？”只用于回查。“对，我确认上次用的是这个办法”可以成为新的依据。识别可能出错，建议核对判断记录。
- **重复和变化**　同一件事提过几次、实际发生几次分开统计。模型可以关联不同说法，保留变更前的记录。
- **时效和遗忘**　过期日程和已解决的问题退出主动概要，历史仍可搜索。可手动改截止时间、问题进度、重要度和遗忘速度。
- **判断和复查**　在用量栏点 **判断记录** 查看不记、新增、更新和重复。模型未提交有效判断时，符合条件的回合进入待复查列表。复查默认手动。
- **用量**　工具定义、全局指令、模型输出和工具调用后的继续生成也会产生开销。开启 DeepSeek Flash 批量复查会另外发送请求。可选本机 Ollama 复查和 BGE-M3 检索。

## 数据和隐私

开启归档后，插件在本机保存明文 SQLite。默认数据库是 `~/.dsh/recall-desk/chat-memory.sqlite3`。设置过路径时，优先使用 `RECALL_DESK_DSH_DATA_DIR`，其次是插件 `dataDir`，再其次是 `DSH_HOME` 下的 `recall-desk`。

- 个人概要默认按工作区隔离。使用云端模型时，带入的记忆和工具查询结果会随请求发给该模型。
- 以 `/no-memory` 开头，可以跳过本轮插件归档和记忆带入。请勿在聊天中粘贴真实密钥。
- 暂停使用可以恢复。彻底删除需核对关联范围，只影响本插件数据库，DSH 原始日志和外部备份仍存在。
- 模型可能漏记、误判或错误关联。重要信息请核对原话，必要时手动编辑。

[完整使用手册](docs/usage.md) · [0.6.2 更新与限制](https://github.com/fadailudeng/recall-desk/blob/main/docs/release-0.6.2.md) · [反馈问题](https://github.com/fadailudeng/recall-desk/issues)

## 开发与验证

在仓库根目录运行。以下命令只用合成数据。

```powershell
npm test
npm run bench
node ./test/tier-bench.js 100000
npm run bench:local
```

使用命令行补导历史时执行 `node backfill.js <记忆数据目录> [DSH 会话目录]`。保留原数据目录，脚本按会话与回合去重，支持普通 JSONL 和 Zstandard 压缩日志。

[设计与路线](https://github.com/fadailudeng/recall-desk/blob/v0.6.2/docs/design.md) · [早期构想](https://github.com/fadailudeng/recall-desk/blob/v0.6.2/docs/origin.md) · [检索原型](https://github.com/fadailudeng/recall-desk/tree/v0.6.2/prototype) · [历次验证与实验](https://github.com/fadailudeng/recall-desk/tree/main/docs)
