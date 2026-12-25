"""Explicit Vietnamese adaptations, never mass-approve raw questions or imported answers."""
import json

REVIEWER = "644fed4b-28d2-47eb-b3ef-209d405655bd"
CARDS = [
    (15, 656, "Sampson", "Laptop kết nối hai màn hình ngoài",
     "Muốn dùng hai màn hình ngoài độc lập, hãy cung cấp model laptop, cổng xuất hình, bộ chuyển đổi và độ phân giải từng màn hình. Kiểm tra giới hạn số màn hình của máy và dock trước khi chọn phụ kiện."),
    (22, 2370, "gfrizzle", "Quạt máy tính kêu to khi CPU hoạt động",
     "Hỏi tiếng quạt tăng theo tải hay có tiếng cọ cơ khí liên tục. Quạt kêu to có thể liên quan tải CPU, nhiệt độ hoặc hao mòn. Cần kiểm tra thực tế trước khi kết luận phải thay quạt."),
    (70, 19362, "Feanor", "Máy chậm khi mở nhiều ứng dụng và thiếu RAM",
     "Khi mở nhiều ứng dụng cùng lúc, thiếu RAM có thể làm hệ điều hành phải chuyển dữ liệu ra ổ đĩa. Hỏi dung lượng RAM, mức sử dụng bộ nhớ và ổ đĩa lúc máy chậm. Xác định model và khả năng nâng cấp trước khi đề xuất RAM."),
    (276, 127533, "lprsd", "Hai màn hình hiển thị lệch màu",
     "Nếu màn hình laptop và màn hình ngoài lệch màu, hãy so sánh cài đặt màu và độ sáng. Có thể cần hiệu chỉnh màu cho từng màn hình. Chênh lệch màu chưa đủ để kết luận hỏng tấm nền."),
    (596, 207618, "v15", "Công suất bộ nguồn máy tính và điện năng sử dụng",
     "Công suất danh định của bộ nguồn PSU mô tả khả năng cấp điện. Mức điện tiêu thụ thay đổi theo tải của máy và hiệu suất bộ nguồn. Hãy hỏi cấu hình và nhu cầu sử dụng trước khi đề xuất đổi nguồn."),
]


