"""Recall Desk 的本地聊天记忆检索工具。

纯标准库，不依赖第三方包。摘要层可选 —— 不给摘要就是一版关键词检索，
给了摘要才启用「摘要优先 + 原文复核」。

作为库用：
    from retriever import Index, build_index, search
    idx = build_index(messages)                 # messages: list[dict]
    hit = search("上次那个备份方案", idx)        # 返回该读哪些消息
    for m in hit["messages"]: print(m["text"])

作为命令行用（见 说明.md）：
    python retriever.py build --corpus examples/corpus.json --index index.json
    python retriever.py search "sensor_export.py" --index index.json
"""

import argparse
import json
import math
import re
import sys
from collections import Counter
from pathlib import Path

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")

CJK = r"[\u4e00-\u9fff]"


# ------------------------------------------------------------------ 分词

def tokenize(text: str) -> list[str]:
    """中文取字符 bigram，英文数字按整词再按分隔符拆。不需要分词库。"""
    text = text.lower()
    latin = []
    for word in re.findall(r"[a-z0-9_.\\/:+-]+", text):
        latin.append(word)
        latin.extend(p for p in re.split(r"[_.\\/:+-]+", word) if len(p) > 1)
    cjk = "".join(re.findall(CJK, text))
    grams = [cjk[i:i + 2] for i in range(len(cjk) - 1)]
    if len(cjk) == 1:
        grams = [cjk]
    return [t for t in latin + grams if t]


# ------------------------------------------------------------------ BM25

class BM25:
    """BM25 + 稀有词过滤。

    小语料里「项目」「什么」这类高频词会让不相关的文档得分进榜。
    做法：每个查询至少命中一个稀有词（df/N < rare_ratio）才算有效命中；
    查询本身没有稀有词时不过滤，退化为普通 BM25。
    """

    def __init__(self, docs: list[tuple[str, str]], k1: float = 1.5, b: float = 0.75,
                 rare_ratio: float = 0.25):
        self.ids = [d[0] for d in docs]
        self.tokens = [tokenize(d[1]) for d in docs]
        self.freqs = [Counter(t) for t in self.tokens]
        self.lens = [len(t) for t in self.tokens]
        self.avg = sum(self.lens) / max(1, len(self.lens))
        self.df = Counter()
        for tokens in self.tokens:
            for term in set(tokens):
                self.df[term] += 1
        self.n = len(docs)
        self.k1, self.b = k1, b
        self.rare_ratio = rare_ratio

    def idf(self, term: str) -> float:
        df = self.df.get(term, 0)
        return math.log(1 + (self.n - df + 0.5) / (df + 0.5))

    def is_rare(self, term: str) -> bool:
        return self.df.get(term, 0) / max(self.n, 1) < self.rare_ratio

    def search(self, query: str, k: int = 5, min_rare: int = 1,
               min_ratio: float = 0.3) -> list[tuple[str, float]]:
        """min_ratio：只保留得分不低于最高分该比例的命中，砍掉「只蒙到一个通用词」的噪声。"""
        terms = tokenize(query)
        if not terms:
            return []
        rare = {t for t in terms if self.is_rare(t)}
        scored = []
        for i, freq in enumerate(self.freqs):
            if rare and sum(1 for t in rare if freq.get(t)) < min_rare:
                continue
            score = 0.0
            norm = 1 - self.b + self.b * self.lens[i] / max(self.avg, 1e-9)
            for term in terms:
                f = freq.get(term, 0)
                if f:
                    score += self.idf(term) * f * (self.k1 + 1) / (f + self.k1 * norm)
            if score > 0:
                scored.append((self.ids[i], score))
        if not scored:
            return []
        scored.sort(key=lambda x: -x[1])
        cutoff = scored[0][1] * min_ratio
        return [item for item in scored if item[1] >= cutoff][:k]


# ------------------------------------------------------------------ 索引

def message_id(message: dict, fallback: int) -> str:
    session = str(message.get("session", "S0"))
    seq = message.get("seq")
    return f"{session}#{seq if seq is not None else fallback}"


