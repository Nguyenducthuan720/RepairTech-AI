"""Recognises a customer who tried the suggested checks and still has the fault."""
import re
import unicodedata


def plain(text: str) -> str:
    # "vấn đề", "tư vấn", "vân tay" and "văn phòng" would all fold to "vẫn".
    text = re.sub(r"\bv[ấâăầậắặ]n\b", " ", unicodedata.normalize("NFC", text.casefold()))
    text = "".join(c for c in unicodedata.normalize("NFD", text.replace("đ", "d")) if unicodedata.category(c) != "Mn")
    text = re.sub(r"\b(?:ko|k|kh|hok|hk|hong|chang|cha)\b", "khong", re.sub(r"[^\S\n]+", " ", text))
    text = re.sub(r"\b(?:dc|dk|duocj)\b", "duoc", text)
    return re.sub(r"\b(?:chx|ch)\b", "chua", text).strip()


_STILL = re.compile(
    r"\bvan(?: cu| dang)? (?:"
    r"khong(?! (?:hieu|biet|ro|muon|dam|sao\b))|"
    r"chua(?! (?:hieu|biet|ro|mua|dat|tim|dam|nhan duoc hang|thay (?:pin|ram|sac|o|man|quat|nguon|ban)))|"
    r"con(?! (?:bao hanh|moi|tot|on|hang|thac mac|cau hoi|dung|chay|\d))|"
    r"bi|loi|nhu (?:cu|vay|the)|vay|the|y (?:nguyen|nhu|chang)|nong|cham|lag|giat|treo|tat|tut|den|xanh|nhay|chop|sap|re|im|keu|liet)\b"
    r"|\b(?:khong|chua) (?:an thua|hieu qua|co (?:tac dung|ket qua|hieu qua)|khac phuc|(?:sua|giai quyet|xu ly) duoc)\b"
    r"|\bcung khong (?:duoc|an thua|het|xong)\b|\b(?:bo tay|het cach)\b|\b(?:y )?nhu cu\b"
    r"|\bda (?:thu|lam)\b[^.;\n]{0,60}\b(?:khong|chua) (?:duoc|het)\b"
    r"|\b(?:thu|lam)(?: \w+){0,5} roi(?: \w+){0,2} (?:khong|chua) (?:duoc|het)\b")
_NOT_TRIED = re.compile(r"\b(?:chua|khong)(?: (?:kip|dam|co|he|tung|biet))* (?:thu|lam|kiem tra)\b(?! duoc)")
_FIXED_NOW = re.compile(r"\b(?:gio|nay|sau do|cuoi cung)(?: \w+){0,3} (?:duoc roi|het(?: loi)?|on|binh thuong)\b(?! chua)")

_PARTS = {
    "CHARGER": r"(?<!cap )(?<!day )(?<!cong )(?:cu |bo )?sac|adapter", "LAPTOP_BATTERY": r"pin", "RAM": r"(?:thanh )?ram",
    "SSD": r"(?:o cung )?ssd|o cung", "HDD": r"(?:o cung )?hdd|o cung", "FAN": r"quat|tan nhiet", "SCREEN": r"man hinh",
    "KEYBOARD": r"ban phim", "PSU": r"(?:bo |cuc )?nguon(?: may)?|psu",
}
_NOT_DONE = re.compile(r"\b(?:chua|khong|nen|muon|dinh|se|phai|can|neu|hay|co the)(?: \w+)?\s*$")


_TRIED = re.compile(r"\b(?:da|thu|lam|cai|doi|thay|theo)\b")
_FIXED = re.compile(r"(?<!khong )(?<!chua )\b(?:(?:duoc|on|het(?: loi| bi)?|ngon) (?:roi|lai)|da (?:sua |khac phuc )?(?:duoc|het|on|xong)|"
                    r"het loi|binh thuong (?:roi|lai|tro lai)|(?:da|lai) binh thuong|hoat dong (?:lai|binh thuong|tot))\b")


def tried(text: str) -> bool:
    return bool(_TRIED.search(plain(text)))


def fixed(text: str) -> bool:
    return bool(_FIXED.search(plain(text))) and "?" not in text and still_broken(text) is None


def still_broken(text: str) -> str | None:
    """The part of the message that says what is still wrong, or None."""
    clean = plain(text)
    match = _STILL.search(clean)
    if not match or _NOT_TRIED.search(clean) or _FIXED_NOW.search(clean[match.end():]):
        return None
    return clean[match.start():]


def ruled_out(texts: list[str]) -> list[str]:
    """Parts already replaced or swapped for a working one. Offering them again would waste the customer's money."""
    found = set()
    for text in texts:
        for clause in re.split(r"[,.;!?\n]|\b(?:nhung|ma)\b", plain(text)):
            for code, part in _PARTS.items():
                for match in re.finditer(
                        rf"\b(?:(?:thu|doi|thay|mua|cam|dung|lap|gan)(?: \w+){{0,3}} (?:{part})(?: (?!khe|cong|o dien)\w+){{0,2}} "
                        rf"(?:khac|moi|ngoai|zin|chinh hang)|da (?:thay|doi|mua)(?: ca| luon| them)? (?:{part}))\b"
                        r"(?! sang| cong| khe)", clause):
                    # "Có nên thay pin mới" is a question, not something already done.
                    if not _NOT_DONE.search(clause[:match.start()]):
                        found.add(code)
    return sorted(found)
