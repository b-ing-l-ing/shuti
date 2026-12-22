#!/usr/bin/env python3
"""从《2025版马原练习题》docx 解析单选题/多选题，生成 data.js。

用法:
    python tools/parse_docx.py [docx路径] [--out data.js]
"""
from __future__ import annotations

import argparse
import datetime
import json
import re
import sys
from pathlib import Path

import docx

LETTERS = "ABCD"
ROOT = Path(__file__).resolve().parent.parent
DEFAULT_DOCX = ROOT / "2025版马原练习题(1).docx"
DEFAULT_OUT = ROOT / "data.js"

CHAP_RE = re.compile(r"^(导\s*论|第[一二三四五六七八九十]+章)(?:\s+|　|$)([^·\d]*)$")
SEC_RE = re.compile(
    r"^([一二三四五六七八九十]+)\s*[、．.]\s*(单项选择题|多项选择题|单选题|多选题|思考题)$"
)
Q_START_RE = re.compile(r"^(\d+)\s*[．.、]\s*(.*)$")
ANS_RE = re.compile(r"(\d+)\s*[．.、]\s*([A-D]+)")
# 源文档个别题干括号里预填了答案字母，如 "(  D )"
BLANK_LETTER_RE = re.compile(r"([（(])\s*([A-D])\s*([）)])")
# 多个空格后紧跟题号：两题粘在同一段的情况
EMBEDDED_Q_RE = re.compile(r"[\s　]{3,}(\d{1,3})\s*[．.、]")
SECTION_KEYS = {
    "单项选择题": "single",
    "单选题": "single",
    "多项选择题": "multi",
    "多选题": "multi",
    "思考题": "thought",
}


def clean_para(text: str) -> str:
    return text.replace("\xa0", " ").strip()


def normalize_title(raw: str) -> tuple[str, str]:
    """返回 (归一化章名 key, 展示标题)。"""
    raw = clean_para(raw)
    m = re.match(r"^(导\s*论|第[一二三四五六七八九十]+章)", raw)
    head = re.sub(r"\s+", "", m.group(1))
    rest = re.sub(r"\s+", " ", raw[m.end():].strip(" 　"))
    return head, f"{head} {rest}" if rest else head


def _find_marker(line: str, letter: str, pos: int):
    """匹配选项字母标记：前有空白/行首，字母后紧跟标点或直接跟非空白内容。

    不允许“字母 + 空白 + 普通文字”（如引用文字中的 “B 为基础”），
    避免把选项文本里的引用误拆成新选项。
    """
    pat = re.compile(r"(?:^|(?<=[\s　]))" + letter + r"(?:\s*[．.、，:：]|(?=[^\s　]))\s*")
    return pat.search(line, pos)


def split_line_options(line: str, expected: list[str]) -> tuple[str, list[tuple[str, str]]]:
    """按预期字母顺序拆分一行中的选项。

    返回 (前缀文本, [(字母, 内容), ...])。能容忍缺少分隔符（B经济基础）、
    误用分隔符（B，社会变革）等情况。
    """
    found = []
    pos = 0
    for letter in expected:
        m = _find_marker(line, letter, pos)
        if not m:
            break
        found.append((letter, m.start(), m.end()))
        pos = m.end()
    if not found:
        return line, []
    prefix = line[: found[0][1]].strip()
    out = []
    for k, (letter, _s, e) in enumerate(found):
        end = found[k + 1][1] if k + 1 < len(found) else len(line)
        out.append((letter, line[e:end].strip()))
    return prefix, out


def _split_embedded_starts(lines: list[str], expected_nums: set[int]) -> list[str]:
    items: list[str] = []
    for line in lines:
        rest = line
        while True:
            m = EMBEDDED_Q_RE.search(rest)
            if not m or int(m.group(1)) not in expected_nums:
                break
            head = rest[: m.start()].strip()
            if head:
                items.append(head)
            rest = rest[m.start():].strip()
        if rest:
            items.append(rest)
    return items


