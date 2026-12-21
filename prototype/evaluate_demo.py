"""Check deterministic retrieval on the bundled synthetic cases."""
import json
from pathlib import Path

from retriever import build_index, search


def main():
    examples = Path(__file__).resolve().parent / "examples"

    def read(name):
        return json.loads((examples / name).read_text(encoding="utf-8"))

    index = build_index(read("corpus.json")["messages"], read("summaries.json"))
    cases = read("cases.json")
    passed = 0
    for case in cases:
        hit = search(case["query"], index, mode="keyword")
        found = {message["mid"] for message in hit["messages"]}
        missing = set(case["required"]) - found
        unmarked = set(case.get("uncovered", [])) - set(hit["uncovered"])
        ok = not missing and not unmarked and (not case.get("expect_empty") or not found)
        print(f"{'PASS' if ok else 'FAIL'}  {case['query']}  {', '.join(sorted(found))}")
        if not ok:
            print(f"  Missing: {sorted(missing)}; unmarked: {sorted(unmarked)}")
        passed += ok
    print(f"{passed}/{len(cases)} demo checks passed.")
    return 0 if passed == len(cases) else 1


if __name__ == "__main__":
    raise SystemExit(main())
