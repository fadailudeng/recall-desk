# Recall Desk 早期检索原型

**面向常驻个人助理的跨 Agent 记忆检索原型。**

同一个项目可能在多个 Agent 里讨论、实现和测试。Recall Desk 想把这些工作接起来。你说「继续上次那个项目」，助手先知道大概进度。你追问细节，它再去找原始记录。以后也可以把任务交给合适的 Agent，并把核实后的结果记回项目。

**当前可运行的是命令行记忆检索。** 它能导入通用 JSON 消息，做关键词搜索，返回原文和同一会话的相邻消息。可以加载已有摘要，也可以用本机 Ollama 加上向量检索、自动摘要或查询扩写。常驻助手、应用接入和任务派发是后续设计。

## 从记忆到电脑 Bot

最初的想法是把完整对话留在本地。模型每次只读与当前问题有关的几段，有疑问就沿着原来的对话往前后翻。接着给这些记录做一层可搜索的摘要，让助手平时就能记住常用工具和项目进度。等它能从一个项目找到散落在不同 Agent 里的会话，同一套项目记忆也能用来判断该回哪条会话、该找谁继续做。

[阅读原始构想、检索原理与演变过程](../docs/origin.md)

## 快速试用

Python 3.10+，仅使用标准库。仓库里的示例全是虚构数据，可离线运行。

```bash
python evaluate_demo.py
python retriever.py build --corpus examples/corpus.json --summaries-file examples/summaries.json --index index.json
python retriever.py search "sensor_export.py 和 dashboard_publish.py" --index index.json
```

第一条命令验证精确名称、跨会话来源、前后决定和空结果。第三条命令列出匹配的原文，添加 `--json` 可获得结构化结果。

本机已运行 Ollama 并装好 `bge-m3` 时，也可以试混合检索。

```bash
python retriever.py build --corpus examples/corpus.json --embed-model bge-m3 --index index.json
python retriever.py search "谁负责把温湿度数据导出来" --index index.json --mode union
```

导入自己的数据时，每条消息包含 `session`、`speaker`、`text`，还可以提供 `mid`、`date` 和 `time`。摘要通过 `covered` 引用消息编号。检索会标出哪些原文命中不在本轮候选摘要的覆盖范围内。输出索引含原始消息内容，请存到适合本地资料的目录。

## 已经测过什么

本地实验最多在 **8284 条历史记录**上运行。在 12 道难题里，直接扩大候选范围找齐了 **7 道**。保留原候选再用模型补搜，找齐了 **8 道**。

固定检索片段再比较最终回答，8 道证据齐全的题中，Gemma 的关键事实检查通过 **5 道**，DeepSeek V4.1 Flash 通过 **8 道**。查到证据和用好证据，可以分别衡量。

- [设计与路线](../docs/design.md)
- [各轮实验和局限](../docs/experiments.md)
- [合成示例语料](examples/corpus.json)

公开仓库包含检索代码、合成数据和真实实验的汇总数字。个人会话、全量索引和带原文的实验记录保存在本地。