# Reviewed Vietnamese summaries of public manufacturer support articles.
SUPPORT = [
    ("AUDIO", "Windows mất âm thanh, loa im hoặc tai nghe không phát tiếng",
     "https://support.microsoft.com/en-us/windows/hardware/audio/fix-sound-or-audio-problems-in-windows",
     "Kiểm tra ứng dụng có bị tắt tiếng, mức âm lượng và thiết bị đầu ra đang được chọn. Thử phát âm thanh trong ứng dụng khác và đối chiếu với tai nghe. Nếu chỉ lỗi sau cập nhật, ghi phiên bản trình điều khiển âm thanh."),
    ("BLUETOOTH", "Kết nối Bluetooth chập chờn hoặc liên tục mất ghép đôi",
     "https://support.microsoft.com/en-us/windows/hardware/bluetooth/bluetooth-keeps-disconnecting-in-windows",
     "Ghi nhận thiết bị nào mất kết nối, có xảy ra sau khi máy ngủ hay không. Kiểm tra thiết lập tiết kiệm năng lượng của bộ điều hợp và phiên bản trình điều khiển Bluetooth. Nếu chỉ một phụ kiện gặp lỗi, thử ghép phụ kiện đó với máy khác."),
    ("TOUCHPAD", "Bàn di chuột laptop không phản hồi, touchpad mất sau cập nhật",
     "https://support.microsoft.com/en-us/windows/hardware/input-devices/fix-touchpad-problems-in-windows",
     "Dùng chuột ngoài để kiểm tra xem Windows còn phản hồi. Tìm touchpad trong Device Manager và kiểm tra bản cập nhật trình điều khiển qua Windows Update. Ghi nhận thời điểm xảy ra lỗi và mã báo trên thiết bị trước khi yêu cầu kiểm tra phần cứng."),
    ("KEYBOARD", "Bàn phím ngoài bị liệt phím, mất kết nối hoặc không gõ được",
     "https://support.microsoft.com/en-us/windows/hardware/input-devices/mouse-and-keyboard-problems-in-windows",
     "Nếu dùng bàn phím USB, thử kết nối trực tiếp thay vì qua hub. Kiểm tra pin và đầu thu nếu là bàn phím không dây. Thử bàn phím trên máy khác. Với bàn phím tích hợp, so sánh bằng bàn phím ngoài và ghi lại nhóm phím gặp lỗi."),
    ("ETHERNET", "Cắm dây mạng LAN nhưng Windows không có kết nối Ethernet",
     "https://support.microsoft.com/en-us/windows/experience/connectivity-networking/fix-ethernet-connection-problems-in-windows",
     "Kiểm tra kết nối cáp giữa máy và cổng LAN của bộ định tuyến, trạng thái Ethernet trong cài đặt mạng. Thử dây khác và so sánh với máy khác trên cùng mạng để tách vấn đề của máy khỏi đường truyền."),
    ("CAMERA", "Camera hoặc webcam không hoạt động khi họp trực tuyến",
     "https://support.microsoft.com/en-us/windows/hardware/camera/camera-doesn-t-work-in-windows",
     "Kiểm tra nắp che, quyền truy cập camera của Windows và ứng dụng. So sánh với ứng dụng Camera, đóng ứng dụng có thể đang giữ camera. Nếu chỉ lỗi sau cập nhật, ghi nhận trạng thái thiết bị và trình điều khiển."),
    ("USB", "Cổng USB-C không nhận thiết bị hoặc dock không xuất hình",
     "https://support.microsoft.com/en-us/windows/hardware/usb/fix-usb-c-problems-in-windows",
     "Đối chiếu tính năng của từng cổng với yêu cầu của phụ kiện, kể cả hỗ trợ truyền hình ảnh. Thử cáp có hỗ trợ chức năng mong muốn, nối trực tiếp và ghi lại thông báo của Windows. Đầu cắm giống nhau chưa đủ xác nhận khả năng tương thích."),
    ("BATTERY", "Laptop tụt pin nhanh, pin chai hoặc thời gian sử dụng ngắn",
     "https://support.microsoft.com/en-gb/windows/experience/power-battery/caring-for-your-battery-in-windows",
     "So sánh thời gian dùng pin với cùng độ sáng và tải ứng dụng. Trên Windows, báo cáo pin từ powercfg /batteryreport cho biết dung lượng và lịch sử sử dụng. Đối chiếu dung lượng sạc đầy với dung lượng thiết kế trước khi yêu cầu kiểm tra pin."),
    ("BOOT", "Máy hiện logo nhưng Windows không khởi động, lặp Automatic Repair",
     "https://support.microsoft.com/en-us/windows/experience/startup-boot/startup-repair",
     "Ghi lại thông báo sau logo, phân biệt máy không có điện với máy đã vào môi trường khôi phục Windows. Startup Repair có thể kiểm tra lỗi tệp hệ thống hoặc cấu hình khởi động. Nếu có yêu cầu khóa khôi phục, hãy nhờ người quản lý thiết bị hỗ trợ. Chưa đủ căn cứ để thay ổ đĩa."),
    ("UPDATE", "Windows Update báo lỗi hoặc không cài được bản cập nhật",
     "https://support.microsoft.com/en-us/windows/experience/windows-update-troubleshooter",
     "Ghi mã lỗi, phiên bản Windows và bước bị dừng khi tải hoặc cài đặt. Dùng trình khắc phục sự cố Windows Update trong Get Help, rồi kiểm tra lại trạng thái cập nhật. Không suy ra lỗi phần cứng từ mã cập nhật đơn lẻ."),
    ("MIC", "Micro không thu tiếng hoặc người trong cuộc họp không nghe được",
     "https://support.microsoft.com/en-us/windows/hardware/drivers/fix-microphone-problems",
     "Kiểm tra đầu vào đang chọn trong Windows và trong ứng dụng họp, trạng thái tắt tiếng và quyền truy cập micro. Dùng phép thử ghi âm của Windows rồi nghe lại để phân biệt lỗi thiết bị với cài đặt ứng dụng."),
    ("FLICKER", "Màn hình Windows nhấp nháy hoặc chớp tắt liên tục",
     "https://support.microsoft.com/en-gb/windows/hardware/display-graphics/troubleshoot-screen-flickering-in-windows",
     "Mở Task Manager và quan sát cửa sổ này có nhấp nháy theo màn hình không. Nếu có, kiểm tra trình điều khiển đồ họa. Nếu chỉ những cửa sổ khác nhấp nháy, đối chiếu các ứng dụng vừa cài hoặc cập nhật. Chưa cần kết luận lỗi tấm nền."),
    ("DISPLAY-LAPTOP", "Màn hình laptop đen dù máy vẫn chạy, có thể còn con trỏ",
     "https://support.microsoft.com/en-us/windows/hardware/display-graphics/troubleshooting-blank-screens-in-windows",
     "Ghi nhận màn hình có hiện logo và đen trước hay sau đăng nhập. Thử ngắt màn hình ngoài và kiểm tra chế độ xuất hình. Nếu còn con trỏ, kiểm tra Windows Explorer qua Task Manager. Nếu lỗi bắt đầu sau cập nhật, kiểm tra trình điều khiển đồ họa trước khi nghi hỏng màn hình."),
    ("MEMORY", "Windows Memory Diagnostic báo lỗi bộ nhớ hoặc mã dừng IRQL_NOT_LESS_OR_EQUAL",
     "https://support.microsoft.com/en-us/windows/experience/performance-optimization/how-to-fix-error-0xa-irql-not-less-or-equal",
     "Ghi lại mã dừng và các thay đổi trình điều khiển gần đây. Lưu công việc trước khi dùng Windows Memory Diagnostic vì phép thử cần khởi động lại. Nếu công cụ báo lỗi bộ nhớ, nhờ kỹ thuật viên kiểm tra từng mô-đun và khe RAM. Mã dừng đơn lẻ chưa xác định được thanh RAM hỏng."),
    ("POWER-LAPTOP", "Laptop không lên nguồn, nhấn nút nguồn không phản hồi",
     "https://www.dell.com/support/kbdoc/en-us/000124389/how-to-troubleshoot-power-issues-on-a-dell-laptop",
     "Kiểm tra đèn báo sạc của laptop và bộ đổi nguồn. Quan sát dây, đầu cắm, thử ổ điện khác và tháo các thiết bị USB ngoài. Nếu có dấu hiệu hư hỏng thì ngừng sử dụng. Nếu đèn và quạt vẫn hoạt động nhưng không có hình, cần phân biệt với lỗi màn hình hoặc khởi động. Nhờ kỹ thuật viên kiểm tra bộ sạc đúng thông số, cổng sạc và pin nếu máy vẫn không phản hồi."),
    ("WIFI-PC", "Windows trên PC để bàn không thấy tùy chọn Wi-Fi",
     "https://support.microsoft.com/en-us/windows/experience/connectivity-networking/fix-wi-fi-connection-issues-in-windows",
     "Xác nhận máy tính để bàn có bộ điều hợp Wi-Fi. Trong Device Manager, mở Network adapters và kiểm tra bộ điều hợp không dây có bị vô hiệu hóa hoặc báo lỗi không. Kiểm tra chế độ máy bay và trình điều khiển đúng thiết bị. Thử cùng mạng bằng một thiết bị khác. Chưa thể kết luận hư phần cứng chỉ từ việc mất biểu tượng mạng."),
    ("POWER", "Máy tính không lên nguồn, bấm nút không có phản ứng",
     "https://www.dell.com/support/kbdoc/en-us/000125186/how-to-troubleshoot-power-issue-on-a-dell-desktop-or-all-in-one",
     "Phân biệt máy hoàn toàn không có đèn hoặc tiếng quạt với máy vẫn chạy nhưng màn hình đen. Đối với PC, kiểm tra ổ điện, dây cấp nguồn và công tắc ngoài của bộ nguồn nếu có. Ngừng dùng nếu dây hoặc đầu cắm hư hỏng. Ngắt các phụ kiện USB không cần thiết rồi thử lại. Nếu vẫn không có dấu hiệu cấp điện, nhờ kỹ thuật viên kiểm tra nguồn và bo mạch. Không tự mở bộ nguồn."),
    ("WIFI", "Mất biểu tượng Wi-Fi trên laptop Windows, không thấy mạng không dây",
     "https://www.asus.com/uk/support/faq/1057722/",
     "Nếu Wi-Fi biến mất, hãy kiểm tra chế độ máy bay và mục Bộ điều hợp mạng (Network adapters) trong Device Manager. Nếu bộ điều hợp bị vô hiệu hóa, bật lại. Nếu hiện dấu chấm than, ghi mã lỗi và kiểm tra trình điều khiển WLAN đúng model tại trang hỗ trợ của hãng. Nếu card vẫn biến mất sau khi khởi động lại, nhờ kỹ thuật viên kiểm tra card Wi-Fi. Chưa đủ căn cứ để mua card mới."),
    ("CHARGING", "Laptop cắm sạc USB-C không nhận điện hoặc sạc chậm",
     "https://www.asus.com/uk/support/faq/1044361/",
     "Đối chiếu đúng cổng USB-C có hỗ trợ sạc, công suất bộ sạc, cáp và yêu cầu của model. Thử bộ sạc chính hãng phù hợp trước khi kết luận pin hoặc cổng hỏng. Máy tắt khi rút sạc cần kiểm tra thêm tình trạng pin."),
    ("DISPLAY", "PC bật nguồn nhưng màn hình đen, không hiển thị hình ảnh",
     "https://support.microsoft.com/en-us/windows/hardware/display-graphics/troubleshooting-blank-screens-in-windows",
     "Kiểm tra nguồn màn hình, ngõ vào và dây tín hiệu. Thử màn hình khác để phân biệt sự cố hiển thị với lỗi khởi động. Hỏi màn hình có hiện logo lúc bật máy hay chỉ đen sau đăng nhập. Chưa kết luận phải thay màn hình hoặc card đồ họa."),
    ("BSOD", "Màn hình xanh, BSOD và mã lỗi WHEA_UNCORRECTABLE_ERROR",
     "https://support.microsoft.com/en-us/windows/experience/performance-optimization/how-to-fix-whea-uncorrectable-error",
     "Mã dừng WHEA_UNCORRECTABLE_ERROR có thể liên quan đến phần cứng. Ghi lại mã lỗi và thời điểm xảy ra, kiểm tra bản cập nhật Windows và thay đổi gần đây. Nếu lỗi lặp lại cần kiểm tra kỹ thuật trước khi chọn linh kiện."),
    ("STORAGE", "Cảnh báo sức khỏe ổ cứng SSD NVMe, ổ lưu trữ có lỗi hoặc chỉ đọc",
     "https://support.microsoft.com/en-us/windows/experience/storage-filemanagement/what-to-do-about-a-critical-warning-for-a-storage-device",
     "Ưu tiên sao lưu dữ liệu quan trọng khi Windows báo ổ lưu trữ có vấn đề. Kiểm tra tình trạng ổ trong phần quản lý ổ đĩa và mã cảnh báo. Trước khi đổi SSD phải xác minh chuẩn giao tiếp, kích thước và khe cắm của máy."),
    ("SLOW", "Máy tính chạy chậm, đầy ổ đĩa, thiếu bộ nhớ khi mở nhiều ứng dụng",
     "https://support.microsoft.com/en-us/windows/experience/performance-optimization/tips-to-improve-pc-performance-in-windows",
     "Mở Task Manager để đối chiếu mức sử dụng CPU, RAM và ổ đĩa khi máy chậm. Kiểm tra dung lượng trống, ứng dụng chạy nền và chương trình khởi động cùng máy. Nếu RAM thường xuyên đầy, kiểm tra khả năng nâng cấp và chuẩn bộ nhớ trước khi mua."),
]