def _next_starts_with_option_a(items: list[str], pos: int) -> bool:
    nxt = items[pos + 1] if pos + 1 < len(items) else None
    return bool(nxt and re.match(r"^A\s*[．.、，:：]?\s*\S", nxt))


def _next_is_new_question(items: list[str], pos: int, cur_num: int, expected_nums: set[int]) -> bool:
    nxt = items[pos + 1] if pos + 1 < len(items) else None
    if nxt is None:
        return True
    m = Q_START_RE.match(nxt)
    return bool(m and int(m.group(1)) in expected_nums and int(m.group(1)) > cur_num)


def parse_question_section(
    lines: list[str], answers: dict[int, str], expected_nums: set[int]
) -> list[dict]:
    """解析一个题型区（单选或多选）的全部题目。"""
    items = _split_embedded_starts(lines, expected_nums)
    questions: list[dict] = []
    used_nums: set[int] = set()
    cur = None
    last = ("stem", None)

    def start_question(m, line: str) -> dict:
        if m:
            num = int(m.group(1))
            stem = m.group(2).strip()
        else:
            cand = [n for n in sorted(expected_nums) if n not in used_nums]
            num = cand[0] if cand else (max(used_nums, default=0) + 1)
            stem = line.strip()
        used_nums.add(num)
        q = {"num": num, "stem": stem, "options": {}}
        questions.append(q)
        return q

    for pos, line in enumerate(items):
        m = Q_START_RE.match(line)
        if cur is None:
            cur = start_question(m, line)
            last = ("stem", None)
            continue

        complete = all(k in cur["options"] for k in LETTERS)
        num_in_line = int(m.group(1)) if m else None
        new_question = False
        if (
            m
            and num_in_line in expected_nums
            and num_in_line > cur["num"]
            and len(cur["options"]) >= 3
        ):
            new_question = True
        elif complete and _next_starts_with_option_a(items, pos):
            new_question = True

        if new_question:
            cur = start_question(m, line)
            last = ("stem", None)
            continue

        # 缺失字母标记的末选项：这一行没有该字母标记、答案包含该字母，且之后就是新题/结束
        if last[0] == "opt" and len(cur["options"]) == 3:
            missing_letter = LETTERS[len(cur["options"])]
            if (
                missing_letter in answers.get(cur["num"], "")
                and _find_marker(line, missing_letter, 0) is None
                and _next_is_new_question(items, pos, cur["num"], expected_nums)
            ):
                cur["options"][missing_letter] = line
                last = ("opt", missing_letter)
                continue

        expected_letters = [c for c in LETTERS if c not in cur["options"]]
        prefix, ops = split_line_options(line, expected_letters)
        if ops:
            if prefix:
                if last[0] == "stem":
                    cur["stem"] = f"{cur['stem']} {prefix}".strip()
                else:
                    cur["options"][last[1]] = f"{cur['options'][last[1]]} {prefix}".strip()
            for letter, text in ops:
                cur["options"][letter] = text
                last = ("opt", letter)
            continue

        # 续行：拼接到题干或上一个选项
        if last[0] == "stem":
            cur["stem"] = f"{cur['stem']} {line}".strip()
        else:
            cur["options"][last[1]] = f"{cur['options'][last[1]]} {line}".strip()

    return questions


