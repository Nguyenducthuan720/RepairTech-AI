"""Decide, without Gemini, whether a message is something this assistant can help with (BR-064)."""

import re

ABOUT = "Mình là trợ lý của RepairTech AI, chuyên tư vấn lỗi và linh kiện của laptop, PC."
EXAMPLES = "Bạn có thể hỏi như: “Laptop cắm sạc không vào pin” hoặc “PC bật lên nhưng màn hình đen”."
OUTSIDE = f"Câu này nằm ngoài phạm vi hỗ trợ của mình. {ABOUT}\n{EXAMPLES}"
OTHER_DEVICE = ("RepairTech AI chỉ tư vấn laptop và PC. Với điện thoại, máy in hoặc thiết bị khác, "
                "bạn hãy liên hệ trung tâm chuyên về thiết bị đó.")
UNLAWFUL = ("Mình không hỗ trợ bẻ khóa, xâm nhập mạng hoặc mở máy của người khác. "
            "Nếu đây là máy của bạn, hãy mang máy kèm giấy tờ mua hàng tới cửa hàng để được kiểm tra.")

_DEVICE = re.compile(
    r"\b(?:iphone|ipad|dien thoai|smartphone|may tinh bang|may in|may photo|may chieu|tivi|smart tv|tu lanh|may giat|"
    r"may lanh|dieu hoa|quat (?:dien|tran|treo tuong|hoi nuoc)|noi com|lo vi song|bep (?:tu|ga|dien)|loa (?:keo|bluetooth)|"
    r"may (?:bom|khoan|loc|hut am|say)|xe may|xe dap|o to|may anh|dong ho)\b")
_COMPUTER = re.compile(r"\b(?:may|laptop|notebook|macbook|pc|desktop|windows|win ?1[01]|cong usb|usb)\b")
# "Không nhận iphone" is about the computer's port, not about the phone.
_LINKED = re.compile(r"\b(?:nhan|thay|ket noi|noi|cam|copy|chep|chuyen|qua|voi)\b.*" + _DEVICE.pattern)
# "Điện thoại vẫn vào mạng bình thường" compares against the computer.
_COMPARED = re.compile(r"\b(?:van|binh thuong|thi (?:duoc|lai|khong sao))\b")

_UNLAWFUL = re.compile(
    r"\b(?:hack|crack|be khoa)\b|\bkey (?:lau|crack)\b"
    r"|\b(?:mo|pha|vuot|go) (?:khoa|mat khau|pass\w*)\b.*\b(?:nhat duoc|an cap|an trom|nguoi khac|cua ban (?:gai|trai)|trom)\b"
    r"|\b(?:laptop|may|pc)\b.*\b(?:nhat duoc|an cap duoc|an trom)\b.*\b(?:khoa|mat khau|pass\w*)\b"
    r"|\b(?:mat khau|pass|vao) wi ?fi (?:cua )?(?:nha )?(?:hang xom|nguoi khac)\b")
_WAS_HACKED = re.compile(r"\b(?:bi|dang bi|da bi|so) (?:hack|crack|be khoa)\b")

_HELLO = re.compile(r"(?:(?:xin )?chao|hello|hi|alo|hey)(?: (?:ban|shop|ad|admin|em|anh|chi|ai|bot|a|nhe|moi nguoi))*")
_THANKS = re.compile(r"(?:(?:ok|da|vang|roi) )*(?:cam on|thanks?|thank you|tks)(?: (?:ban|shop|ad|em|anh|chi|ai|bot|you|nhieu|nhe|a|da|rat|nha))*")
_WHO = re.compile(r"\b(?:ban|em|bot) (?:la (?:ai|gi|bot|nguoi)|ten (?:la )?gi|lam duoc (?:nhung )?gi|giup duoc (?:nhung )?gi|"
                  r"(?:dung|chay|su dung) (?:model|mo hinh|ai) (?:gi|nao))\b")

