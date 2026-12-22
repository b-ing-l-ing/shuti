"""解析脚本的验收测试：全量计数、字段合法性、源文档已知排版缺陷的还原。"""
import json
import re
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tools"))
import parse_docx  # noqa: E402

DOCX = ROOT / "2025版马原练习题(1).docx"

EXPECTED_UNITS = [
    ("u0", "导论", 22, 13),
    ("u1", "第一章 世界的物质性及发展规律", 110, 60),
    ("u2", "第二章 实践与认识及其发展规律", 71, 48),
    ("u3", "第三章 人类社会及其发展规律", 100, 71),
    ("u4", "第四章 资本主义的本质及规律", 68, 26),
    ("u5", "第五章 资本主义的发展及其趋势", 33, 25),
    ("u6", "第六章 社会主义的发展及其规律", 17, 26),
    ("u7", "第七章 共产主义崇高理想及其最终实现", 29, 15),
]


@pytest.fixture(scope="module")
def bank():
    return parse_docx.parse_docx(str(DOCX))


def find(bank, unit_id, qtype, num):
    unit = next(u for u in bank["units"] if u["id"] == unit_id)
    qs = [q for q in unit["questions"] if q["type"] == qtype and q["num"] == num]
    assert len(qs) == 1, f"{unit_id} {qtype} {num} 应恰有一题，实际 {len(qs)}"
    return qs[0]


def test_meta_and_units(bank):
    assert bank["meta"]["source"] == "2025版马原练习题(1).docx"
    assert bank["meta"]["total"] == 734
    assert bank["meta"]["single"] == 450
    assert bank["meta"]["multi"] == 284
    assert len(bank["units"]) == 8
    for unit, (uid, title, _, _) in zip(bank["units"], EXPECTED_UNITS):
        assert unit["id"] == uid
        assert unit["title"] == title


def test_per_unit_counts(bank):
    for unit, (uid, _, n_single, n_multi) in zip(bank["units"], EXPECTED_UNITS):
        single = [q for q in unit["questions"] if q["type"] == "single"]
        multi = [q for q in unit["questions"] if q["type"] == "multi"]
        assert len(single) == n_single, f"{uid} 单选数量"
        assert len(multi) == n_multi, f"{uid} 多选数量"
        assert [q["num"] for q in single] == list(range(1, n_single + 1))
        assert [q["num"] for q in multi] == list(range(1, n_multi + 1))


def test_every_question_is_valid(bank):
    ids = set()
    for unit in bank["units"]:
        idx = unit["id"][1:]
        for q in unit["questions"]:
            assert q["id"] not in ids
            ids.add(q["id"])
            prefix = "s" if q["type"] == "single" else "m"
            assert q["id"] == f"u{idx}-{prefix}-{q['num']}"
            assert q["type"] in ("single", "multi")
            assert q["stem"].strip()
            assert list(q["options"].keys()) == ["A", "B", "C", "D"]
            for letter, text in q["options"].items():
                assert text.strip(), f"{q['id']} 选项 {letter} 为空"
                for later in "ABCD"["ABCD".index(letter) + 1:]:
                    assert not parse_docx._find_marker(text, later, 0), (
                        f"{q['id']} 选项 {letter} 残留后续选项标记 {later}: {text!r}"
                    )
            ans = q["answer"]
            assert ans and list(ans) == sorted(set(ans))
            assert all(c in "ABCD" for c in ans)
            if q["type"] == "single":
                assert len(ans) == 1, f"{q['id']} 单选答案应为 1 个字母"
            else:
                assert len(ans) >= 2, f"{q['id']} 多选答案应至少 2 个字母"
            for c in ans:
                assert q["options"][c].strip()


def test_unnumbered_question_ch1_q38(bank):
    q = find(bank, "u1", "single", 38)
    assert q["stem"].startswith("自然存在与社会存在区分与统一")
    assert q["answer"] == "B"
    assert q["options"]["B"] == "实践"


def test_unnumbered_questions_ch7(bank):
    assert find(bank, "u7", "single", 5)["stem"].startswith("“通过批判旧世界来发现新世界”")
    assert find(bank, "u7", "single", 8)["stem"].startswith("无产阶级解放斗争的最终目标")
    q9 = find(bank, "u7", "single", 9)
    assert q9["stem"].startswith("“人的依赖性关系”")
    assert q9["answer"] == "A"


def test_missing_option_marker_ch5_q28(bank):
    q = find(bank, "u5", "single", 28)
    assert q["options"]["D"] == "社会主义公有制取代资本主义私有制"
    assert q["answer"] == "D"


def test_merged_paragraph_ch3_q85_q86(bank):
    q85 = find(bank, "u3", "single", 85)
    assert q85["options"]["D"] == "我国社会主义精神文明的升华"
    q86 = find(bank, "u3", "single", 86)
    assert q86["stem"].startswith("“许多事情我们可以讲一千个理由")
    assert q86["answer"] == "A"
    assert q86["options"]["A"].startswith("人们首先必须吃、喝、住、穿")