def normalize(messages: list[dict]) -> list[dict]:
    """补齐 mid / 日期 / 时间字段，保持传入顺序。"""
    out, per_session = [], Counter()
    for i, raw in enumerate(messages):
        item = dict(raw)
        item.setdefault("session", "S0")
        item.setdefault("date", "")
        item.setdefault("clock", item.get("time", ""))
        item.setdefault("speaker", "用户")
        item["text"] = str(item.get("text", "")).strip()
        per_session[item["session"]] += 1
        item["mid"] = item.get("mid") or message_id(item, per_session[item["session"]] - 1)
        out.append(item)
    return out


class Index:
    def __init__(self, messages: list[dict], summaries: list[dict] | None = None,
                 vectors: list[tuple[float, ...]] | None = None, embed: dict | None = None):
        self.messages = normalize(messages)
        self.summaries = summaries or []
        self.by_mid = {m["mid"]: m for m in self.messages}
        self.order = {m["mid"]: i for i, m in enumerate(self.messages)}
        self.msg_bm25 = BM25([(m["mid"], f"{m['text']} {m['speaker']} {m['session']}")
                              for m in self.messages])
        self.sum_bm25 = None
        self.sum_by_sid = {s["sid"]: s for s in self.summaries}
        if self.summaries:
            self.sum_bm25 = BM25([(s["sid"], f"{s.get('topic', '')} {s.get('text', '')}")
                                  for s in self.summaries])
        # 语义层：向量与消息按下标一一对应
        self.vectors = vectors
        self.embed = embed or {}
        self.vec_ids = [m["mid"] for m in self.messages] if vectors else None

    # -- 检索
    def search_summaries(self, query: str, k: int = 3):
        if not self.sum_bm25:
            return []
        return [(self.sum_by_sid[sid], score) for sid, score in self.sum_bm25.search(query, k)]

    def search_messages(self, query: str, k: int = 3, min_ratio: float = 0.3):
        return [(self.by_mid[mid], score) for mid, score in
                self.msg_bm25.search(query, k, min_ratio=min_ratio)]

    def search_semantic(self, query: str, k: int = 10):
        """向量检索。没有向量层或模型不在线时返回空，调用方自动退回关键词。"""
        if not self.vectors or not self.embed.get("model"):
            return []
        try:
            query_vector = embed_texts([query], self.embed["model"])[0]
        except SystemExit:
            return []
        return cosine_top(query_vector, self.vectors, self.vec_ids, k)

    def search_union(self, query: str, k: int = 3, min_ratio: float = 0.3, depth: int = 2):
        """合并两路候选，优先保留同时命中的记录。"""
        keyword = self.search_messages(query, k * depth, min_ratio)
        semantic = self.search_semantic(query, k * depth)
        if not semantic:
            return keyword[:k], "keyword"

        kw_rank = {m["mid"]: r for r, (m, _) in enumerate(keyword)}
        se_rank = {mid: r for r, (mid, _) in enumerate(semantic)}
        candidates = set(kw_rank) | set(se_rank)

        def order(mid):
            both = 0 if (mid in kw_rank and mid in se_rank) else 1
            best = min(kw_rank.get(mid, 10 ** 6), se_rank.get(mid, 10 ** 6))
            return (both, best, self.order[mid])

        ordered = sorted(candidates, key=order)[: k * 2]
        return [(self.by_mid[mid], 1.0) for mid in ordered], "union"

    def search_hybrid(self, query: str, k: int = 3, min_ratio: float = 0.3, depth: int = 3,
                      semantic_weight: float = 2.5):
        """关键词与语义加权融合，默认语义权重为 2.5。"""
        keyword = self.search_messages(query, k * depth, min_ratio)
        semantic = self.search_semantic(query, k * depth)
        if not semantic:
            return keyword[:k], "keyword"
        fused = rrf_fuse([(m["mid"], s) for m, s in keyword], semantic,
                         weights=[1.0, semantic_weight])
        return [(self.by_mid[mid], score) for mid, score in fused[:k]], "hybrid"

    def covered_by(self, summaries: list[dict]) -> set[str]:
        out = set()
        for s in summaries:
            out.update(s.get("covered", []))
        return out

    def neighbors(self, message: dict, cap: int = 1) -> list[dict]:
        """同一会话内前后各 cap 条，不跨会话。"""
        rows = [m for m in self.messages if m["session"] == message["session"]]
        pos = next((i for i, m in enumerate(rows) if m["mid"] == message["mid"]), None)
        if pos is None:
            return [message]
        return rows[max(0, pos - cap): pos + cap + 1]

    # -- 序列化
    def to_dict(self) -> dict:
        return {"messages": self.messages, "summaries": self.summaries, "embed": self.embed}

    @classmethod
    def from_dict(cls, data: dict, base_dir=None) -> "Index":
        embed = data.get("embed") or {}
        vectors = None
        if embed.get("file"):
            path = Path(embed["file"])
            if not path.is_absolute() and base_dir:
                path = Path(base_dir) / path
            if path.exists():
                vectors = load_vectors(path, embed.get("dim", 0), embed.get("count", 0))
        return cls(data.get("messages", []), data.get("summaries", []), vectors, embed)


