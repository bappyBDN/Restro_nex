"""Bangla-first formatting and speech normalization.

Display: ৳ with Bangladeshi lakh grouping (৳৯,৪২,৭৪৭), Bangla digits in Bangla mode.
Speech: numbers, money, percentages and dates become Bangla words so any TTS voice pronounces them naturally.
Normalization never changes a value: it only re-spells digits that already exist in the verified text.
"""
import re
from datetime import date, datetime

from app.core.utils import BDT

BN_DIGITS = str.maketrans("0123456789", "০১২৩৪৫৬৭৮৯")
EN_DIGITS = str.maketrans("০১২৩৪৫৬৭৮৯", "0123456789")
BN_MONTHS = ["জানুয়ারি", "ফেব্রুয়ারি", "মার্চ", "এপ্রিল", "মে", "জুন", "জুলাই", "আগস্ট", "সেপ্টেম্বর", "অক্টোবর", "নভেম্বর", "ডিসেম্বর"]
EN_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

_W = ("শূন্য এক দুই তিন চার পাঁচ ছয় সাত আট নয় দশ এগারো বারো তেরো চৌদ্দ পনেরো ষোলো সতেরো আঠারো উনিশ "
      "বিশ একুশ বাইশ তেইশ চব্বিশ পঁচিশ ছাব্বিশ সাতাশ আঠাশ ঊনত্রিশ ত্রিশ একত্রিশ বত্রিশ তেত্রিশ চৌত্রিশ পঁয়ত্রিশ ছত্রিশ "
      "সাঁইত্রিশ আটত্রিশ ঊনচল্লিশ চল্লিশ একচল্লিশ বিয়াল্লিশ তেতাল্লিশ চুয়াল্লিশ পঁয়তাল্লিশ ছেচল্লিশ সাতচল্লিশ আটচল্লিশ "
      "ঊনপঞ্চাশ পঞ্চাশ একান্ন বাহান্ন তিপ্পান্ন চুয়ান্ন পঞ্চান্ন ছাপ্পান্ন সাতান্ন আটান্ন ঊনষাট ষাট একষট্টি বাষট্টি তেষট্টি "
      "চৌষট্টি পঁয়ষট্টি ছেষট্টি সাতষট্টি আটষট্টি ঊনসত্তর সত্তর একাত্তর বাহাত্তর তিয়াত্তর চুয়াত্তর পঁচাত্তর ছিয়াত্তর সাতাত্তর "
      "আটাত্তর ঊনআশি আশি একাশি বিরাশি তিরাশি চুরাশি পঁচাশি ছিয়াশি সাতাশি আটাশি ঊননব্বই নব্বই একানব্বই বিরানব্বই "
      "তিরানব্বই চুরানব্বই পঁচানব্বই ছিয়ানব্বই সাতানব্বই আটানব্বই নিরানব্বই").split()
assert len(_W) == 100


def bn_digits(s) -> str:
    return str(s).translate(BN_DIGITS)


def en_digits(s: str) -> str:
    return s.translate(EN_DIGITS)


def group_lakh(n: int) -> str:
    """942747 → '9,42,747' (Bangladeshi/Indian grouping)."""
    s = str(abs(int(n)))
    if len(s) > 3:
        head, tail = s[:-3], s[-3:]
        parts = []
        while len(head) > 2:
            parts.insert(0, head[-2:])
            head = head[:-2]
        if head:
            parts.insert(0, head)
        s = ",".join(parts + [tail])
    return ("-" if n < 0 else "") + s


def money(paisa: int | None, lang: str = "bn") -> str:
    if paisa is None:
        return "—"
    neg = paisa < 0
    p = abs(int(paisa))
    taka, rem = divmod(p, 100)
    s = group_lakh(taka) + (f".{rem:02d}" if rem else "")
    s = ("−" if neg else "") + "৳" + s
    return bn_digits(s) if lang == "bn" else s


def num(n, lang: str = "bn") -> str:
    if n is None:
        return "—"
    if isinstance(n, int):
        s = group_lakh(n)
    else:
        s = str(n)
    return bn_digits(s) if lang == "bn" else s


def pct_text(p: str | None, lang: str = "bn") -> str:
    if p is None:
        return "—"
    return (bn_digits(p) if lang == "bn" else p) + "%"


def day_text(d: date | str, lang: str = "bn") -> str:
    if isinstance(d, str):
        d = date.fromisoformat(d[:10])
    if lang == "bn":
        return f"{bn_digits(d.day)} {BN_MONTHS[d.month - 1]}"
    return f"{d.day} {EN_MONTHS[d.month - 1]}"