def test_odd_option_separators(bank):
    q = find(bank, "u3", "single", 98)
    assert q["options"]["A"] == "社会生产力和生产关系的现存冲突"
    assert q["options"]["B"] == "经济基础与上层建筑的现存冲突"
    assert q["answer"] == "A"

    m = find(bank, "u3", "multi", 49)
    assert m["options"]["B"] == "社会变革必须依靠广大人民群众的革命实践活动"
    assert m["answer"] == "ABCD"

    q67 = find(bank, "u4", "single", 67)
    assert q67["options"]["A"] == "剩余价值理论"
    assert q67["answer"] == "C"


def test_continuation_lines_join_options(bank):
    m11 = find(bank, "u0", "multi", 11)
    assert m11["options"]["D"].endswith("行动指南")
    assert m11["answer"] == "ABCD"

    m24 = find(bank, "u6", "multi", 24)
    assert m24["options"]["D"].endswith("利，然后波浪式地发展为全世界的胜利")
    assert m24["answer"] == "ABCD"


def test_committed_data_js_in_sync(bank):
    data = (ROOT / "data.js").read_text(encoding="utf-8")
    assert data.startswith("window.QUESTION_BANK = ")
    payload = data[len("window.QUESTION_BANK = "):].strip()
    if payload.endswith(";"):
        payload = payload[:-1]
    generated = json.loads(payload)
    generated["meta"].pop("generatedAt", None)
    expected = json.loads(json.dumps(bank, ensure_ascii=False))
    assert generated == expected


def test_cli_generates_data_js(tmp_path):
    out = tmp_path / "data.js"
    proc = subprocess.run(
        [sys.executable, str(ROOT / "tools" / "parse_docx.py"), str(DOCX), "--out", str(out)],
        capture_output=True, text=True, encoding="utf-8",
    )
    assert proc.returncode == 0, proc.stdout + proc.stderr
    assert out.read_text(encoding="utf-8").startswith("window.QUESTION_BANK = ")
    assert "734" in proc.stdout


def test_reference_letters_in_option_text_are_not_split():
    """选项文本里的引用（如 “以 B 为基础的观点”）不能被误拆成新选项。"""
    lines = [
        "1．题干( )。",
        "A．以 B 为基础的观点",
        "B，实践",
        "C．认识",
        "D．真理",
    ]
    qs = parse_docx.parse_question_section(lines, {1: "B"}, {1})
    assert len(qs) == 1
    assert qs[0]["options"] == {
        "A": "以 B 为基础的观点",
        "B": "实践",
        "C": "认识",
        "D": "真理",
    }


def test_quoted_option_marker_in_earlier_option_is_valid():
    """选项 A 中引用 “A．的表述” 不应被当成残留标记而校验失败。"""
    bank = {
        "meta": {"source": "x", "total": 1, "single": 1, "multi": 0},
        "units": [{
            "id": "u0",
            "title": "导论",
            "questions": [{
                "id": "u0-s-1", "type": "single", "num": 1, "stem": "题干( )。",
                "options": {"A": "参考 A．的表述", "B": "实践", "C": "认识", "D": "真理"},
                "answer": "B",
            }],
        }],
    }
    assert parse_docx.validate_bank(bank) == []


def test_validate_flags_leaked_answer_and_later_markers():
    base_q = {
        "id": "u0-s-1", "type": "single", "num": 1, "stem": "题干( )。",
        "options": {"A": "甲", "B": "乙", "C": "丙", "D": "丁"}, "answer": "B",
    }

    def bank_with(**overrides):
        q = {**base_q, **overrides}
        return {"meta": {"source": "x", "total": 1, "single": 1, "multi": 0},
                "units": [{"id": "u0", "title": "导论", "questions": [q]}]}

    leaked = parse_docx.validate_bank(bank_with(stem="其实质是(  B )。"))
    assert any("答案泄漏" in e for e in leaked)
    residue = parse_docx.validate_bank(bank_with(options={**base_q["options"], "A": "甲 B．乙"}))
    assert any("残留后续选项标记" in e for e in residue)
    stem_residue = parse_docx.validate_bank(bank_with(stem="题干 B．选项"))
    assert any("题干残留选项标记" in e for e in stem_residue)


def test_prefilled_answer_letters_removed_from_stems(bank):
    leaked = []
    for unit in bank["units"]:
        for q in unit["questions"]:
            m = parse_docx.BLANK_LETTER_RE.search(q["stem"])
            if m:
                leaked.append((q["id"], m.group(0)))
    assert leaked == [], f"题干仍含预填答案字母: {leaked}"

    q12 = find(bank, "u5", "single", 12)
    assert q12["answer"] == "D"
    assert "(   )" in q12["stem"]
    assert "D" not in q12["stem"].split("其实质是")[-1]
    for num, num_answer in [(15, "C"), (16, "C"), (18, "C"), (24, "C")]:
        q = find(bank, "u5", "single", num)
        assert q["answer"] == num_answer
        assert parse_docx.BLANK_LETTER_RE.search(q["stem"]) is None
        assert "(" in q["stem"] and ")" in q["stem"]