# Questions about the shop have a page of their own. The assistant must not guess the answer.
_PAGES = (
    (r"(?:don hang|don (?:cua|em|minh|toi|so)) (?:\w+ ){0,4}(?:dau|chua|den|toi|khi nao|bao gio|tinh trang)|(?:kiem tra|theo doi|tra cuu|huy|xem) (?:\w+ )?don(?: hang)?|"
     r"(?:khi nao|bao gio) (?:\w+ )?(?:giao|nhan duoc) hang",
     "Mình không xem được đơn hàng của bạn. Hãy mở trang “Đơn hàng” để xem trạng thái, theo dõi hoặc hủy đơn chờ xác nhận."),
    (r"(?:doi|tra|hoan) (?:lai )?(?:hang|tien|san pham)",
     "Bạn mở trang “Đơn hàng”, chọn đơn đã giao rồi gửi yêu cầu trả hàng trong 7 ngày kể từ khi nhận."),
    (r"(?:chinh sach|thoi han|thoi gian|dieu kien|quy dinh) bao hanh|bao hanh (?:the nao|ra sao|bao lau|may thang|o dau)",
     "Thời hạn bảo hành ghi ở từng sản phẩm và từng báo giá. Đơn đã mua có phiếu bảo hành điện tử ở trang “Đơn hàng”, "
     "bạn gửi yêu cầu bảo hành tại đó."),
    (r"(?:may gio|gio nao|khi nao|bao gio) (?:\w+ )?(?:mo|dong) cua|(?:mo|dong) cua (?:\w+ )?(?:may gio|gio nao|khi nao|luc nao|chua)|gio lam viec|"
     r"(?:shop|cua hang|tiem) (?:\w+ ){0,2}(?:o dau|dia chi)|dia chi (?:shop|cua hang|tiem)",
     "Mỗi cửa hàng có địa chỉ và giờ làm việc riêng. Bạn mở trang “Đặt lịch sửa” để xem cửa hàng gần mình và chọn giờ còn trống."),
    (r"(?:co |phi |tien )(?:giao hang|ship)|(?:giao hang|ship) (?:\w+ ){0,2}(?:khong|bao nhieu|may ngay|bao lau)|thanh toan (?:the nao|bang gi|ra sao)",
     "Phí giao hàng và cách thanh toán hiện ở trang “Giỏ hàng” trước khi bạn đặt đơn."),
    (r"(?:laptop|pc|may(?: tinh)?) (?:nao|gi) (?:\w+ )?(?:tot|phu hop|ngon|ben|re|dang mua)|"
     r"(?:nen mua|tu van mua|muon mua) (?:laptop|pc|may tinh|may ban)",
     "Mình chỉ tư vấn lỗi và linh kiện, chưa tư vấn chọn mua laptop. "
     "Nếu cần máy bàn, bạn mở trang “Build PC” và nhập nhu cầu cùng ngân sách để nhận cấu hình gợi ý."),
)

# Any of these may start a real report, so only a message with none of them is called unrelated.
_TECHNICAL = re.compile(
    r"\b(?:may|laptop|notebook|macbook|pc|desktop|man|man hinh|ram|bo nho|ssd|hdd|nvme|o (?:cung|dia|c|d)|pin|sac|adapter|cu sac|nguon|psu|"
    r"quat|nong|nhiet|phim|chuot|touch ?pad|loa|mic\w*|tai nghe|am thanh|tieng|keu|wi ?fi|mang|internet|lan|ethernet|bluetooth|usb\w*|type ?c|"
    r"hdmi|cong|cap|win\w*|driver|bios|uefi|boot|khoi dong|treo|lag|giat|cham|loi|error|hong|hu|hu hong|mat|khong (?:len|vao|nhan|chay|mo|bat|tat|co)|"
    r"xanh|den thui|bsod|virus|ma doc|phan mem|cai (?:dat|lai|win)|app|ung dung|game|fps|card|vga|gpu|cpu|chip|main\w*|mainboard|tan nhiet|"
    r"keo|ban le|webcam|camera|van tay|mat khau|file|du lieu|update|cap nhat|bip|beep|nhay|chop|soc|chay|tat|bat|len|vao|logo|reset|restart|"
    r"linh kien|nang cap|sua|ve sinh|bao tri|kiem tra|0x\w+|thinkpad|dell|asus|acer|lenovo|hp|msi|vaio|surface|gigabyte)\b")


def _phrase(pattern):
    return re.compile(r"\b(?:" + pattern + r")\b")


_PAGES = tuple((_phrase(pattern), answer) for pattern, answer in _PAGES)


def other_device(text: str) -> bool:
    """`text` is normalized. The report is about a phone, printer or household appliance."""
    return (bool(_DEVICE.search(text)) and not _LINKED.search(text) and not _COMPARED.search(text)
            and not _COMPUTER.search(_DEVICE.sub(" ", text)))


def is_technical(text: str) -> bool:
    return bool(_TECHNICAL.search(text))


def reply_outside(text: str, known_symptom: bool, earlier: str = "") -> str | None:
    """The reply for a message that needs no diagnosis, or None. Both texts are normalized."""
    text = text.strip(" .,!?~:)(")
    if _UNLAWFUL.search(text) and not _WAS_HACKED.search(text):
        return UNLAWFUL
    if other_device(text):
        return OTHER_DEVICE
    if known_symptom:
        return None
    if _HELLO.fullmatch(text):
        return f"Chào bạn! {ABOUT}\n{EXAMPLES}"
    if _THANKS.fullmatch(text):
        return "Không có gì ạ. Khi máy có dấu hiệu lạ, bạn cứ mô tả ở đây nhé."
    if _WHO.search(text):
        return f"{ABOUT} Câu trả lời dựa trên tài liệu đã được duyệt và chỉ là tư vấn sơ bộ.\n{EXAMPLES}"
    for pattern, answer in _PAGES:
        if pattern.search(text):
            return answer
    # A short answer such as "hôm qua" belongs to the report before it.
    if not is_technical(text) and not is_technical(earlier):
        return OUTSIDE
    return None