def time_text(iso: str, lang: str = "bn") -> str:
    t = datetime.fromisoformat(iso).astimezone(BDT)
    h12 = t.hour % 12 or 12
    if lang == "bn":
        part = "ভোর" if t.hour < 6 else "সকাল" if t.hour < 12 else "দুপুর" if t.hour < 15 else "বিকেল" if t.hour < 18 else "সন্ধ্যা" if t.hour < 20 else "রাত"
        return f"{part} {bn_digits(h12)}:{bn_digits(f'{t.minute:02d}')}"
    return f"{h12}:{t.minute:02d} {'AM' if t.hour < 12 else 'PM'}"


def hour_label(h: int, lang: str = "bn") -> str:
    h12 = h % 12 or 12
    if lang == "bn":
        part = "ভোর" if h < 6 else "সকাল" if h < 12 else "দুপুর" if h < 15 else "বিকেল" if h < 18 else "সন্ধ্যা" if h < 20 else "রাত"
        return f"{part} {bn_digits(h12)}টা"
    return f"{h12} {'AM' if h < 12 else 'PM'}"


# ---------------------------------------------------------------- number → Bangla words

def bn_words(n: int) -> str:
    if n < 0:
        return "ঋণাত্মক " + bn_words(-n)
    if n < 100:
        return _W[n]
    out = []
    crore, n = divmod(n, 10_000_000)
    if crore:
        out.append(bn_words(crore) + " কোটি")
    lakh, n = divmod(n, 100_000)
    if lakh:
        out.append(_W[lakh] + " লক্ষ")
    thousand, n = divmod(n, 1000)
    if thousand:
        out.append(_W[thousand] + " হাজার")
    hundred, n = divmod(n, 100)
    if hundred:
        out.append(_W[hundred] + "শো")
    if n:
        out.append(_W[n])
    return " ".join(out)


def _decimal_words(s: str) -> str:
    whole, _, frac = s.partition(".")
    w = bn_words(int(whole or 0))
    if frac and int(frac):
        w += " দশমিক " + " ".join(_W[int(c)] for c in frac.rstrip("0"))
    return w


_MONEY = re.compile(r"(−|-)?৳\s?(\d(?:[\d,]*\d)?)(?:\.(\d{1,2}))?")
_PCT = re.compile(r"(\d+(?:\.\d+)?)\s?%")
_ISO = re.compile(r"\b(\d{4})-(\d{2})-(\d{2})\b")
_NUM = re.compile(r"(?<![A-Za-z\d])(\d(?:[\d,]*\d)?(?:\.\d+)?)(?![A-Za-z\d])")
_TIME = re.compile(r"(?<!\d)(\d{1,2}):(\d{2})(?!\d)")


def speech_bn(text: str) -> str:
    """Re-spell digits in verified Bangla text as words. Table codes like T12 are left as written."""
    s = en_digits(text)

    def money_sub(m):
        taka = int(m.group(2).replace(",", ""))
        w = bn_words(taka) + " টাকা"
        if m.group(3) and int(m.group(3)):
            w += " " + bn_words(int(m.group(3).ljust(2, "0"))) + " পয়সা"
        return ("ঋণাত্মক " if m.group(1) else "") + w

    s = _MONEY.sub(money_sub, s)
    s = _PCT.sub(lambda m: _decimal_words(m.group(1)) + " শতাংশ", s)
    s = _ISO.sub(lambda m: f"{bn_words(int(m.group(3)))} {BN_MONTHS[int(m.group(2)) - 1]} {bn_words(int(m.group(1)))}", s)
    s = _TIME.sub(lambda m: bn_words(int(m.group(1))) + "টা" + (" " + bn_words(int(m.group(2))) + " মিনিট" if int(m.group(2)) else ""), s)
    s = _NUM.sub(lambda m: _decimal_words(m.group(1).replace(",", "")), s)
    return s.replace("·", ",").replace("—", ",")


def speech_en(text: str) -> str:
    s = re.sub(r"(−|-)?৳\s?(\d(?:[\d,]*\d)?(?:\.\d{1,2})?)", lambda m: ("minus " if m.group(1) else "") + m.group(2) + " taka", text)
    return s.replace("·", ",").replace("—", ",")


def speech_text(text: str, lang: str) -> str:
    return speech_bn(text) if lang == "bn" else speech_en(text)
