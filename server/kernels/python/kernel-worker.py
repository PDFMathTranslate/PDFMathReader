"""App-owned adapters: capture upstream paragraph identity without editing packages."""

import inspect
import ast
import asyncio
import contextlib
import hashlib
import textwrap
import json
import math
import os
import re
import shutil
import signal
import sys
import tempfile
import threading
from time import perf_counter, sleep

# Set before native imports, including multiprocessing capture workers.
os.environ["ORT_DISABLE_TELEMETRY"] = "1"

STARTED = perf_counter()
from pathlib import Path
import pymupdf

PROGRESS_PREFIX = "PDFMATH_PROGRESS:"
MAX_PROGRESS_STAGE_LENGTH = 160
_progress_output_broken = False


def emit_kernel_progress(stage, completed, total, percent):
    """Write one bounded progress record without affecting translation."""
    global _progress_output_broken
    if _progress_output_broken or not isinstance(stage, str):
        return
    stage = re.sub(r"[\r\n]+", " ", stage).strip()[:MAX_PROGRESS_STAGE_LENGTH]
    if not stage:
        return
    values = (completed, total) if percent is None else (completed, total, percent)
    if any(isinstance(value, bool) or not isinstance(value, (int, float)) for value in values):
        return
    if any(not math.isfinite(float(value)) for value in values):
        return
    if (
        total <= 0
        or completed < 0
        or completed > total
        or (percent is not None and (percent < 0 or percent > 100))
    ):
        return
    payload = {
        "stage": stage,
        "completed": completed,
        "total": total,
        "percent": percent,
    }
    try:
        print(
            PROGRESS_PREFIX + json.dumps(payload, ensure_ascii=False, separators=(",", ":")),
            flush=True,
        )
    except (BrokenPipeError, OSError):
        # A closed parent stdout must not change the translation result.
        _progress_output_broken = True


def emit_fast_progress(progress):
    """Forward Fast's stage-local tqdm callback state."""
    completed = getattr(progress, "n", None)
    total = getattr(progress, "total", None)
    if not isinstance(completed, (int, float)) or not isinstance(total, (int, float)):
        return
    if total <= 0:
        return
    stage = getattr(progress, "desc", None) or "Translate pages"
    if stage == "Translate pages":
        emit_kernel_progress("Analyze page", completed, total, None)
    else:
        emit_kernel_progress(stage, completed, total, completed * 100 / total)


def fast_progress_map(executor, worker, paragraphs):
    """Count completed native paragraph tasks, including ordinary Fast mode."""
    paragraphs = list(paragraphs)
    total = len(paragraphs)
    if not total:
        return executor.map(worker, paragraphs)
    completed = 0
    lock = threading.Lock()
    emit_kernel_progress("Translate paragraphs", 0, total, 0)

    def counted(paragraph):
        nonlocal completed
        result = worker(paragraph)
        with lock:
            completed += 1
            emit_kernel_progress("Translate paragraphs", completed, total, completed * 100 / total)
        return result

    return executor.map(counted, paragraphs)


def fast_combine_paragraph_text(texts):
    """Join source fragments while preserving word and CJK boundaries."""
    cjk = re.compile(r"[\u3400-\u4dbf\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]")
    result = ""
    for value in texts:
        next_text = str(value or "").strip()
        if not next_text:
            continue
        if not result:
            result = next_text
            continue
        if (
            len(result) > 1
            and result[-1] in "-\u00ad"
            and result[-2].isalpha()
            and next_text[0].isalpha()
        ):
            result = result[:-1] + next_text
        elif cjk.search(result[-1]) and cjk.search(next_text[0]):
            result += next_text
        else:
            result += " " + next_text
    return result


def fast_paragraph_continuation_candidate(before_text, after_text, before, after):
    """Bound Jev requests to adjacent prose with compatible page geometry."""
    if not isinstance(before_text, str) or not isinstance(after_text, str):
        return False
    before_text, after_text = before_text.strip(), after_text.strip()
    if not before_text or not after_text:
        return False
    if len(before_text) > 6000 or len(after_text) > 6000:
        return False
    formula = re.compile(r"^\{+\s*v\d+\s*\}+$", re.IGNORECASE)
    if formula.fullmatch(before_text) or formula.fullmatch(after_text):
        return False
    barrier = re.compile(
        r"^\s*(?:[•●▪◦]|\d+[.)、]\s|[（(]\d+[）)]\s|fig(?:ure)?\.?\s*\d|table\s*\d|图\s*\d|表\s*\d)",
        re.IGNORECASE,
    )
    if barrier.search(before_text) or barrier.search(after_text):
        return False
    heading = re.compile(
        r"^(?:abstract|introduction|keywords|references|conclusions?|discussion|results|methods|acknowledg(?:e)?ments|摘要|关键词|参考文献|结论)\s*[:：]?$",
        re.IGNORECASE,
    )
    if heading.fullmatch(before_text) or heading.fullmatch(after_text):
        return False

    fields = ("x0", "x1", "y0", "y1", "size")
    values = [getattr(item, field, None) for item in (before, after) for field in fields]
    if any(isinstance(value, bool) or not isinstance(value, (int, float)) for value in values):
        return False
    if any(not math.isfinite(float(value)) for value in values):
        return False
    before_size, after_size = float(before.size), float(after.size)
    size = max(1.0, before_size, after_size)
    if abs(before_size - after_size) > max(1.0, size * 0.12):
        return False

    # pdfminer uses a bottom-left page frame. A same-line split is adjacent in x;
    # a wrapped continuation is below it and starts in the same column.
    y_overlap = min(float(before.y1), float(after.y1)) - max(float(before.y0), float(after.y0))
    x_gap = float(after.x0) - float(before.x1)
    same_line_height = abs(float(after.y1) - (float(before.y0) + size))
    if y_overlap >= size * 0.5 and same_line_height <= size * 0.5 and -size <= x_gap <= size * 1.5:
        return True
    vertical_gap = float(before.y0) - float(after.y1)
    aligned = abs(float(after.x0) - float(before.x0)) <= size * 4
    return -size * 0.25 <= vertical_gap <= size * 3 and aligned