def build_index(messages: list[dict], summaries: list[dict] | None = None) -> Index:
    return Index(messages, summaries)


# ------------------------------------------------------------------ 语义层（可选，需 Ollama + 嵌入模型）

EMBED_BASE = "http://127.0.0.1:11434"


def embed_texts(texts: list[str], model: str, base: str = EMBED_BASE,
                batch: int = 32, timeout: float = 300, verbose: bool = False) -> list[list[float]]:
    """批量取向量。Ollama 的 /api/embed 支持数组输入。"""
    from urllib.request import ProxyHandler, Request, build_opener

    out = []
    opener = build_opener(ProxyHandler({}))
    for start in range(0, len(texts), batch):
        chunk = texts[start:start + batch]
        body = json.dumps({"model": model, "input": chunk}).encode("utf-8")
        request = Request(base + "/api/embed", data=body,
                          headers={"Content-Type": "application/json"})
        try:
            with opener.open(request, timeout=timeout) as response:
                data = json.load(response)
        except Exception as exc:  # noqa: BLE001
            raise SystemExit(f"取向量失败（{model}）：{exc}\n先确认 Ollama 在跑、模型已 pull。")
        vectors = data.get("embeddings") or []
        if not vectors:
            raise SystemExit(f"接口没返回向量，检查模型名是否正确：{model}")
        out.extend(vectors)
        if verbose:
            print(f"  向量 {min(start + batch, len(texts))}/{len(texts)}", flush=True)
    return out


def save_vectors(path, vectors: list[list[float]]) -> None:
    """存成 float32 二进制，8107 × 1024 维约 33MB。"""
    import struct
    dim = len(vectors[0]) if vectors else 0
    with open(path, "wb") as handle:
        for vector in vectors:
            handle.write(struct.pack(f"<{dim}f", *vector))


