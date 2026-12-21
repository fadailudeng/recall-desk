# Recall Desk

**面向常驻个人助理的本地记忆与跨 Agent 协作项目。**

当前版本提供可以安装到 DeepSeek Harness (DSH) 的记忆插件。它自动归档聊天、回查以前的会话、导入旧聊天，并允许当前 Agent 自己整理有用的笔记。

最初的目标是让助手平时了解用户和项目的大概情况，需要细节时再回查历史原文。长期希望将这套记忆接入不同的 Agent，让常驻助手可以了解项目进度、定位原来的会话，并协助接续工作。

[阅读记忆方案的原理和演变过程](docs/origin.md)

## 当前版本

`recall-desk-dsh` 0.2.0

- 自动记录 DSH 聊天正文、工作区、会话 ID、回合编号及时间。
- 一次性导入 DSH 历史会话，使用原会话与原回合编号去重。
- 使用 SQLite FTS5 建立关键词索引，可选本机 Ollama 的 `bge-m3` 进行混合检索。
- 默认自动回查当前工作区。明确要求时可以搜索所有工作区，并定位到原会话。
- 当前 DSH 模型可通过工具查找记忆、读取邻近回合、整理简短笔记。

## 安装 DSH 插件

需要 Node.js 24 或更新版本。插件声明支持 `>=0.2.2-rc.5 <0.3.0` 的 DSH 宿主接口，使用 Node 内置 SQLite 等模块。

下载或克隆本仓库。

```bash
git clone https://github.com/fadailudeng/recall-desk.git
```

打开 DeepSeek Harness 桌面版，在 **插件 → 添加插件** 里选择克隆或解压后的仓库根目录，再启用 **recall-desk-dsh**。开启一个新会话开始使用。如插件页要求重启，重开 DSH。

也可以使用[打包好的插件](dist/recall-desk-dsh-0.2.0.tgz)，在仓库根目录运行下面的命令安装到 desktop 配置。

```powershell
dsh plugin --profile desktop add ./dist/recall-desk-dsh-0.2.0.tgz
```

## 一次性导入旧会话

在仓库根目录打开 PowerShell，执行下面的命令。

```powershell
$recallDshDir = if ($env:DSH_HOME) { $env:DSH_HOME } else { Join-Path $HOME '.dsh' }
$recallDataDir = if ($env:RECALL_DESK_DSH_DATA_DIR) { $env:RECALL_DESK_DSH_DATA_DIR } else { Join-Path $recallDshDir 'recall-desk' }
node ./backfill.js $recallDataDir
```

第一个参数是插件使用的数据目录。如果在插件配置中设置了 `dataDir`，请把同一个目录传给导入脚本。可加第二个参数指定 DSH 的 `sessions` 目录。脚本会读取每个会话的最新日志格式，保留原始会话与轮次，建立关键词索引。重复执行会自动跳过已存在的回合并保留已有笔记。

## 快速体验

1. 在一个工作区发「请记住，温室周报用 ZIP 归档」。再发「更正一下，归档改用 tar.gz，请把这个决定整理进 Recall Desk」。
2. 在同一个工作区打开新会话，问「上次确认的温室归档格式是什么？」。
3. 需要核对细节时，可以说「用 Recall Desk 找到当时更正的原文，告诉我源会话和回合」。
4. 跨工作区查找时，可以说「用 Recall Desk 搜索所有工作区」。

本机已安装并运行 Ollama 的 `bge-m3` 时，可以让 Agent 进行语义搜索。关键词检索可以独立使用。

## 原理

聊天按回合归档到 SQLite，原文、时间、会话和工作区一起保存。关键词索引使用中文字符对、英文词与文件名，语义搜索按需生成向量。当前模型还可以将已确认的事实或决定整理成短笔记，随原文保存。

自动回忆根据本轮用户消息检索当前工作区的其他会话，带回至多两段历史资料。需要继续查找时，Agent 能主动调用工具生成搜索词、检索新的候选，再按原始会话和回合读取邻近记录。

| 工具 | 功能 |
|---|---|
| `recall_desk_list` | 列出已归档的近期会话 |
| `recall_desk_search` | 检索原文与笔记，可选语义搜索 |
| `recall_desk_read` | 指定会话和回合，回看前后内容 |
| `recall_desk_remember` | 整理有用的事实、决定和待办 |

列表、检索及原文回读支持 `scope: all`，用于明确要求的跨工作区查询。

## 本地数据

默认数据库为 `~/.dsh/recall-desk/chat-memory.sqlite3`，设置 `DSH_HOME` 时使用对应目录下的 `recall-desk`。可以用插件的 `dataDir` 配置或 `RECALL_DESK_DSH_DATA_DIR` 环境变量指定绝对路径。已有归档的用户可以继续指定原来的数据目录。`automaticRecall` 控制自动回查。

归档和导入在本地完成。附件、工具详情、思考内容以及子代理日志仍可通过 DSH 原会话查看。如果当前 DSH 使用云端模型，它取回的记忆片段会随相应模型请求发送。

## 项目历史与实验

早期通用 JSON 检索原型及合成示例仍可运行。进入 `prototype/` 后可以使用 Python 3.10+ 直接运行 `python evaluate_demo.py`。

- [原型使用说明](prototype/README.md)
- [从记忆检索到电脑 Bot 的最初构想](docs/origin.md)
- [系统设计与后续方向](docs/design.md)
- [检索实验与 DSH 插件验证](docs/experiments.md)

长期个人概要、项目状态、任务派发和常驻桌面助手是后续研究方向。