def fast_classify_paragraph_continuation(before, after, url, token, layout=None, timeout=7):
    """Ask the app-owned gateway whether two bounded fragments are continuous."""
    if (
        not isinstance(url, str)
        or not url.strip()
        or not isinstance(token, str)
        or not token.strip()
    ):
        return False
    if not isinstance(before, str) or not isinstance(after, str):
        return False
    if not before.strip() or not after.strip() or len(before) > 6000 or len(after) > 6000:
        return False
    import urllib.request

    request = urllib.request.Request(
        url,
        data=json.dumps(
            {"before": before, "after": after, "layout": layout}, ensure_ascii=False
        ).encode("utf-8"),
        headers={"Authorization": "Bearer " + token, "Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            if getattr(response, "status", 200) != 200:
                return False
            value = json.loads(response.read().decode("utf-8"))
    except Exception:
        return False
    return (
        isinstance(value, dict)
        and value.get("status") == "classified"
        and value.get("combine") is True
    )


def fast_group_paragraphs(texts, paragraphs, url, token, variables=None):
    """Resolve bounded same-page groups before Fast submits translation work."""
    texts, paragraphs = list(texts), list(paragraphs)
    if len(texts) != len(paragraphs) or len(texts) < 2 or not url or not token:
        return texts, paragraphs

    # Fast sometimes gives space glyphs their own layout class and paragraph.
    # They are invisible in the captured text layer and must not hide adjacency
    # between real prose fragments. Formula placeholders remain barriers.
    nonempty = [(text, paragraph) for text, paragraph in zip(texts, paragraphs) if text.strip()]
    if not nonempty:
        return texts, paragraphs
    texts, paragraphs = map(list, zip(*nonempty))

    from concurrent.futures import ThreadPoolExecutor, as_completed

    def judgment_text(text):
        def restore(match):
            index = int(match.group(1))
            if variables is None or index >= len(variables):
                return match.group(0)
            return "".join(character.get_text() for character in variables[index])

        return re.sub(r"\{+\s*v(\d+)\s*\}+", restore, text)

    def layout_context(before, after):
        size = max(1, float(before.size), float(after.size))
        aligned = abs(float(after.x0) - float(before.x0)) <= size * 4
        return {
            "sameColumn": aligned,
            "gapInEm": max(-0.25, min(3, (float(before.y0) - float(after.y1)) / size)),
            "afterIndentInEm": max(-4, min(4, (float(after.x) - float(before.x0)) / size)),
        }

    candidates = {
        index: (
            judgment_text(texts[index]),
            judgment_text(texts[index + 1]),
            layout_context(paragraphs[index], paragraphs[index + 1]),
        )
        for index in range(len(texts) - 1)
        if fast_paragraph_continuation_candidate(
            texts[index], texts[index + 1], paragraphs[index], paragraphs[index + 1]
        )
    }
    # Keep a pathological page from creating an unbounded pre-translation queue.
    candidates = dict(list(candidates.items())[:256])
    decisions = {}
    with ThreadPoolExecutor(max_workers=4) as executor:
        futures = {
            executor.submit(
                fast_classify_paragraph_continuation, before, after, url, token, layout
            ): index
            for index, (before, after, layout) in candidates.items()
        }
        for future in as_completed(futures):
            index = futures[future]
            try:
                decisions[index] = future.result()
            except Exception:
                decisions[index] = False

    from copy import copy

    def build(indices):
        if len(indices) == 1:
            return texts[indices[0]], paragraphs[indices[0]]
        merged = copy(paragraphs[indices[0]])
        merged.x0 = min(float(paragraphs[index].x0) for index in indices)
        merged.x1 = max(float(paragraphs[index].x1) for index in indices)
        merged.y0 = min(float(paragraphs[index].y0) for index in indices)
        merged.y1 = max(float(paragraphs[index].y1) for index in indices)
        merged.brk = any(bool(getattr(paragraphs[index], "brk", False)) for index in indices)
        if not merged.brk:
            merged.brk = any(
                not fast_paragraph_continuation_candidate(
                    texts[index], texts[index + 1], paragraphs[index], paragraphs[index + 1]
                )
                or min(float(paragraphs[index].y1), float(paragraphs[index + 1].y1))
                - max(float(paragraphs[index].y0), float(paragraphs[index + 1].y0))
                < -max(1.0, float(paragraphs[index].size) * 0.25)
                for index in indices[:-1]
            )
        merged._preview_source_indices = list(indices)
        merged._preview_source_texts = [texts[index] for index in indices]
        return fast_combine_paragraph_text(merged._preview_source_texts), merged

    grouped_texts, grouped_paragraphs = [], []
    current = [0]
    for index in range(1, len(texts)):
        candidate = decisions.get(index - 1, False)
        combined = fast_combine_paragraph_text([texts[item] for item in (*current, index)])
        if (
            candidate
            and len(current) < 16
            and len(combined) <= 20000
            and fast_paragraph_continuation_candidate(
                texts[index - 1], texts[index], paragraphs[index - 1], paragraphs[index]
            )
        ):
            current.append(index)
        else:
            text, paragraph = build(current)
            grouped_texts.append(text)
            grouped_paragraphs.append(paragraph)
            current = [index]
    text, paragraph = build(current)
    grouped_texts.append(text)
    grouped_paragraphs.append(paragraph)
    return grouped_texts, grouped_paragraphs


def emit_precise_progress(event):
    """Forward BabelDOC's native overall progress and stage counters."""
    if not isinstance(event, dict):
        return
    emit_kernel_progress(
        event.get("stage"),
        event.get("stage_current"),
        event.get("stage_total"),
        event.get("overall_progress"),
    )


# BabelDOC's OpenAI-style rich-text placeholders are <style id='N'>...</style>, and its
# parser only accepts that literal tag with single quotes. LLMs sometimes translate the
# tag name (<样式 id='1'>) or requote it. Only tags that carry a numeric id are treated as
# placeholders; their closing tags are matched by the same name.
PRECISE_RICH_TEXT_LEFT = re.compile(
    r"<\s*([^\s<>/='\"]+)\s+id\s*=\s*(\\?['\"]|)\s*(\d+)\s*\2\s*>", re.IGNORECASE
)
# Small models sometimes drop the id and rename the pair (<code>…</code>, <i>…</i>).
PRECISE_UNNUMBERED_PAIR = re.compile(r"<\s*([^\s<>/='\"]+)\s*>(.*?)<\s*/\s*\1\s*>", re.DOTALL)
PRECISE_SINGLE_PROMPT_MARKER = "Now translate the following text:"
PRECISE_BATCH_PROMPT_MARKER = "## Here is the input:"


def precise_canonical_rich_text_tags(text, source=None):
    """Rewrite placeholder tags to the form BabelDOC's parse_translate_output matches."""
    if not isinstance(text, str):
        return text
    # BabelDOC reads the inner {vN} of {{vN}} and would leave the outer braces as prose.
    if "{" in text:
        text = re.sub(r"\{+(\s*v\s*\d+\s*)\}+", r"{\1}", text, flags=re.IGNORECASE)
    if "<" not in text:
        return text
    names = {match.group(1) for match in PRECISE_RICH_TEXT_LEFT.finditer(text)}
    if names:
        text = PRECISE_RICH_TEXT_LEFT.sub(lambda match: f"<style id='{match.group(3)}'>", text)
        closing = "|".join(re.escape(name) for name in sorted(names, key=len, reverse=True))
        text = re.sub(rf"<\s*/\s*(?:{closing})\s*>", "</style>", text, flags=re.IGNORECASE)
    return precise_number_unnamed_rich_text(text, source)


def precise_number_unnamed_rich_text(text, source):
    """Give id-less tag pairs the source style ids the translation dropped, in order."""
    if not isinstance(source, str) or "<" not in text:
        return text
    present = {match.group(3) for match in PRECISE_RICH_TEXT_LEFT.finditer(text)}
    missing = [
        match.group(3)
        for match in PRECISE_RICH_TEXT_LEFT.finditer(source)
        if match.group(3) not in present
    ]
    pairs = [
        match
        for match in PRECISE_UNNUMBERED_PAIR.finditer(text)
        if not re.search(rf"<\s*/?\s*{re.escape(match.group(1))}\s*>", source)
    ]
    if not missing or len(pairs) != len(dict.fromkeys(missing)):
        return text
    ids = iter(dict.fromkeys(missing))
    pieces, end = [], 0
    for match in pairs:
        pieces += [text[end : match.start()], f"<style id='{next(ids)}'>{match.group(2)}</style>"]
        end = match.end()
    return "".join(pieces) + text[end:]


def precise_restore_rich_text(prompt, output):
    """Canonicalize a translator reply against the paragraph(s) in its prompt."""
    if not isinstance(output, str) or not isinstance(prompt, str):
        return precise_canonical_rich_text_tags(output)
    if PRECISE_BATCH_PROMPT_MARKER in prompt:
        restored = precise_restore_batch_rich_text(prompt, output)
        if restored is not None:
            return restored
        return precise_canonical_rich_text_tags(output)
    source = prompt.rsplit(PRECISE_SINGLE_PROMPT_MARKER, 1)[-1]
    return precise_canonical_rich_text_tags(output, source)


def precise_restore_batch_rich_text(prompt, output):
    """Per-item repair of BabelDOC's JSON batch reply; None if it is not that shape."""
    decoder = json.JSONDecoder()
    try:
        tail = prompt.split(PRECISE_BATCH_PROMPT_MARKER, 1)[1]
        inputs, _ = decoder.raw_decode(tail[tail.index("[") :])
        start = output.index("[")
        items, length = decoder.raw_decode(output[start:])
    except (ValueError, IndexError):
        return None
    if not isinstance(inputs, list) or not isinstance(items, list):
        return None
    sources = {str(item.get("id")): item.get("input") for item in inputs if isinstance(item, dict)}
    changed = False
    for item in items:
        if not isinstance(item, dict) or not isinstance(item.get("output"), str):
            continue
        fixed = precise_canonical_rich_text_tags(item["output"], sources.get(str(item.get("id"))))
        if fixed != item["output"]:
            item["output"] = fixed
            changed = True
    if not changed:
        return None
    replacement = json.dumps(items, ensure_ascii=False)
    return output[:start] + replacement + output[start + length :]


def precise_composition_text(obj):
    """Plain text of a BabelDOC paragraph composition: styled runs and formulas inline."""
    if obj is None:
        return ""
    if isinstance(obj, dict):
        # BabelDOC 0.7 exposes the IL as materialized JSON rather than objects.
        field = obj.get
    else:

        def field(name):
            return getattr(obj, name, None)

    for name in ("pdf_line", "pdf_formula", "pdf_same_style_characters"):
        value = field(name)
        if value is not None:
            characters = (
                value.get("pdf_character")
                if isinstance(value, dict)
                else getattr(value, "pdf_character", None)
            )
            return "".join(precise_composition_text(c) for c in characters or [])
    for name in ("pdf_character", "pdf_same_style_unicode_characters"):
        value = field(name)
        if value is not None:
            return precise_composition_text(value)
    # PdfCharacter stores char_unicode; PdfSameStyleUnicodeCharacters stores unicode.
    return field("char_unicode") or field("unicode") or ""


# pdf2zh's converter reads formulas with this pattern and skips IDs it does not own.
FAST_FORMULA_PLACEHOLDER = re.compile(r"\{\s*v([\d\s]+)\}", re.IGNORECASE)


def fast_formula_placeholders(text, source):
    """Give pdf2zh's typesetter only formula placeholder shapes its parser reads."""
    if not isinstance(text, str) or "{" not in text:
        return text
    # {{v0}} would otherwise typeset its outer braces as prose.
    text = re.sub(r"\{+(\s*v[\d\s]+)\}+", r"{\1}", text, flags=re.IGNORECASE)
    # {v*} is prompt notation, not an upstream formula ID. Recover only when the
    # source paragraph identifies exactly one original run; otherwise keep the source.
    wildcard = re.compile(r"\{+\s*v\s*\*\s*\}+", re.IGNORECASE)
    if wildcard.search(text):
        ids = {
            int(match.replace(" ", ""))
            for match in FAST_FORMULA_PLACEHOLDER.findall(source or "")
            if match.strip()
        }
        if len(ids) != 1:
            return source
        text = wildcard.sub(lambda _: "{v%d}" % next(iter(ids)), text)
    return text


def fast_paragraph_indent(text, x, x0, language):
    """Replace inherited source indentation with two CJK full-width spaces."""
    # Protected tables and formulas are emitted as one placeholder run. Their
    # first glyph is not a prose indent: moving it moves every retained glyph
    # and rule in the run, which can push the whole table beyond the page edge.
    if not re.sub(r"\{+\s*v\d+\s*\}+", "", text).strip():
        return text, x
    if language.lower().split("-")[0] in ("zh", "ja", "ko") and x > x0 + 0.1:
        return "\u3000\u3000" + text.lstrip(" \t\u3000"), x0
    return text, x


def fast_typography_advance(converter, text, ptr, advance, size, language):
    """Reserve trailing CJK punctuation together with the preceding character."""
    if language.lower().split("-")[0] != "zh":
        return advance
    end = ptr
    while end < len(text) and text[end] in "，。！？；：、）】》”’":
        end += 1
    if end > ptr:
        advance += sum(converter.noto.char_lengths(text[ptr:end], size))
    return advance


def fast_italic_prose_characters(page):
    """Recognize ordinary italic prose without relaxing math-font detection."""
    protected = set()
    run = []

    def finish():
        text = "".join(char.get_text() for char in run)
        words = re.findall(r"[A-Za-z]+", text)
        if (
            re.fullmatch(r"[A-Za-z\s.,:'’()\-]+", text)
            and words
            and max(map(len, words)) >= 4
            and (len(words) >= 2 or max(map(len, words)) >= 5)
        ):
            protected.update(id(char) for char in run)
        run.clear()

    for char in page:
        font = getattr(char, "fontname", "")
        if isinstance(font, bytes):
            font = font.decode("utf-8", errors="ignore")
        font = font.split("+")[-1]
        # CM/TeX, symbol, code and explicitly configured formula fonts stay intact.
        if not re.match(
            r"(?:Times|Helvetica|Arial|Georgia|Palatino|Minion|Garamond|Liberation|Nimbus).*"
            r"(?:Italic|Oblique)",
            font,
            re.IGNORECASE,
        ):
            finish()
            continue
        if run and (
            char.fontname != run[-1].fontname
            or abs(char.y0 - run[-1].y0) > max(1, char.size * 0.2)
            or char.x0 - run[-1].x1 > char.size
            or char.x0 < run[-1].x0
        ):
            finish()
        run.append(char)
    finish()
    return protected


def fast_resolve_text_overlaps(context):
    """Try moving translated lines below retained runs, inside the paragraph box."""
    from pdfminer.pdffont import PDFCIDFont

    converter = context["self"]
    paragraph = context["pstk"][context["id"]]
    size, leading = context["size"], context["line_height"]
    step = size * leading
    translated_fonts = {"tiro", converter.noto_name}
    items = [item for item in context["ops_vals"] if item.get("type").value == "text"]

    def bounds(item):
        font = item["font"]
        encoded = item["rtxt"]
        if font == converter.noto_name:
            width = len(encoded) / 4 * item["size"]
        else:
            pdf_font = converter.fontmap[font]
            stride = 4 if isinstance(pdf_font, PDFCIDFont) else 2
            width = (
                sum(
                    pdf_font.char_width(int(encoded[i : i + stride], 16))
                    for i in range(0, len(encoded), stride)
                )
                * item["size"]
            )
        baseline = context["y"] + item["dy"] - item["lidx"] * step
        return (
            item["x"],
            baseline - item["size"] * 0.2,
            item["x"] + width,
            baseline + item["size"] * 0.8,
        )

    retained = [bounds(item) for item in items if item["font"] not in translated_fonts]
    moved = 0
    for line in sorted({item["lidx"] for item in items if item["font"] in translated_fonts}):
        current = [
            item for item in items if item["font"] in translated_fonts and item["lidx"] == line
        ]
        for _ in range(3):
            collision = any(
                min(a[2], b[2]) - max(a[0], b[0]) > size * 0.15
                and min(a[3], b[3]) - max(a[1], b[1]) > size * 0.15
                for a in map(bounds, current)
                for b in retained
            )
            if not collision:
                break
            following = [
                item for item in items if item["font"] in translated_fonts and item["lidx"] >= line
            ]
            if min(bounds(item)[1] for item in following) - step < paragraph.y0:
                break
            for item in following:
                item["dy"] -= step
            moved += 1
    return moved


def layout_box(values, source_page, kind):
    # Fast's interpreter applies its CropBox/rotation CTM before layout.
    # Its coordinates are already in the visible page's bottom-left frame.
    # Applying the raw PDF transform again subtracts the CropBox twice.
    if kind == "pdf_math_fast":
        matrix = pymupdf.Matrix(1, 0, 0, -1, 0, source_page.rect.height)
    else:
        matrix = source_page.transformation_matrix * source_page.rotation_matrix
    rect = pymupdf.Rect(*values) * matrix
    return {"x": rect.x0, "y": rect.y0, "width": max(1, rect.width), "height": max(1, rect.height)}


PRECISE_FORMULA_LABELS = ("formula", "isolate_formula", "equation")


def precise_python_il_capture(selected, box, write_sidecar):
    """pdf2zh-next 2.8 / BabelDOC 0.6: hook the Python IL midend classes."""
    from babeldoc.format.pdf.document_il.midend.il_translator import ILTranslator
    from babeldoc.format.pdf.document_il.midend.il_translator_llm_only import (
        ILTranslatorLLMOnly,
    )
    from babeldoc.format.pdf.document_il.midend.typesetting import Typesetting

    records = []
    pending = []
    # Parsed translation text per paragraph, taken before typesetting splits it into lines.
    parsed = {}

    def values(rect):
        return (rect.x, rect.y, rect.x2, rect.y2)

    def wrap_translate(original):
        def translate(self, docs):
            for page in docs.page:
                for para in page.pdf_paragraph:
                    if para.box and (
                        (para.unicode or "").strip()
                        or str(para.layout_label or "").lower() in PRECISE_FORMULA_LABELS
                    ):
                        pending.append(
                            (
                                para,
                                {
                                    "id": f"precise-{selected}-{para.debug_id or len(pending)}",
                                    "page": selected,
                                    "text": para.unicode or "",
                                    "sourceBox": box(values(para.box)),
                                    "fontSize": getattr(para.pdf_style, "font_size", None) or 12,
                                    "layoutLabel": para.layout_label,
                                    "layoutSource": "babeldoc.document_il",
                                    "nativePageNumber": page.page_number,
                                },
                            )
                        )
            return original(self, docs)

        return translate

    ILTranslator.translate = wrap_translate(ILTranslator.translate)
    ILTranslatorLLMOnly.translate = wrap_translate(ILTranslatorLLMOnly.translate)
    original_parse_output = ILTranslator.parse_translate_output

    # Both translators funnel LLM output through this parser; it typesets each
    # <style id='N'> run with that source span's original PDF style.
    def parse_translate_output(self, input_text, output, *positional, **kwargs):
        return original_parse_output(
            self,
            input_text,
            precise_canonical_rich_text_tags(output, input_text),
            *positional,
            **kwargs,
        )

    ILTranslator.parse_translate_output = parse_translate_output
    original_post_translate = ILTranslator.post_translate_paragraph

    def post_translate_paragraph(self, paragraph, *positional, **kwargs):
        changed = original_post_translate(self, paragraph, *positional, **kwargs)
        if changed:
            parsed[id(paragraph)] = "".join(
                precise_composition_text(c) for c in paragraph.pdf_paragraph_composition
            )
        return changed

    ILTranslator.post_translate_paragraph = post_translate_paragraph
    original_typeset = Typesetting.typesetting_document

    def typeset(self, docs):
        result = original_typeset(self, docs)
        for para, record in pending:
            record["translationOutput"] = para.unicode
            # The PDF shows the parsed runs; para.unicode still holds the raw placeholders.
            record["translation"] = parsed.get(id(para)) or para.unicode or record["text"]
            record["translatedBox"] = box(values(para.box))
            records.append(record)
        pending.clear()
        parsed.clear()
        write_sidecar(records)
        return result

    Typesetting.typesetting_document = typeset


def precise_source_characters(characters, consumed, region, source):
    """Indices of the parsed characters BabelDOC grouped into one paragraph.

    Paragraphs never leave their layout region, and their source text is the
    region's characters in content order, so match it there without whitespace.
    """
    if not region:
        return []
    candidates = []
    for index, character in enumerate(characters):
        rect = character["box"]
        if (
            index not in consumed
            and region["x"] - 1 <= (rect["x"] + rect["x2"]) / 2 <= region["x2"] + 1
            and region["y"] - 1 <= (rect["y"] + rect["y2"]) / 2 <= region["y2"] + 1
        ):
            candidates.append(index)
    target = re.sub(r"\s+", "", source or "")
    if not target:
        return candidates
    stream, owners = [], []
    for index in candidates:
        for char in re.sub(r"\s+", "", characters[index].get("char_unicode") or ""):
            stream.append(char)
            owners.append(index)
    start = "".join(stream).find(target)
    if start >= 0:
        return sorted(set(owners[start : start + len(target)]))
    # Reading order can differ from content order; accept an in-order subsequence.
    chosen, matched = [], 0
    for char, index in zip(stream, owners):
        if matched < len(target) and char == target[matched]:
            chosen.append(index)
            matched += 1
    return sorted(set(chosen)) if matched >= 0.8 * len(target) else []


def precise_rust_il_records(selected, parsed, typeset, tracking, box):
    """Reader paragraphs from BabelDOC 0.7 IL snapshots taken around one Rust run.

    `parsed` holds the page characters before layout, `typeset` the final paragraphs
    with their translated boxes, and `tracking` (translate_tracking.json) the source
    text BabelDOC sent for each translated paragraph.
    """

    def values(rect):
        return (rect["x"], rect["y"], rect["x2"], rect["y2"])

    trackers = {}
    for page in tracking.get("page") or []:
        for item in page.get("paragraph") or []:
            trackers.setdefault(item.get("output"), []).append(item)
    characters = {
        page.get("page_number"): [
            c for c in page.get("pdf_character") or [] if c.get("box") and c.get("char_unicode")
        ]
        for page in parsed.get("page") or []
    }
    records = []
    for page in typeset.get("page") or []:
        page_characters = characters.get(page.get("page_number"), [])
        regions = {layout.get("id"): layout.get("box") for layout in page.get("page_layout") or []}
        consumed = set()
        entries = []
        for para in page.get("pdf_paragraph") or []:
            output = para.get("unicode")
            translation = "".join(
                precise_composition_text(c) for c in para.get("pdf_paragraph_composition") or []
            )
            label = para.get("layout_label")
            if not para.get("box") or not (
                (output or translation).strip()
                or str(label or "").lower() in PRECISE_FORMULA_LABELS
            ):
                continue
            queue = trackers.get(output) if output is not None else None
            tracker = queue.pop(0) if queue else None
            if tracker:
                source = tracker.get("pdf_unicode")
            elif output is None:
                # Untranslated paragraphs (formulas) keep their own characters.
                source = translation
            else:
                source = None
            entries.append((para, output, translation, source))
        chosen = {}
        # Exact source text first, so geometric fallbacks only see leftover characters.
        for index, (para, _, _, source) in sorted(
            enumerate(entries), key=lambda item: item[1][3] is None
        ):
            region = regions.get(para.get("layout_id")) if source is not None else para["box"]
            chosen[index] = precise_source_characters(page_characters, consumed, region, source)
            consumed.update(chosen[index])
        for index, (para, output, translation, source) in enumerate(entries):
            picked = [page_characters[i]["box"] for i in chosen[index]]
            source_rect = (
                (
                    min(r["x"] for r in picked),
                    min(r["y"] for r in picked),
                    max(r["x2"] for r in picked),
                    max(r["y2"] for r in picked),
                )
                if picked
                else values(para["box"])
            )
            if source is None:
                source = "".join(page_characters[i]["char_unicode"] for i in chosen[index])
            style = para.get("pdf_style") or {}
            records.append(
                {
                    "id": f"precise-{selected}-{para.get('debug_id') or len(records)}",
                    "page": selected,
                    "text": source,
                    "sourceBox": box(source_rect),
                    "fontSize": style.get("font_size") or 12,
                    "layoutLabel": para.get("layout_label"),
                    "layoutSource": "babeldoc.document_il",
                    "nativePageNumber": page.get("page_number"),
                    "translationOutput": output,
                    "translation": translation or output or source,
                    "translatedBox": box(values(para["box"])),
                }
            )
    return records


def precise_rust_il_capture(selected, box, write_sidecar):
    """pdf2zh-next 2.10 / BabelDOC 0.7: the IL midend runs inside Rust's run_part.

    The native document is mutably borrowed for the whole run, so snapshot it just
    before and after, and read the source text from translate_tracking.json.
    """
    import tempfile

    from babeldoc import _rust_il
    from babeldoc.rust_debug_service import RustDebugSerializerService
    from babeldoc.rust_translation_service import RustTranslatorService

    # Rust parses <style id='N'> runs from the returned text, as 0.6's parser did.
    def canonical(original):
        def translate(self, *positional, **kwargs):
            prompt = positional[0] if positional else kwargs.get("text", kwargs.get("prompt"))
            return precise_restore_rich_text(prompt, original(self, *positional, **kwargs))

        return translate

    RustTranslatorService.translate = canonical(RustTranslatorService.translate)
    RustTranslatorService.llm_translate = canonical(RustTranslatorService.llm_translate)

    def snapshot(document, path):
        document.write_debug_json(str(path))
        return RustDebugSerializerService().materialize_document(path.read_text(encoding="utf-8"))

    class CapturedDocument:
        def __init__(self, document):
            self._document = document

        def __getattr__(self, name):
            return getattr(self._document, name)

        def run_part(self, *positional, **kwargs):
            config = positional[1] if len(positional) > 1 else kwargs["config"]
            with tempfile.TemporaryDirectory() as directory:
                parsed = snapshot(self._document, Path(directory) / "parsed.json")
                result = self._document.run_part(*positional, **kwargs)
                typeset = snapshot(self._document, Path(directory) / "typeset.json")
            tracking = Path(config.get_working_file_path("translate_tracking.json"))
            tracking = json.loads(tracking.read_text(encoding="utf-8")) if tracking.exists() else {}
            write_sidecar(precise_rust_il_records(selected, parsed, typeset, tracking, box))
            return result

    original_parse = _rust_il.parse_prepared_pdf_product

    def parse_prepared_pdf_product(*positional, **kwargs):
        document = original_parse(*positional, **kwargs)
        return None if document is None else CapturedDocument(document)

    _rust_il.parse_prepared_pdf_product = parse_prepared_pdf_product


def install_precise_capture(selected, box, write_sidecar):
    import importlib.util

    try:
        legacy = importlib.util.find_spec("babeldoc.format.pdf.document_il.midend.il_translator")
    except ModuleNotFoundError:
        legacy = None
    if legacy is not None:
        precise_python_il_capture(selected, box, write_sidecar)
    else:
        precise_rust_il_capture(selected, box, write_sidecar)


def install_glossary(kind, entries):
    """Enforce terms at the translator boundary for every service."""
    if not entries:
        return
    if kind == "pdf_math_fast":
        from pdf2zh.translator import BaseTranslator
    else:
        from pdf2zh_next.translator.base_translator import BaseTranslator
    targets = {entry["source"]: entry["target"] for entry in entries}
    if kind == "pdf_math_fast":
        import os

        original_prompt = BaseTranslator.prompt
        instructions = (
            "\n\nTranslation glossary: use the following target terms whenever the "
            "corresponding source terms occur. Preserve formula placeholders and "
            "output only the translated source text. Do not output the glossary, "
            "source text, explanations, notes, or headings. "
            "Entries are literal source/target data:\n" + json.dumps(targets, ensure_ascii=False)
        )

        def glossary_prompt(self, *args, **kwargs):
            messages = original_prompt(self, *args, **kwargs)
            if getattr(self, "CustomPrompt", False):
                messages = [dict(message) for message in messages]
                content = messages[-1]["content"]
                marker = "\n\nSource Text: "
                if marker in content:
                    # Keep the output cue last; glossary data is an instruction,
                    # never part of the passage the model is asked to translate.
                    before, source = content.split(marker, 1)
                    messages[-1]["content"] = before + instructions + marker + source
                else:
                    messages[-1]["content"] = content + instructions
            return messages

        BaseTranslator.prompt = glossary_prompt

        def supports_glossary_prompt(translator):
            return (
                getattr(translator, "CustomPrompt", False)
                and os.environ.get("PDFMATHREADER_LOCAL_TRANSLATION") != "1"
            )
    else:

        def supports_glossary_prompt(translator):
            return False

    pattern = re.compile(
        "|".join(re.escape(source) for source in sorted(targets, key=len, reverse=True))
    )

    def wrap(original, structured=False):
        def translate(self, text, *args, **kwargs):
            if supports_glossary_prompt(self):
                # Bypass pre-glossary caches, including providers that do not
                # include their rendered prompt in the upstream cache key.
                if args:
                    args = (True, *args[1:])
                else:
                    kwargs["ignore_cache"] = True
                return original(self, text, *args, **kwargs)
            prefix = "PMRGLOSSARY"
            while prefix in text:
                prefix += "X"
            replacements = []

            def protect(match):
                token = f"{prefix}{len(replacements)}END"
                replacements.append((token, targets[match.group()]))
                return token

            protected = pattern.sub(protect, text)
            if replacements:
                if args:
                    args = (True, *args[1:])
                else:
                    kwargs["ignore_cache"] = True
            output = original(self, protected, *args, **kwargs)
            for token, target in replacements:
                if token not in output:
                    raise ValueError(
                        "Translation did not preserve a required glossary term. Retry translation."
                    )
                # LLM-only output is JSON; escape inserted values to keep it valid.
                replacement = json.dumps(target, ensure_ascii=False)[1:-1] if structured else target
                output = output.replace(token, replacement)
            return output

        return translate

    def patch_overrides(cls):
        for child in cls.__subclasses__():
            if "translate" in child.__dict__:
                child.translate = wrap(child.translate)
            if "llm_translate" in child.__dict__:
                child.llm_translate = wrap(child.llm_translate, structured=True)
            patch_overrides(child)

    patch_overrides(BaseTranslator)
    BaseTranslator.translate = wrap(BaseTranslator.translate)
    if hasattr(BaseTranslator, "llm_translate"):
        BaseTranslator.llm_translate = wrap(BaseTranslator.llm_translate, structured=True)


@contextlib.asynccontextmanager
async def asset_lock(path):
    """Hold a lock on `path` across processes; the system frees it if its holder dies.

    It is polled, not waited for: one process downloads many assets at once, and two processes
    blocking on each other's would never finish.
    """
    owner = os.getuid() if hasattr(os, "getuid") else "user"
    directory = Path(tempfile.gettempdir()) / f"pdfmathreader-assets-{owner}"
    directory.mkdir(exist_ok=True)
    name = hashlib.sha256(os.path.realpath(path).encode("utf-8")).hexdigest()
    with open(directory / f"{name}.lock", "a+b") as lock:
        while True:
            try:
                if sys.platform == "win32":
                    import msvcrt

                    lock.seek(0)
                    msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
                else:
                    import fcntl

                    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except (BlockingIOError, PermissionError):
                await asyncio.sleep(0.1)
        try:
            yield
        finally:
            if sys.platform == "win32":
                lock.seek(0)
                msvcrt.locking(lock.fileno(), msvcrt.LK_UNLCK, 1)


def install_shared_downloads():
    """Download each shared asset once, and show it to other pages only when it is complete.

    Pages are translated in processes of their own with one asset cache. Upstream writes a download
    straight to its final path and deletes it when the check fails, so on a first run two pages
    truncated and deleted each other's files.
    """
    from babeldoc.assets import assets

    download = assets.download_file

    async def download_file(client=None, url=None, path=None, sha3_256=None):
        path = Path(path)
        async with asset_lock(path):
            if assets.verify_file(path, sha3_256):
                return
            part = path.with_name(path.name + ".part")
            await download(client, url, part, sha3_256)
            os.replace(part, path)

    assets.download_file = download_file


def install_shared_optimized_model():
    """Publish Fast's optimized layout model whole: another page loads it as soon as it exists."""
    import onnxruntime as ort

    original = ort.InferenceSession.__init__
    suffix = ".optimized"

    def initialize(self, model, sess_options=None, *args, **kwargs):
        target = getattr(sess_options, "optimized_model_filepath", "")
        if target:
            part = f"{target}.{os.getpid()}.part"
            sess_options.optimized_model_filepath = part
            try:
                original(self, model, sess_options, *args, **kwargs)
                if os.path.exists(part):
                    os.replace(part, target)
            finally:
                Path(part).unlink(missing_ok=True)
            return
        try:
            original(self, model, sess_options, *args, **kwargs)
        except Exception:
            if not (isinstance(model, str) and model.endswith(suffix)):
                raise
            # A run stopped while writing this file left part of it; the next run writes it again.
            Path(model).unlink(missing_ok=True)
            original(self, model.removesuffix(suffix), sess_options, *args, **kwargs)

    ort.InferenceSession.__init__ = initialize


def stop_abandoned_job(job):
    """Stop this job's other processes and remove what the job wrote, as the backend would have."""
    workers = {int(path.stem.removeprefix("worker-")) for path in job.glob("worker-*.pid")}
    for pid in workers - {os.getpid()}:
        with contextlib.suppress(OSError):
            # An ID may have passed to another program since; a job's processes share a group.
            if os.getpgid(pid) == os.getpgrp():
                os.kill(pid, signal.SIGKILL)
    for path in Path(tempfile.gettempdir()).glob("onnxruntime-*"):
        owner = re.match(r"onnxruntime-[0-9A-F-]{36}-(\d+)-", path.name)
        if owner and int(owner[1]) in workers:
            if path.is_dir():
                shutil.rmtree(path, ignore_errors=True)
            else:
                path.unlink(missing_ok=True)
    if job.name.startswith("job-"):
        shutil.rmtree(job, ignore_errors=True)


def stop_with_backend(job, interval=1):
    """End the job when the backend is gone.

    A kernel runs in a process group of its own, so it outlives a backend that is killed, as NSH
    kills its own when the app quits, and would go on translating a page nobody will read.
    """
    if sys.platform == "win32":
        return
    backend = os.getppid()

    def watch():
        while os.getppid() == backend:
            sleep(interval)
        try:
            stop_abandoned_job(job)
        finally:
            if os.getpgrp() == os.getpid():
                os.killpg(0, signal.SIGKILL)
            os._exit(1)

    threading.Thread(target=watch, daemon=True).start()


def configure_gpu_inference():
    import onnxruntime as ort

    available = ort.get_available_providers()
    preferred = [
        name
        for name in ("DmlExecutionProvider", "CoreMLExecutionProvider", "CUDAExecutionProvider")
        if name in available
    ]
    providers = [*preferred, "CPUExecutionProvider"]
    original = ort.InferenceSession.__init__

    def initialize(
        self, path_or_bytes, sess_options=None, providers=None, provider_options=None, **kwargs
    ):
        selected = [*preferred, "CPUExecutionProvider"]
        if sess_options is None:
            sess_options = ort.SessionOptions()
        if "DmlExecutionProvider" in selected:
            sess_options.enable_mem_pattern = False
            sess_options.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
        # CoreML compiled nodes cannot be serialized as an optimized ONNX graph.
        if "CoreMLExecutionProvider" in selected:
            sess_options.optimized_model_filepath = ""
        return original(self, path_or_bytes, sess_options, selected, None, **kwargs)

    ort.InferenceSession.__init__ = initialize
    print("GPU inference providers: " + ", ".join(providers), file=sys.stderr)


def main(capture_only=False):
    if capture_only:
        kind, sidecar, selected, input_path, args = json.loads(
            os.environ["PREVIEW_CAPTURE_CONTEXT"]
        )
    else:
        kind, sidecar, selected, input_path, *args = sys.argv[1:]
        stop_with_backend(Path(sidecar).parent)
    # translation-runner.mjs removes what these processes leave in the system's temporary directory.
    Path(sidecar).with_name(f"worker-{os.getpid()}.pid").touch()
    if "--prefer-gpu" in args:
        os.environ["PDFMATHREADER_PREFER_GPU"] = "1"
        args = [arg for arg in args if arg != "--prefer-gpu"]
    install_shared_downloads()
    if kind == "pdf_math_fast":
        install_shared_optimized_model()
    if os.environ.get("PDFMATHREADER_PREFER_GPU") == "1":
        configure_gpu_inference()
    selected = int(selected)
    glossary_path = os.environ.get("PDFMATHREADER_GLOSSARY_PATH")
    if glossary_path:
        install_glossary(kind, json.loads(Path(glossary_path).read_text(encoding="utf-8")))
    if os.environ.get("PDFMATHREADER_LOCAL_TRANSLATION") == "1":
        # The native API receives source text, never an LLM instruction template.
        import urllib.request

        def local_translate(self, text, *unused, **options):
            request = urllib.request.Request(
                os.environ["OPENAI_BASE_URL"] + "/translate",
                data=json.dumps({"text": text}).encode(),
                headers={
                    "Authorization": "Bearer " + os.environ["OPENAI_API_KEY"],
                    "Content-Type": "application/json",
                },
            )
            with urllib.request.urlopen(request, timeout=60) as response:
                return json.load(response)["translation"]

        if kind == "pdf_math_fast":
            from pdf2zh.translator import OpenAITranslator
        else:
            from pdf2zh_next.translator.translator_impl.openai import OpenAITranslator

            def no_llm(self, *args, **kwargs):
                raise NotImplementedError("Apple Translation is a text translation API")

            OpenAITranslator.do_llm_translate = no_llm
        OpenAITranslator.do_translate = local_translate
    timings = {}
    checkpoint = perf_counter()

    def step(name):
        nonlocal checkpoint
        now = perf_counter()
        timings[name] = timings.get(name, 0) + (now - checkpoint) * 1000
        checkpoint = now

    source_pdf = pymupdf.open(input_path)
    source_page = source_pdf[selected - 1]
    records = []

    def box(values):
        return layout_box(values, source_page, kind)

    def write_sidecar(paragraphs):
        Path(sidecar).write_text(
            json.dumps(
                {
                    "schema": 2,
                    "engine": kind,
                    "page": selected,
                    "width": source_page.rect.width,
                    "height": source_page.rect.height,
                    "paragraphs": paragraphs,
                },
                ensure_ascii=False,
            ),
            encoding="utf-8",
        )

    if kind == "pdf_math_fast":
        from pdf2zh.converter import TranslateConverter

        output_language = next(
            (args[i + 1] for i, arg in enumerate(args[:-1]) if arg in ("-lo", "--lang-out")), ""
        )
        import pdf2zh.high_level as high_level

        original_stream = high_level.translate_stream
        original_document = high_level.Document
        stream_lines, stream_start = inspect.getsourcelines(original_stream)
        stream_tree = ast.parse(textwrap.dedent("".join(stream_lines)))
        source_document_lines = {
            stream_start + node.lineno - 1
            for node in ast.walk(stream_tree)
            if isinstance(node, ast.Assign)
            and any(
                isinstance(target, ast.Name) and target.id == "doc_en" for target in node.targets
            )
            and isinstance(node.value, ast.Call)
            and isinstance(node.value.func, ast.Name)
            and node.value.func.id == "Document"
        }

        class Timer:
            def add(self, name, seconds):
                timings[name] = timings.get(name, 0) + seconds * 1000

            def step(self, name):
                step(name)

        def timed_stream(*positional, **kwargs):
            step("model_and_cli_setup")
            kwargs["perf"] = Timer()
            callback = kwargs.get("callback")

            def progress_callback(progress):
                emit_fast_progress(progress)
                if callback:
                    callback(progress)

            # pdf2zh.high_level.translate_patch invokes this callback after
            # each native page, paragraph, or typesetting update. Keep the
            # caller's callback and add the app-owned stdout record beside it.
            kwargs["callback"] = progress_callback

            def mono_document(*args, **options):
                doc = original_document(*args, **options)
                caller = sys._getframe(1)
                if (
                    caller.f_code is original_stream.__code__
                    and caller.f_lineno in source_document_lines
                ):
                    # doc_en is only used for the unused bilingual output after
                    # its working copy is saved. Keep source save/font behavior;
                    # avoid a second font subset and duplicate PDF serialization.
                    doc.insert_file = lambda *a, **k: None
                    doc.move_page = lambda *a, **k: None
                    doc.subset_fonts = lambda *a, **k: None
                    doc.write = lambda *a, **k: b""
                return doc

            high_level.Document = mono_document
            try:
                result = original_stream(*positional, **kwargs)
                emit_kernel_progress("Finalize PDF", 0, 1, None)
                return result
            finally:
                high_level.Document = original_document

        high_level.translate_stream = timed_stream
        # Retain the layout detector's explicit formula boxes. Protected table
        # placeholders must not be mistaken for formula paragraphs.
        from pdf2zh.doclayout import OnnxModel

        original_predict = OnnxModel.predict

        def formula_predict(model, image, *args, **kwargs):
            results = original_predict(model, image, *args, **kwargs)
            for result in results:
                for detected in result.boxes:
                    label = result.names[int(detected.cls)]
                    if label not in ("isolate_formula", "formula", "equation"):
                        continue
                    x0, y0, x1, y1 = map(float, detected.xyxy.squeeze())
                    sx = source_page.rect.width / image.shape[1]
                    sy = source_page.rect.height / image.shape[0]
                    region = {
                        "x": max(0, x0 * sx),
                        "y": max(0, y0 * sy),
                        "width": (min(source_page.rect.width, x1 * sx) - max(0, x0 * sx)),
                        "height": (min(source_page.rect.height, y1 * sy) - max(0, y0 * sy)),
                    }
                    if region["width"] <= 0 or region["height"] <= 0:
                        continue
                    records.append(
                        {
                            "id": f"fast-formula-{selected}-{len(records)}",
                            "page": selected,
                            "text": "",
                            "translation": "",
                            "sourceBox": region,
                            "translatedBox": dict(region),
                            "fontSize": 12,
                            "isFormula": True,
                            "layoutLabel": label,
                            "layoutSource": "pdf2zh.doclayout",
                        }
                    )
            return results

        OnnxModel.predict = formula_predict
        step("imports")

        # OCR pages bypass TranslateConverter.receive_layout entirely. Reuse
        # upstream's paragraph reconstruction and typesetting, while tagging
        # each translated string so the reader receives the same sidecar
        # records as native-text pages.
        import pdf2zh.ocr as ocr_module

        original_ocr_paragraphs = ocr_module.ocr_paragraphs
        original_translate_ocr_page = ocr_module.translate_ocr_page

        def capture_ocr_page(page, detection, translator, font, thread, cancellation_event=None):
            paragraphs = original_ocr_paragraphs(page, detection)
            if not paragraphs:
                return original_translate_ocr_page(
                    page, detection, translator, font, thread, cancellation_event
                )

            translations = [None] * len(paragraphs)

            class TaggedText(str):
                def __new__(cls, value, index):
                    result = super().__new__(cls, value)
                    result.index = index
                    return result

            tagged = [
                (bounds, TaggedText(text, index), size, words)
                for index, (bounds, text, size, words) in enumerate(paragraphs)
            ]

            class CapturingTranslator:
                def __init__(self, delegate):
                    self.delegate = delegate

                def translate(self, text, *args, **kwargs):
                    output = self.delegate.translate(str(text), *args, **kwargs)
                    translations[text.index] = output
                    return output

            # translate_ocr_page resolves ocr_paragraphs from its module
            # globals. Return the captured list so OCR is reconstructed once.
            ocr_module.ocr_paragraphs = lambda *_args, **_kwargs: tagged
            try:
                result = original_translate_ocr_page(
                    page,
                    detection,
                    CapturingTranslator(translator),
                    font,
                    thread,
                    cancellation_event,
                )
            finally:
                ocr_module.ocr_paragraphs = original_ocr_paragraphs

            for index, (bounds, text, size, _words) in enumerate(paragraphs):
                text = str(text)
                if not text.strip():
                    continue
                region = {
                    "x": float(bounds.x0),
                    "y": float(bounds.y0),
                    "width": max(1, float(bounds.width)),
                    "height": max(1, float(bounds.height)),
                }
                translation = str(translations[index] or "")
                records.append(
                    {
                        "id": f"fast-ocr-{selected}-{len(records)}",
                        "page": selected,
                        "text": text,
                        "translation": translation,
                        "sourceBox": region,
                        "translatedBox": dict(region),
                        "fontSize": float(size or 12),
                        "sourceInput": text,
                        "translationOutput": translation,
                        "layoutSource": "pdf2zh.ocr",
                        "translatedWidth": "source-paragraph-width",
                    }
                )
            return result

        ocr_module.translate_ocr_page = capture_ocr_page
        original = TranslateConverter.receive_layout

        def capture(v):
            overlap_adjustments = fast_resolve_text_overlaps(v)
            index = v["id"]
            paragraph = v["pstk"][index]
            raw_source, raw_target = v["sstk"][index], v["news"][index]
            variables = ["".join(c.get_text() for c in chars) for chars in v["var"]]

            # Mirror the typesetter: unknown formula IDs are dropped, as upstream does.
            def formula(match):
                digits = match.group(1).replace(" ", "")
                return variables[int(digits)] if digits and int(digits) < len(variables) else ""

            def restore(text):
                return FAST_FORMULA_PLACEHOLDER.sub(formula, text)

            display_target, _ = fast_paragraph_indent(
                fast_formula_placeholders(raw_target, raw_source),
                paragraph.x,
                paragraph.x0,
                output_language,
            )
            text, translation = restore(raw_source), restore(display_target)
            if text.strip():
                values = [item for item in v["ops_vals"] if item.get("type").value == "text"]
                low = min(
                    (
                        item["dy"]
                        + v["y"]
                        - item["lidx"] * item["size"] * v["line_height"]
                        - item["size"] * 0.25
                        for item in values
                    ),
                    default=paragraph.y0,
                )
                high = max(
                    (
                        item["dy"]
                        + v["y"]
                        - item["lidx"] * item["size"] * v["line_height"]
                        + item["size"]
                        for item in values
                    ),
                    default=paragraph.y1,
                )
                records.append(
                    {
                        "id": f"fast-{selected}-{len(records)}",
                        "page": selected,
                        "text": text,
                        "translation": translation,
                        "sourceBox": box((paragraph.x0, paragraph.y0, paragraph.x1, paragraph.y1)),
                        "translatedBox": box((paragraph.x0, low, paragraph.x1, high)),
                        "fontSize": paragraph.size,
                        "sourceInput": raw_source,
                        "translationOutput": raw_target,
                        "formulaTexts": variables,
                        "layoutSource": "pdf2zh.converter",
                        "overlapAdjustments": overlap_adjustments,
                        "translatedWidth": "source-paragraph-width",
                    }
                )

        # Inject one capture per paragraph, instead of tracing every Python line
        # during parsing, provider calls and typesetting. Upstream files stay intact.
        tree = ast.parse(textwrap.dedent(inspect.getsource(original)))

        class CaptureParagraph(ast.NodeTransformer):
            count = 0
            indent_count = 0
            prose_count = 0
            grouping_count = 0

            def visit_FunctionDef(self, node):
                self.generic_visit(node)
                if node.name == "receive_layout":
                    node.body.insert(
                        0,
                        ast.parse(
                            "_preview_prose = set() if self.vfont else _preview_italic_prose(ltpage)"
                        ).body[0],
                    )
                    worker_indices = [
                        index
                        for index, child in enumerate(node.body)
                        if isinstance(child, ast.FunctionDef) and child.name == "worker"
                    ]
                    if len(worker_indices) == 1:
                        node.body.insert(
                            worker_indices[0] + 1,
                            ast.parse(
                                "sstk, pstk = _preview_group_paragraphs(sstk, pstk, _preview_group_url, _preview_group_token, var)"
                            ).body[0],
                        )
                        self.grouping_count += 1
                return node

            def visit_Call(self, node):
                self.generic_visit(node)
                if (
                    isinstance(node.func, ast.Attribute)
                    and isinstance(node.func.value, ast.Name)
                    and node.func.value.id == "executor"
                    and node.func.attr == "map"
                    and len(node.args) == 2
                    and isinstance(node.args[0], ast.Name)
                    and node.args[0].id == "worker"
                ):
                    return ast.Call(
                        func=ast.Name(id="_preview_progress_map", ctx=ast.Load()),
                        args=[node.func.value, *node.args],
                        keywords=node.keywords,
                    )
                if isinstance(node.func, ast.Name) and node.func.id == "vflag":
                    self.prose_count += 1
                    return ast.IfExp(
                        test=ast.parse("_preview_identity(child) in _preview_prose").body[0].value,
                        body=ast.Constant(value=False),
                        orelse=node,
                    )
                return node

            def visit_Compare(self, node):
                self.generic_visit(node)
                # Only the converter's two right-edge checks; glyph advance stays real.
                if (
                    isinstance(node.left, ast.BinOp)
                    and isinstance(node.left.op, ast.Add)
                    and isinstance(node.left.left, ast.Name)
                    and node.left.left.id == "x"
                    and isinstance(node.left.right, ast.Name)
                    and node.left.right.id == "adv"
                    and any(isinstance(op, ast.Gt) for op in node.ops)
                ):
                    node.left.right = (
                        ast.parse(
                            "_preview_wrap_advance(self, new, ptr, adv, size, _preview_language)"
                        )
                        .body[0]
                        .value
                    )
                return node

            def visit_Assign(self, node):
                self.generic_visit(node)
                # Use identical metrics for the emitted Latin glyphs and line wrapping.
                if (
                    len(node.targets) == 1
                    and isinstance(node.targets[0], ast.Name)
                    and node.targets[0].id == "adv"
                    and isinstance(node.value, ast.BinOp)
                    and isinstance(node.value.op, ast.Mult)
                    and isinstance(node.value.right, ast.Name)
                    and node.value.right.id == "size"
                ):
                    node.value = ast.BinOp(
                        left=node.value,
                        op=ast.Mult(),
                        right=ast.parse(
                            "1.08 if _preview_language.lower().split('-')[0] == 'zh' else 1.0"
                        )
                        .body[0]
                        .value,
                    )
                return node

            def visit_Dict(self, node):
                self.generic_visit(node)
                # Preserve source formula sizes; only ordinary translated Latin runs.
                values = {
                    key.value: value
                    for key, value in zip(node.keys, node.values)
                    if isinstance(key, ast.Constant)
                }
                if (
                    isinstance(values.get("font"), ast.Name)
                    and values["font"].id == "fcur"
                    and isinstance(values.get("size"), ast.Name)
                    and values["size"].id == "size"
                ):
                    for i, key in enumerate(node.keys):
                        if isinstance(key, ast.Constant) and key.value == "size":
                            node.values[i] = (
                                ast.parse(
                                    "size * (1.08 if fcur == 'tiro' and _preview_language.lower().split('-')[0] == 'zh' else 1.0)"
                                )
                                .body[0]
                                .value
                            )
                return node

            def visit_AnnAssign(self, node):
                if isinstance(node.target, ast.Name) and node.target.id == "cstk":
                    self.indent_count += 1
                    return [
                        *ast.parse("new = _preview_formula_placeholders(new, sstk[id])").body,
                        *ast.parse("new, x = _preview_indent(new, x, x0, _preview_language)").body,
                        node,
                    ]
                return node

            def visit_For(self, node):
                self.generic_visit(node)
                if (
                    isinstance(node.target, ast.Name)
                    and node.target.id == "vals"
                    and isinstance(node.iter, ast.Name)
                    and node.iter.id == "ops_vals"
                ):
                    self.count += 1
                    return [
                        ast.Expr(
                            value=ast.Call(
                                func=ast.Name(id="_preview_capture", ctx=ast.Load()),
                                args=[
                                    ast.Call(
                                        func=ast.Name(id="locals", ctx=ast.Load()),
                                        args=[],
                                        keywords=[],
                                    )
                                ],
                                keywords=[],
                            )
                        ),
                        node,
                    ]
                return node

        injector = CaptureParagraph()
        tree = injector.visit(tree)
        if (
            injector.count != 1
            or injector.indent_count != 1
            or injector.prose_count != 1
            or injector.grouping_count != 1
        ):
            raise RuntimeError("Fast paragraph capture is incompatible with this kernel version")
        namespace = {
            **original.__globals__,
            "_preview_capture": capture,
            "_preview_progress_map": fast_progress_map,
            "_preview_group_paragraphs": fast_group_paragraphs,
            "_preview_group_url": os.environ.get("PDFMATHREADER_PARAGRAPH_CONTINUATION_URL", ""),
            "_preview_group_token": os.environ.get(
                "PDFMATHREADER_PARAGRAPH_CONTINUATION_TOKEN", ""
            ),
            "_preview_indent": fast_paragraph_indent,
            "_preview_formula_placeholders": fast_formula_placeholders,
            "_preview_wrap_advance": fast_typography_advance,
            "_preview_italic_prose": fast_italic_prose_characters,
            "_preview_identity": id,
            "_preview_language": output_language,
        }
        exec(
            compile(ast.fix_missing_locations(tree), inspect.getsourcefile(original), "exec"),
            namespace,
        )
        TranslateConverter.receive_layout = namespace[original.__name__]
        # The reader consumes one page. Preserve its MediaBox, CropBox, rotation,
        # resources and annotations while preventing whole-document font work.
        page_pdf = pymupdf.open()
        page_pdf.insert_pdf(source_pdf, from_page=selected - 1, to_page=selected - 1)
        page_input = str(Path(input_path).with_name("selected.pdf"))
        page_pdf.save(page_input)
        page_pdf.close()
        args = [page_input if arg == input_path else arg for arg in args]
        page_flag = next(i for i, arg in enumerate(args) if arg in ("-p", "--pages"))
        args[page_flag + 1] = "1"
        step("select_page")
        from pdf2zh.pdf2zh import main

        status = main(args)
        step("output_write")
        timings["workerTotal"] = (perf_counter() - STARTED) * 1000
        Path(sidecar + ".timing.json").write_text(json.dumps(timings), encoding="utf-8")
    else:
        install_precise_capture(selected, box, write_sidecar)
        if capture_only:
            return
        import pdf2zh_next.high_level as precise_high_level

        original_precise_stream = precise_high_level.do_translate_async_stream

        async def progress_stream(*positional, **kwargs):
            async for event in original_precise_stream(*positional, **kwargs):
                emit_precise_progress(event)
                yield event

        # do_translate_file_async resolves do_translate_async_stream through
        # the high_level module, so this wraps both its CLI and native paths.
        precise_high_level.do_translate_async_stream = progress_stream
        os.environ["PREVIEW_CAPTURE_CONTEXT"] = json.dumps(
            [kind, sidecar, selected, input_path, args]
        )
        from pdf2zh_next.main import cli

        sys.argv = ["pdf2zh", *args]
        try:
            status = cli()
        except SystemExit as exit:
            status = exit.code

    if status not in (None, 0):
        sys.exit(status)
    if records or not Path(sidecar).exists():
        write_sidecar(records)
    source_pdf.close()


if __name__ == "__main__":
    main()

elif __name__ == "__mp_main__" and "PREVIEW_CAPTURE_CONTEXT" in os.environ:
    main(capture_only=True)