def load_vectors(path, dim: int, count: int) -> list[tuple[float, ...]]:
    import struct
    raw = Path(path).read_bytes()
    fmt = f"<{dim}f"
    size = struct.calcsize(fmt)
    return [struct.unpack_from(fmt, raw, i * size) for i in range(min(count, len(raw) // size))]


def cosine_top(query_vector: list[float], matrix: list[tuple[float, ...]],
               ids: list[str], k: int = 10) -> list[tuple[str, float]]:
    """纯 Python 点积。向量已归一化，点积即余弦。8107 条约 1~2 秒。"""
    qnorm = math.sqrt(sum(x * x for x in query_vector)) or 1.0
    q = [x / qnorm for x in query_vector]
    scored = []
    for rid, vector in zip(ids, matrix):
        if len(vector) != len(q):
            continue
        score = 0.0
        for a, b in zip(q, vector):
            score += a * b
        scored.append((rid, score))
    scored.sort(key=lambda x: -x[1])
    return scored[:k]


def rrf_fuse(*rankings: list[tuple[str, float]], k: int = 60,
             weights: list[float] | None = None) -> list[tuple[str, float]]:
    """Reciprocal Rank Fusion：按名次融合多路结果。

    weights 用来给不同路径不同话语权。实测语义路比关键词路准得多，
    等权融合会让关键词路的噪声把正确答案挤下去，所以默认语义权重更高。
    """
    weights = weights or [1.0] * len(rankings)
    scores = {}
    for weight, ranking in zip(weights, rankings):
        for rank, (rid, _) in enumerate(ranking):
            scores[rid] = scores.get(rid, 0.0) + weight / (k + rank + 1)
    return sorted(scores.items(), key=lambda x: -x[1])



# ------------------------------------------------------------------ 查询改写（治概念映射）

EXPAND_SYSTEM = (
    "你是检索词扩写器。用户会问一件过去的事，你要把问题改写成 3 条短查询，"
    "用聊天记录里可能出现的说法。规则：每条 4~14 个字；不要问句、不要解释；"
    "专有名词可以给英文/原名（如 Unity、Ollama、GitHub）；同义说法也要给一条。"
    '只输出 JSON：{"queries":["...","...","..."]}'
)


def expand_query(query: str, model: str, base: str = EMBED_BASE, timeout: float = 180) -> list[str]:
    """让本地小模型把问句改写成几条检索词。失败返回空列表，调用方退化为单查询。"""
    from urllib.request import ProxyHandler, Request, build_opener

    body = json.dumps({
        "model": model,
        "messages": [{"role": "system", "content": EXPAND_SYSTEM},
                     {"role": "user", "content": query}],
        "stream": False,
        "think": False,   # 不关掉的话 gemma4 会把 token 全用在思考里，content 为空
        "options": {"temperature": 0.1, "num_ctx": 2048, "num_predict": 220},
    }).encode("utf-8")
    request = Request(base + "/api/chat", data=body, headers={"Content-Type": "application/json"})
    try:
        with build_opener(ProxyHandler({})).open(request, timeout=timeout) as response:
            text = json.load(response).get("message", {}).get("content", "")
        data = json.loads(strip_fence(text))
        queries = [str(x).strip() for x in data.get("queries", []) if str(x).strip()]
        return [q for q in queries if q != query][:3]
    except Exception:  # noqa: BLE001
        return []


def search(query: str, index: Index, top_summary: int = 3, top_msg: int = 3, cap: int = 2,
           min_ratio: float = 0.3, mode: str = "auto",
           expand_model: str = "", expanded: list[str] | None = None) -> dict:
    """先摘要、再原文、再区间覆盖检查。

    三条都在做同一件事：确保「摘要命中」不会替代「原文命中」。
      - 摘要层取 top_summary 条候选
      - 原文层独立检索 top_msg 条（不依赖摘要）；有向量层时用关键词+语义的 RRF 融合
      - 原文命中若不在候选摘要的覆盖区间内 → 记为 uncovered，强制带回原文
    """
    shut = [s for s, _ in index.search_summaries(query, top_summary)]
    covered = index.covered_by(shut)

    if mode == "keyword":
        mhits, used = [m for m, _ in index.search_messages(query, top_msg, min_ratio)], "keyword"
    elif mode == "semantic":
        pairs = index.search_semantic(query, top_msg)
        if pairs:
            mhits, used = [index.by_mid[mid] for mid, _ in pairs], "semantic"
        else:
            mhits, used = [m for m, _ in index.search_messages(query, top_msg, min_ratio)], "keyword"
    elif mode == "hybrid":
        mhits, used = [m for m, _ in index.search_hybrid(query, top_msg, min_ratio)[0]], "hybrid"
    elif mode == "union":
        mhits, used = [m for m, _ in index.search_union(query, top_msg, min_ratio)[0]], "union"
    else:  # auto：有向量层就两路并集召回
        pairs, used = index.search_union(query, top_msg, min_ratio)
        mhits = [m for m, _ in pairs]

    # 查询改写：原查询 + 扩写词各跑一次，取并集（原查询的命中优先）
    if expand_model or expanded:
        variants = list(expanded or [])
        if expand_model:
            variants = expand_query(query, expand_model) or variants
        if variants:
            seen = {m["mid"] for m in mhits}
            extra = []
            for variant in variants:
                for m, _ in index.search_union(variant, max(2, top_msg - 1), min_ratio)[0]:
                    if m["mid"] not in seen:
                        seen.add(m["mid"])
                        extra.append(m)
            if extra:
                mhits = mhits + extra[:top_msg + 1]
                used = f"{used}+改写{len(variants)}"

    uncovered = [m["mid"] for m in mhits if m["mid"] not in covered]

    keep: dict[str, dict] = {}
    for message in mhits:
        for near in index.neighbors(message, cap):
            keep[near["mid"]] = near

    picked = sorted(keep.values(), key=lambda m: index.order.get(m["mid"], 0))
    return {
        "query": query,
        "messages": picked,
        "summaries": shut,
        "uncovered": uncovered,
        "mode": used,
        "note": f"[{used}] 摘要 {len(shut)} 条 / 原文命中 {len(mhits)} 条 / 摘要未覆盖 {len(uncovered)} 条",
    }


def render(hit: dict) -> str:
    lines = [f"# {hit['query']}", f"# {hit['note']}", ""]
    for m in hit["messages"]:
        stamp = " ".join(x for x in (m.get("session"), m.get("date"), m.get("clock")) if x)
        lines.append(f"[{stamp} {m.get('speaker')}] {m['text']}")
    if hit["uncovered"]:
        lines.append("")
        lines.append("# 以下原文命中不在本轮候选摘要的覆盖范围内")
        lines.append("  " + ", ".join(hit["uncovered"]))
    return "\n".join(lines)


# ------------------------------------------------------------------ 摘要层（可选，需 Ollama）

SUMMARY_PROMPT = (
    "你是聊天记录的摘要器。只输出 JSON，不要解释、不要 markdown 围栏。"
    '格式：{"topic":"不超过15字的主题","facts":["关键事实，含路径/数字/日期/名称"],'
    '"open":["未完成或待定的事"]}。facts 最多 4 条，每条不超过 40 字。'
)


def ollama_chat(prompt: str, system: str, model: str, base: str = "http://127.0.0.1:11434",
                timeout: float = 300) -> str:
    from urllib.request import ProxyHandler, Request, build_opener
    body = json.dumps({
        "model": model,
        "messages": [{"role": "system", "content": system}, {"role": "user", "content": prompt}],
        "stream": False,
        "think": False,
        "options": {"temperature": 0.1, "num_ctx": 4096, "num_predict": 300},
    }).encode("utf-8")
    request = Request(base + "/api/chat", data=body, headers={"Content-Type": "application/json"})
    with build_opener(ProxyHandler({})).open(request, timeout=timeout) as response:
        return json.load(response).get("message", {}).get("content", "")


def strip_fence(text: str) -> str:
    text = text.strip()
    if text.startswith("```"):
        text = text.split("\n", 1)[-1]
        if text.rstrip().endswith("```"):
            text = text.rstrip()[:-3]
    start, end = text.find("{"), text.rfind("}")
    return text[start:end + 1] if 0 <= start < end else text


def build_summaries(index: Index, model: str, group: int = 3, verbose: bool = True) -> list[dict]:
    """按会话每 group 条生成一条摘要，记录它覆盖的消息区间。"""
    summaries = []
    sessions = list(dict.fromkeys(m["session"] for m in index.messages))
    for session in sessions:
        rows = [m for m in index.messages if m["session"] == session]
        for i in range(0, len(rows), group):
            chunk = rows[i:i + group]
            body = "\n".join(f"[{k + 1}] {m.get('speaker')}: {m['text']}" for k, m in enumerate(chunk))
            try:
                data = json.loads(strip_fence(ollama_chat(f"总结这段对话：\n{body}", SUMMARY_PROMPT, model)))
                topic = str(data.get("topic", ""))
                facts = [str(x) for x in data.get("facts", [])][:4]
                opens = [str(x) for x in data.get("open", [])][:3]
            except Exception as exc:  # noqa: BLE001
                if verbose:
                    print(f"  摘要失败 {chunk[0]['mid']}: {exc}", file=sys.stderr)
                topic, facts, opens = "（摘要生成失败）", [], []
            summaries.append({
                "sid": f"{chunk[0]['mid']}..{chunk[-1]['mid']}",
                "session": session,
                "covered": [m["mid"] for m in chunk],
                "topic": topic,
                "facts": facts,
                "open": opens,
                "text": " | ".join([topic] + facts + opens),
            })
            if verbose:
                print(f"  摘要 {summaries[-1]['sid']} → {topic}")
    return summaries


# ------------------------------------------------------------------ 命令行

def load_corpus(path: str) -> list[dict]:
    data = json.loads(Path(path).read_text(encoding="utf-8"))
    if isinstance(data, dict):
        data = data.get("messages", [])
    return data


def main(argv=None):
    parser = argparse.ArgumentParser(description="本地记忆检索：双层索引 + 区间覆盖检查")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_build = sub.add_parser("build", help="从语料建索引")
    p_build.add_argument("--corpus", required=True, help="语料 JSON")
    p_build.add_argument("--index", default="index.json", help="输出索引路径")
    summaries_options = p_build.add_mutually_exclusive_group()
    summaries_options.add_argument("--model", default="", help="用本机 Ollama 生成摘要")
    summaries_options.add_argument("--summaries-file", type=Path, help="读取带原文编号的摘要 JSON 数组")
    p_build.add_argument("--group", type=int, default=3, help="每几条消息一条摘要")
    p_build.add_argument("--embed-model", default="",
                         help="给了就算语义向量（如 bge-m3），存在同名 .vec 文件里")

    p_search = sub.add_parser("search", help="查询")
    p_search.add_argument("query", help="问题或关键词")
    p_search.add_argument("--index", default="index.json")
    p_search.add_argument("--summaries", type=int, default=3, help="摘要候选条数")
    p_search.add_argument("--messages", type=int, default=3, help="原文召回条数")
    p_search.add_argument("--cap", type=int, default=2,
                          help="每个命中点前后各取几条（默认 2：实测 cap=1 会漏掉同一话题里的后续修正）")
    p_search.add_argument("--min-ratio", type=float, default=0.3,
                          help="分数截断比例，越大越严；问不到东西时可以调到 0.5 收窄")
    p_search.add_argument("--mode", default="auto",
                          choices=["auto", "keyword", "semantic", "hybrid", "union"],
                          help="auto=两路并集召回；keyword=BM25；semantic=纯向量；hybrid=加权融合")
    p_search.add_argument("--expand-model", default="",
                          help="给了就用该模型把问句扩写成几条检索词（如 gemma4:e4b）")
    p_search.add_argument("--json", action="store_true", help="输出 JSON")

    args = parser.parse_args(argv)
    if args.cmd == "build":
        messages = load_corpus(args.corpus)
        summaries = None
        if args.summaries_file:
            summaries = json.loads(args.summaries_file.read_text(encoding="utf-8"))
            if not isinstance(summaries, list) or any(
                not isinstance(item, dict) or not item.get("sid")
                or not isinstance(item.get("covered"), list)
                for item in summaries
            ):
                p_build.error("--summaries-file 必须是带 sid 和 covered 的 JSON 数组")
        index = Index(messages, summaries)
        print(f"语料 {len(index.messages)} 条消息，{len({m['session'] for m in index.messages})} 个会话")
        if args.model:
            index.summaries = build_summaries(index, args.model, args.group)
            index = Index(index.messages, index.summaries)
        if index.summaries:
            print(f"摘要层 {len(index.summaries)} 条")
        if args.embed_model:
            print(f"取向量（{args.embed_model}），{len(index.messages)} 条…")
            vectors = embed_texts([m["text"] for m in index.messages], args.embed_model, verbose=True)
            vec_path = Path(args.index).with_suffix(".vec")
            save_vectors(vec_path, vectors)
            index.embed = {"model": args.embed_model, "dim": len(vectors[0]),
                           "count": len(vectors), "file": vec_path.name}
            print(f"向量层 {len(vectors)} × {len(vectors[0])} 维 → {vec_path}")
        Path(args.index).write_text(json.dumps(index.to_dict(), ensure_ascii=False, indent=1),
                                    encoding="utf-8")
        print(f"索引已写 {args.index}")
        return 0

    data = json.loads(Path(args.index).read_text(encoding="utf-8"))
    index = Index.from_dict(data, base_dir=Path(args.index).parent)
    hit = search(args.query, index, args.summaries, args.messages, args.cap,
                 args.min_ratio, args.mode, args.expand_model)
    print(json.dumps(hit, ensure_ascii=False, indent=1) if args.json else render(hit))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