def publish_cards(conn):
    # No credentials, permissions or impersonation of an administrator.
    conn.execute("""INSERT INTO users(id,email,full_name,status)
        VALUES (%s,'review-bot@repairtech.invalid','RepairTech • AI biên soạn tiếng Việt','archived')
        ON CONFLICT (id) DO NOTHING""", (REVIEWER,))
    if not conn.execute("""SELECT 1 FROM users WHERE id=%s AND email='review-bot@repairtech.invalid'
                        AND status='archived' AND password_hash IS NULL""", (REVIEWER,)).fetchone():
        raise ValueError("Incorrect review identity")
    added = 0
    for issue, question, author, title, content in CARDS:
        code = f"KAGGLE-ISS-{issue:06d}"
        source = conn.execute("""SELECT source_url,metadata FROM knowledge_documents
            WHERE code=%s AND version='12' AND status <> 'archived'""", (code,)).fetchone()
        if not source:
            continue
        url, data = source
        if (not url.startswith(f"https://superuser.com/questions/{question}/") or
                data.get('author') != author or data.get('license') != 'CC BY-SA 4.0'):
            raise ValueError("Unexpected attribution for " + code)
        metadata = dict(source_code=code, source_version="12", author=author, author_url=data.get("author_url"),
                        license="CC BY-SA 4.0", license_url="https://creativecommons.org/licenses/by-sa/4.0/",
                        changes="Tóm lược, Việt hóa, bổ sung câu hỏi làm rõ", review="ai_curated", locale="vi")
        doc = conn.execute("""INSERT INTO knowledge_documents
            (code, title, version, source_url, metadata, status, reviewed_at, reviewed_by)
            VALUES (%s,%s,'1',%s,%s,'approved',now(),%s) ON CONFLICT (code,version) DO NOTHING RETURNING id""",
            ("VI-" + code, title, url, json.dumps(metadata, ensure_ascii=False), REVIEWER)).fetchone()
        if doc:
            conn.execute("INSERT INTO knowledge_chunks(doc_id,chunk_no,content) VALUES (%s,0,%s)",
                         (doc[0], f"{title}\n{content}\nViệt hóa từ Super User • {author} • CC BY-SA 4.0"))
            added += 1
    for topic, title, url, body in SUPPORT:
        doc = conn.execute("""INSERT INTO knowledge_documents
            (code,title,version,source_url,metadata,status,reviewed_at,reviewed_by)
            VALUES (%s,%s,'1',%s,%s,'approved',now(),%s)
            ON CONFLICT (code,version) DO NOTHING RETURNING id""",
            ("VI-SUPPORT-" + topic, title, url, json.dumps({"locale":"vi","review":"ai_curated",
             "topic":topic, "source":"ASUS" if "asus.com" in url else "Dell" if "dell.com" in url else "Microsoft"}), REVIEWER)).fetchone()
        if doc:
            conn.execute("INSERT INTO knowledge_chunks(doc_id,chunk_no,content) VALUES (%s,0,%s)",
                         (doc[0], title + "\n" + body))
            added += 1
    return added