def _split_blocks(all_lines: list[str]) -> list[dict]:
    """把段落序列切成 8×2 个章节块，每块含 single/multi/thought 三个小节。"""
    starts = []
    for i, t in enumerate(all_lines):
        if len(t) >= 40 or "·" in t:
            continue
        if CHAP_RE.match(t) and i + 1 < len(all_lines) and SEC_RE.match(all_lines[i + 1]):
            head, title = normalize_title(t)
            starts.append((i, head, title))

    blocks = []
    for bi, (start, head, title) in enumerate(starts):
        end = starts[bi + 1][0] if bi + 1 < len(starts) else len(all_lines)
        secs: dict[str, list[str]] = {}
        cur_sec = None
        for t in all_lines[start + 1:end]:
            sm = SEC_RE.match(t)
            if sm:
                cur_sec = SECTION_KEYS[sm.group(2)]
                secs[cur_sec] = []
            elif cur_sec:
                secs[cur_sec].append(t)
        is_answer = any(ANS_RE.search(t) for t in secs.get("single", []))
        blocks.append({"head": head, "title": title, "is_answer": is_answer, "secs": secs})
    return blocks


def _parse_answers(block: dict) -> dict[str, dict[int, str]]:
    out: dict[str, dict[int, str]] = {}
    for st in ("single", "multi"):
        found: dict[int, str] = {}
        for line in block["secs"].get(st, []):
            for m in ANS_RE.finditer(line):
                num = int(m.group(1))
                found[num] = "".join(sorted(set(m.group(2))))
        out[st] = found
    return out


def strip_prefilled_answer(stem: str, answer: str) -> str:
    """把题干括号中与标准答案一致的预填字母清空，如 “(  D )” → “(   )”。"""

    def repl(m):
        return f"{m.group(1)}   {m.group(3)}" if m.group(2) in answer else m.group(0)

    return BLANK_LETTER_RE.sub(repl, stem)


def validate_bank(bank: dict) -> list[str]:
    errors: list[str] = []
    total_single = total_multi = 0
    seen_ids: set[str] = set()
    for unit in bank["units"]:
        for q in unit["questions"]:
            qid = q["id"]
            if qid in seen_ids:
                errors.append(f"重复 id: {qid}")
            seen_ids.add(qid)
            if not q["stem"].strip():
                errors.append(f"{qid}: 题干为空")
            if "".join(q["options"].keys()) != LETTERS:
                errors.append(f"{qid}: 选项不完整 {sorted(q['options'].keys())}")
            for letter in LETTERS:
                if _find_marker(q["stem"], letter, 0):
                    errors.append(f"{qid}: 题干残留选项标记 {letter}: {q['stem'][:40]!r}")
                    break
            if BLANK_LETTER_RE.search(q["stem"]):
                errors.append(f"{qid}: 题干括号内含单个选项字母（疑似答案泄漏）: {q['stem'][:40]!r}")
            for idx, letter in enumerate(LETTERS):
                text = q["options"].get(letter, "")
                if not text.strip():
                    errors.append(f"{qid}: 选项 {letter} 为空")
                for later in LETTERS[idx + 1:]:
                    if _find_marker(text, later, 0):
                        errors.append(f"{qid}: 选项 {letter} 残留后续选项标记 {later}: {text[:40]!r}")
                        break
            ans = q["answer"]
            if not ans or "".join(sorted(set(ans))) != ans or any(c not in LETTERS for c in ans):
                errors.append(f"{qid}: 答案非法 {ans!r}")
            elif q["type"] == "single" and len(ans) != 1:
                errors.append(f"{qid}: 单选答案应为 1 个字母，实为 {ans!r}")
            elif q["type"] == "multi" and len(ans) < 2:
                errors.append(f"{qid}: 多选答案应至少 2 个字母，实为 {ans!r}")
            else:
                for c in ans:
                    if c not in q["options"] or not q["options"][c].strip():
                        errors.append(f"{qid}: 答案字母 {c} 无对应选项")
            if q["type"] == "single":
                total_single += 1
            elif q["type"] == "multi":
                total_multi += 1
            else:
                errors.append(f"{qid}: 未知题型 {q['type']!r}")
    meta = bank["meta"]
    if meta["single"] != total_single or meta["multi"] != total_multi or meta["total"] != total_single + total_multi:
        errors.append(
            f"meta 计数不一致: {meta} vs 实际 single={total_single}, multi={total_multi}"
        )
    return errors


def parse_docx(docx_path: str) -> dict:
    document = docx.Document(docx_path)
    all_lines = [t for t in (clean_para(p.text) for p in document.paragraphs) if t]
    blocks = _split_blocks(all_lines)

    answer_blocks: dict[str, dict[str, dict[int, str]]] = {}
    question_blocks: list[dict] = []
    for b in blocks:
        if b["is_answer"]:
            answer_blocks[b["head"]] = _parse_answers(b)
        else:
            question_blocks.append(b)

    units = []
    total_single = total_multi = 0
    for idx, b in enumerate(question_blocks):
        head = b["head"]
        if head not in answer_blocks:
            raise ValueError(f"找不到 {head} 的答案区")
        ans = answer_blocks[head]
        questions = []
        for st, short in (("single", "s"), ("multi", "m")):
            expected = set(ans[st].keys())
            parsed = parse_question_section(b["secs"].get(st, []), ans[st], expected)
            nums = [q["num"] for q in parsed]
            if sorted(nums) != sorted(expected):
                missing = sorted(expected - set(nums))
                extra = sorted(set(nums) - expected)
                raise ValueError(f"{head} {st} 题号与答案不匹配: 缺 {missing}, 多 {extra}")
            for q in parsed:
                q["stem"] = strip_prefilled_answer(q["stem"], ans[st][q["num"]])
                questions.append({
                    "id": f"u{idx}-{short}-{q['num']}",
                    "type": st,
                    "num": q["num"],
                    "stem": q["stem"],
                    "options": {k: q["options"][k] for k in LETTERS},
                    "answer": ans[st][q["num"]],
                })
                if st == "single":
                    total_single += 1
                else:
                    total_multi += 1
        units.append({"id": f"u{idx}", "title": b["title"], "questions": questions})

    bank = {
        "meta": {
            "source": Path(docx_path).name,
            "total": total_single + total_multi,
            "single": total_single,
            "multi": total_multi,
        },
        "units": units,
    }
    errors = validate_bank(bank)
    if errors:
        raise ValueError("题库校验失败:\n" + "\n".join(errors[:30]))
    return bank


def bank_to_js(bank: dict) -> str:
    payload = json.dumps(bank, ensure_ascii=False, separators=(",", ":"))
    return f"window.QUESTION_BANK = {payload};\n"


def main(argv: list[str] | None = None) -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description="解析马原练习题 docx 生成 data.js")
    parser.add_argument("docx", nargs="?", default=str(DEFAULT_DOCX), help="docx 路径")
    parser.add_argument("--out", default=str(DEFAULT_OUT), help="输出的 data.js 路径")
    args = parser.parse_args(argv)

    try:
        bank = parse_docx(args.docx)
    except ValueError as exc:
        print(f"解析失败: {exc}", file=sys.stderr)
        return 1

    meta = bank["meta"]
    meta["generatedAt"] = datetime.date.today().isoformat()
    # 让 meta 字段顺序稳定：source, generatedAt, total, single, multi
    bank["meta"] = {
        "source": meta["source"],
        "generatedAt": meta["generatedAt"],
        "total": meta["total"],
        "single": meta["single"],
        "multi": meta["multi"],
    }
    out_path = Path(args.out)
    out_path.write_text(bank_to_js(bank), encoding="utf-8")

    print(f"单元数: {len(bank['units'])}")
    for unit in bank["units"]:
        n_s = sum(1 for q in unit["questions"] if q["type"] == "single")
        n_m = sum(1 for q in unit["questions"] if q["type"] == "multi")
        print(f"  {unit['id']} {unit['title']}: 单选 {n_s} · 多选 {n_m}")
    print(f"合计: {bank['meta']['total']} 题 (单选 {bank['meta']['single']} · 多选 {bank['meta']['multi']})")
    print(f"已写入: {out_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
