"""Vietnamese drafts for a person to review in the admin portal. Never approves anything.

Previews by default; --apply inserts the missing ones with status='draft'.
"""
import argparse
import json

import psycopg

from project_db import project_connection

LICENSE_URL = "https://creativecommons.org/licenses/by-sa/4.0/"

# (source issue in the Kaggle import, title, summary). Author and link come from the imported row.
COMMUNITY = [
    (45, "Có nên cắm sạc laptop liên tục khi pin đã đầy 100%",
     "Khi pin đạt 100%, mạch sạc ngừng nạp và máy dùng điện trực tiếp từ bộ sạc, nên cắm sạc liên tục không gây sạc quá mức. Điều cần tránh là nhiệt: máy nóng lâu khi chơi game hoặc chạy nặng làm pin nhanh xuống cấp. Hãy giữ khe thoát gió thông thoáng và hỏi xem máy có thường xuyên nóng khi cắm sạc không."),
    (78, "Phím F1 đến F12 trên laptop phải giữ Fn mới dùng được",
     "Nhiều laptop đặt hàng phím trên cùng ưu tiên chức năng đa phương tiện như âm lượng, độ sáng, nên phải giữ thêm Fn để dùng F1 đến F12. Đây là cài đặt, không phải bàn phím hỏng. Có thể đổi lại trong BIOS/UEFI của máy. Tên mục khác nhau theo hãng, hãy hỏi model để hướng dẫn đúng."),
    (92, "PC tự tắt nguồn khi chơi một số game nặng",
     "Máy tắt hẳn chỉ khi chơi game nặng thường liên quan quá nhiệt hoặc bộ nguồn không đủ công suất cho card đồ họa. Hãy đối chiếu công suất ghi trên nguồn với mức hãng card khuyến nghị và theo dõi nhiệt độ khi chơi. Cần biết model card, model nguồn và cấu hình trước khi đề xuất thay linh kiện."),
    (97, "Lắp RAM vượt dung lượng bo mạch chủ hỗ trợ",
     "Nếu lắp nhiều RAM hơn mức bo mạch chủ hỗ trợ, máy có thể chỉ nhận đến mức tối đa, không khởi động, phát tiếng bíp báo lỗi bộ nhớ hoặc bị màn hình xanh. Kết quả tùy từng bo mạch. Trước khi mua, hãy tra mức RAM tối đa và loại RAM trong tài liệu của bo mạch hoặc laptop."),
    (103, "Dùng bộ sạc laptop không chính hãng có an toàn không",
     "Bộ sạc thay thế phải khớp nhiều điểm: đầu cắm đúng kích thước, đúng cực tính, điện áp (V) bằng bộ sạc gốc và dòng điện (A) bằng hoặc lớn hơn. Dòng thấp hơn mức máy cần có thể làm sạc rất chậm. Hãy so thông số in trên hai bộ sạc. Nếu sai điện áp hoặc ngược cực tính thì không được cắm."),
    (175, "Touchpad laptop nhảy loạn khi đang cắm sạc",
     "Nếu bàn di chuột chỉ chạy sai khi cắm sạc, bộ sạc có thể đang gây nhiễu điện. Hãy rút sạc và dùng pin để so sánh. Lỗi hết khi rút sạc và xuất hiện sau khi đổi bộ sạc thì nên thử bộ sạc đúng chuẩn của máy trước khi nghĩ đến thay touchpad."),
    (441, "Máy khởi động lại đột ngột, nhật ký Windows báo Kernel-Power",
     "Sự kiện Kernel-Power cho biết máy bị tắt không đúng cách, chưa chỉ ra linh kiện hỏng. Hãy tắt tùy chọn tự khởi động lại khi hệ thống lỗi (System Properties, mục Startup and Recovery) để đọc được mã màn hình xanh nếu có. Tháo các thiết bị USB và card mở rộng không cần thiết rồi thử lại. Ghi lại thời điểm bị: khi tải nặng, khi ngủ hay ngẫu nhiên."),
    (559, "Vệ sinh bụi máy tính bằng máy hút bụi",
     "Không nên dùng máy hút bụi cho linh kiện máy tính vì có thể sinh tĩnh điện và làm quạt quay quá mức. Cách phù hợp là tắt máy, rút nguồn, giữ cánh quạt đứng yên và thổi bụi bằng khí nén thành từng nhịp ngắn. Laptop phải mở máy mới sạch hết bụi, nên nhờ kỹ thuật viên nếu chưa từng tháo."),
    (889, "MemTest86 báo lỗi, cách tìm thanh RAM hỏng",
     "Khi máy có nhiều thanh RAM và phép thử bộ nhớ báo lỗi, hãy tắt máy, rút nguồn rồi thử theo cách loại trừ: chỉ để lại một nửa số thanh và chạy lại, sau đó thử từng thanh riêng. Có thể có nhiều hơn một thanh lỗi nên cần kiểm tra hết. Địa chỉ lỗi trên màn hình không đủ để biết chắc thanh nào hỏng. Nếu chưa quen tháo lắp, hãy nhờ kỹ thuật viên."),
    (931, "Âm lượng máy tính tự giảm khi cắm thiết bị USB hoặc khi có cuộc gọi",
     "Windows có thể tự giảm âm lượng khi nhận thấy hoạt động liên lạc. Mở cài đặt Sound trong Control Panel, chọn thẻ Communications và chọn Do nothing. Nếu âm lượng vẫn tự giảm, kiểm tra thiết bị đầu ra có bị đổi khi cắm USB không. Đây thường là cài đặt, chưa phải lỗi loa."),
    (1004, "Tai nghe có mic cắm vào laptop bị rè hoặc nghe nhỏ",
     "Tai nghe có mic dùng giắc bốn cực (TRRS), còn một số laptop chỉ có cổng tai nghe ba cực (TRS), nên các tiếp điểm có thể lệch và làm tiếng bị rè hoặc nhỏ. Trường hợp này không sửa được bằng phần mềm. Hãy thử đầu chuyển phù hợp hoặc tai nghe thường để so sánh trước khi kết luận cổng âm thanh hỏng."),
    (1577, "SSD 2.5 inch dày 7 mm lắp vào khay ổ cứng laptop 9.5 mm",
     "SSD 2.5 inch dày 7 mm thường lắp được vào khay 9.5 mm vì cổng SATA và lỗ vít bên hông cùng chuẩn. Có thể cần dùng lại khung giữ ổ cũ hoặc miếng đệm để ổ không bị xê dịch làm hỏng đầu cắm. Một số máy mỏng không đóng được nắp với ổ dày hơn. Hãy kiểm tra độ dày khay theo model trước khi mua."),
    (1819, "Máy tính treo ngẫu nhiên khi chơi game",
     "Máy treo khi chơi game có nhiều khả năng: quá nhiệt, card đồ họa không ổn định, ổ đĩa lỗi, RAM lỗi hoặc nguồn yếu. Hãy theo dõi nhiệt độ trước, xem Event Viewer có báo lỗi ổ đĩa không, rồi thử riêng card đồ họa và RAM bằng công cụ kiểm tra. Thử từng phần để khoanh vùng, chưa nên mua linh kiện khi chưa xác định."),
    (1827, "Bộ nguồn PC công suất lớn có làm hại máy không",
     "Công suất ghi trên bộ nguồn là mức tối đa nó cấp được. Linh kiện chỉ lấy lượng điện cần dùng, nên nguồn lớn hơn nhu cầu không làm hại máy. Nguồn quá nhỏ mới là vấn đề vì có thể quá tải và hỏng. Khi chọn nguồn, tổng mức tiêu thụ của CPU, card đồ họa và các ổ đĩa phải thấp hơn công suất nguồn."),
    (1979, "Card đồ họa PCIe đời mới lắp vào khe PCIe đời cũ",
     "PCI Express tương thích ngược, nên card đời mới thường chạy được ở khe x16 đời cũ nhưng theo tốc độ của khe chậm hơn, hiệu năng có thể giảm. Ngoài khe cắm, cần kiểm tra công suất và đầu cấp điện của bộ nguồn, chiều dài card và khoảng trống trong thùng máy."),
    (2064, "Bàn phím laptop tự gõ chữ liên tục",
     "Bàn phím tự gõ có thể do bụi hoặc vật lạ kẹt dưới phím, cáp bàn phím lỏng, bàn phím hỏng, hiếm hơn là bo mạch chủ. Hãy dùng bàn phím USB để so sánh và xem lỗi có xuất hiện cả khi ở ngoài Windows không. Máy còn bảo hành thì nên mang bảo hành trước khi tháo. Hỏi thêm máy có từng bị đổ nước không."),
    (2617, "Laptop báo đã cắm sạc nhưng không sạc khi pin gần đầy",
     "Nếu thông báo chỉ xuất hiện khi pin gần 100%, đây thường là hoạt động bình thường: máy tạm ngừng sạc để giảm số lần sạc và giữ tuổi thọ pin. Một số máy còn có chế độ giới hạn mức sạc. Nếu pin đang thấp mà vẫn không tăng, đó là trường hợp khác và cần kiểm tra bộ sạc, cổng sạc và pin."),
    (2727, "PC bật lên rồi tắt ngay, lặp đi lặp lại",
     "Máy bật tắt liên tục có thể do bộ nguồn, bo mạch chủ, RAM hoặc một linh kiện bị chập. Kỹ thuật viên thường thử với cấu hình tối thiểu rồi lắp lại từng linh kiện để tìm món gây lỗi. Khách nên cho biết gần đây có lắp thêm gì không và máy tắt sau bao nhiêu giây. Không cố bật lại nhiều lần."),
    (2947, "Máy chậm dù còn RAM trống, ổ đĩa hoạt động liên tục",
     "Khi RAM ít, Windows chuyển bớt dữ liệu sang tệp hoán trang (pagefile) trên ổ đĩa, nên đổi cửa sổ rất chậm dù vẫn thấy còn ít RAM trống. Nâng RAM có thể giúp. Nên gỡ các phần mềm tự nhận là tối ưu RAM vì chính chúng cũng chiếm bộ nhớ. Hãy xem cột Memory và Disk trong Task Manager lúc máy chậm."),
    (3103, "PC tự khởi động lại khi card đồ họa chạy nặng do nguồn yếu",
     "Bộ nguồn không đủ dòng trên đường 12 V có thể làm máy tự khởi động lại khi card đồ họa chạy nặng. Tổng số watt chưa đủ để đánh giá, cần xem dòng 12 V ghi trên tem nguồn và so với nhu cầu của card. Hãy cho biết model nguồn, model card và máy có khởi động lại khi chỉ làm việc nhẹ không."),
    (3152, "Dùng chung RAM DDR3 và DDR3L",
     "DDR3 (PC3) chạy ở 1,5 V, DDR3L (PC3L) chạy ở 1,35 V. Phần lớn thanh DDR3L chạy được cả ở 1,5 V nên có thể dùng chung trên máy cấp 1,5 V. Ngược lại, máy chỉ hỗ trợ DDR3L thì không nên lắp DDR3 thường. Hãy đối chiếu tem trên thanh RAM và tài liệu của máy."),
    (3551, "Lắp RAM có tốc độ cao hơn mức CPU hỗ trợ",
     "RAM nhanh hơn mức CPU hoặc bo mạch hỗ trợ sẽ tự chạy ở tốc độ thấp hơn cho khớp. Máy vẫn dùng được nhưng không nhanh thêm, nên mua loại cao hơn mức hỗ trợ là không cần thiết trừ khi sắp nâng cấp CPU. Loại RAM (DDR3, DDR4, DDR5) thì bắt buộc phải đúng."),
    (3580, "Cắm màn hình vào cổng trên bo mạch chủ khi PC có card đồ họa rời",
     "Trên PC có card đồ họa rời, hãy cắm màn hình vào cổng trên card đó thay vì cổng trên bo mạch chủ. Nếu cắm vào bo mạch chủ, hình ảnh do đồ họa tích hợp xuất ra nên game có thể chạy yếu. Đây là điều nên kiểm tra đầu tiên khi máy có card rời mà chơi game vẫn chậm."),
    (3581, "Máy tính phát tiếng rít cao khi chạy nặng (coil whine)",
     "Tiếng rít the thé tăng theo tải thường là tiếng rung của cuộn cảm, gọi là coil whine, hay gặp ở card đồ họa và bộ nguồn. Hiện tượng này gây khó chịu nhưng không làm hỏng máy. Cần phân biệt với tiếng cọ của quạt hoặc tiếng lách cách của ổ cứng. Nếu kèm mùi khét thì phải ngắt điện ngay."),
    (3642, "Pin laptop chỉ báo 100% hoặc 0%, rút sạc là tắt sau vài giây",
     "Pin nhảy giữa 100% và 0%, hoặc chỉ giữ máy chạy được khoảng nửa phút khi rút sạc, thường là pin đã hỏng gần hết. Máy vẫn có thể chạy khi cắm sạc. Hãy kiểm tra dung lượng còn lại bằng báo cáo pin và thay đúng loại pin theo model. Nếu pin mới cũng bị như vậy thì cần kiểm tra mạch sạc."),
    (3659, "Lấy RAM máy cũ lắp sang máy mới",
     "RAM khác thế hệ như DDR2, DDR3 không lắp lẫn được vì khác khe cắm và điện áp. Chỉ dùng lại được RAM cũ khi cùng thế hệ, đúng kích thước (laptop hay PC) và được bo mạch hỗ trợ. Hãy so tem trên thanh RAM cũ với loại RAM của máy mới, không cố ấn vào khe."),
    (3730, "PC tự tắt sau một thời gian, kể cả khi đang ở màn hình BIOS",
     "Nếu máy vẫn tự tắt khi chỉ mở màn hình BIOS thì ít khả năng do Windows hay phần mềm, mà nghiêng về phần cứng như nhiệt độ, bộ nguồn hoặc bo mạch chủ. Có trường hợp thực tế nguyên nhân là bo mạch chủ. Hãy ghi lại máy chạy được bao lâu thì tắt và nhờ kỹ thuật viên thử nguồn trước khi thay bo mạch."),
    (3742, "Windows báo RAM đã lắp nhiều hơn RAM dùng được",
     "Khi Windows hiện dung lượng lắp lớn hơn phần dùng được (usable), nguyên nhân có thể là giới hạn RAM của phiên bản Windows, ví dụ Windows 7 Home Premium chỉ dùng tối đa 16 GB. Thanh RAM vẫn được máy nhận và chưa chắc đã hỏng. Hãy kiểm tra phiên bản Windows đang dùng và mức RAM bo mạch hỗ trợ."),
    (3952, "Laptop chơi game chậm khi dùng pin, cắm sạc thì nhanh",
     "Laptop gaming giảm hiệu năng khi chạy pin là thiết kế bình thường, vì pin không cấp đủ công suất an toàn cho card đồ họa và CPU chạy hết mức, kể cả khi chọn chế độ High Performance. Muốn đạt hiệu năng đầy đủ hãy cắm bộ sạc đúng công suất của máy. Chỉ nghi lỗi khi máy vẫn chậm lúc đã cắm sạc."),
    (4194, "Laptop có hai card đồ họa và cách chọn card rời cho ứng dụng",
     "Nhiều laptop có đồ họa tích hợp để tiết kiệm pin và card rời cho việc nặng. Máy tự chọn card theo từng ứng dụng, nên game có thể chạy nhầm card tích hợp. Hãy chỉ định card rời cho ứng dụng đó trong phần mềm của hãng card hoặc cài đặt đồ họa của Windows. Dùng card rời sẽ tốn pin hơn."),
    (4376, "Mất nút bật tắt Bluetooth trong Windows",
     "Nút Bluetooth biến mất thường do trình điều khiển không phù hợp, nhất là sau khi nâng cấp Windows. Hãy gỡ thiết bị Bluetooth trong Device Manager, khởi động lại để Windows cài lại, rồi cài bản trình điều khiển đúng model từ trang của hãng. Nếu Device Manager không còn thấy thiết bị Bluetooth, cần kiểm tra card không dây."),
    (4633, "Ổ cứng HDD kêu lách cách khi khởi động",
     "Tiếng lách cách lặp lại khi khởi động có thể là đầu đọc của ổ cứng cố định vị nhưng không được, dấu hiệu ổ sắp hỏng cơ khí. Nguồn cấp yếu cũng có thể gây ra. Việc cần làm trước tiên là sao lưu dữ liệu ngay khi ổ còn đọc được và hạn chế tắt bật. Sau đó kiểm tra tình trạng ổ và chuẩn bị thay."),
    (5162, "PC mới lắp có điện nhưng không lên hình vì CPU không có đồ họa tích hợp",
     "Một số CPU không có đồ họa tích hợp. Nếu PC dùng loại này mà không lắp card rời thì quạt và đèn vẫn chạy nhưng màn hình không có tín hiệu, dù cắm vào cổng trên bo mạch chủ. Hãy cho biết model CPU và máy có card rời không. Khi đó cần thêm card đồ họa hoặc đổi CPU có đồ họa tích hợp."),
    (5300, "Tai nghe Bluetooth giảm chất lượng âm thanh khi bật mic",
     "Khi ứng dụng dùng mic của tai nghe Bluetooth, kết nối chuyển sang chế độ thoại, nên tiếng kém hẳn hoặc không nghe được ứng dụng khác. Đây là giới hạn của Bluetooth, không phải tai nghe hỏng. Hãy chọn mic của laptop hoặc mic rời trong ứng dụng gọi để tai nghe giữ chế độ nghe nhạc."),
    (5539, "Ping được nhưng trình duyệt không vào được mạng",
     "Nếu lệnh ping vẫn chạy mà trình duyệt không mở được trang, cấu hình mạng của Windows có thể bị lỗi. Có thể mở Command Prompt bằng quyền quản trị và chạy netsh winsock reset, netsh int ip reset, ipconfig /flushdns rồi khởi động lại. Ghi lại cấu hình mạng riêng trước khi đặt lại. Kiểm tra thêm proxy và thử trình duyệt khác. Chưa có dấu hiệu hỏng card mạng."),
    (6121, "Màn hình còn các điểm ảnh lạ sau khi máy bị treo",
     "Các hoa văn hoặc điểm ảnh lạ xuất hiện sau khi máy treo có thể là dữ liệu lỗi trong bộ nhớ đồ họa. Hãy tắt máy hoàn toàn bằng lệnh shutdown /s /t 0 rồi bật lại. Nếu vẫn còn, tắt Fast Startup và thử lại lần nữa. Hiện tượng lặp lại nhiều lần thì cần kiểm tra card đồ họa và RAM."),
    (6260, "Laptop kêu rè, phân biệt tiếng quạt và tiếng ổ cứng",
     "Tiếng rè hoặc cọ đều đều trên laptop có thể do cánh quạt chạm vào vỏ quạt vì bụi hoặc lệch trục. Tiếng quạt thường đổi theo tốc độ quay, còn tiếng ổ cứng HDD theo lúc đọc ghi dữ liệu. Máy chỉ dùng SSD thì không có tiếng ổ quay. Quạt cọ cần được vệ sinh hoặc thay, nên nhờ kỹ thuật viên mở máy."),
    (6285, "Quạt CPU laptop sắp hỏng có dùng tiếp được không",
     "Khi quạt yếu hoặc ngừng quay, CPU tự giảm tốc để tránh quá nhiệt nên máy vẫn chạy nhưng chậm. Không nên dùng lâu dài vì nhiệt cao kéo dài làm giảm tuổi thọ các linh kiện khác. Trong lúc chờ sửa chỉ nên làm việc nhẹ, tắt máy nếu quá nóng và sớm thay quạt đúng model."),
    (6395, "CPU laptop bị khóa ở xung nhịp rất thấp khoảng 0,4 GHz",
     "CPU đứng yên ở mức rất thấp như 0,4 GHz có thể do máy tự bảo vệ khi phát hiện quạt không quay hoặc nhiệt bất thường. Hãy nghe xem quạt có chạy không và theo dõi nhiệt độ. Kiểm tra thêm chế độ nguồn của Windows. Nếu quạt đứng yên, cần kỹ thuật viên kiểm tra quạt và đầu cắm quạt."),
    (6727, "PC không khởi động khi cắm RAM vào một số khe",
     "Nhiều bo mạch bốn khe yêu cầu lắp thanh RAM đầu tiên vào đúng khe quy định, thường là DIMMA2, rồi mới đến DIMMB2. Lắp sai khe có thể làm máy không khởi động hoặc không chạy được kênh đôi. Hãy tắt máy, rút nguồn và làm theo sơ đồ trong sách bo mạch trước khi kết luận RAM hoặc khe hỏng."),
    (6735, "SSD M.2 mua về không lắp vừa khe của laptop",
     "Khe M.2 có loại cho SSD SATA (thường khóa B+M) và loại cho SSD NVMe (khóa M). Hai loại trông gần giống nhau nhưng không phải máy nào cũng nhận cả hai. Không cố ấn khi thấy lệch. Hãy tra model laptop để biết khe hỗ trợ SATA hay NVMe và chiều dài ổ trước khi mua."),
    (7921, "Màn hình bị sọc ở 144 Hz nhưng bình thường ở 60 Hz",
     "Cả một hàng điểm ảnh lỗi ở tần số quét cao nhưng hết ở 60 Hz thường không phải điểm chết riêng lẻ mà do tiếp xúc của tấm nền kém. Nguyên nhân có thể từ lúc sản xuất hoặc do máy bị ép, bẻ khi mang đi. Có thể tạm dùng 60 Hz, nhưng về lâu dài cần kiểm tra và có thể phải thay màn hình."),
    (8214, "Cổng USB làm hỏng mọi thiết bị cắm vào",
     "Nếu nhiều thiết bị USB hỏng sau khi cắm vào cùng một máy, cổng có thể đang cấp sai điện áp do chập trong mạch USB hoặc bo mạch chủ. Hãy ngừng cắm thiết bị, tắt máy và rút nguồn. Máy còn bảo hành thì liên hệ hãng. Hết bảo hành thì cần kỹ thuật viên kiểm tra bo mạch, không tự thử bằng thiết bị khác."),
    (8365, "Cài Windows 11 báo thiếu trình điều khiển, không thấy ổ đĩa",
     "Thông báo A media driver your computer needs is missing khi cài Windows trên máy Intel đời mới có thể do bộ cài chưa có trình điều khiển lưu trữ Intel RST. Hãy dùng máy khác tải bản RST đúng thế hệ CPU từ Intel hoặc hãng máy, chép vào USB cài và chọn nạp trình điều khiển. Việc không thấy ổ lúc cài chưa có nghĩa là SSD hỏng."),
    (9851, "PC lỗi ngẫu nhiên ở nhiều ứng dụng khác nhau",
     "Máy văng ứng dụng hoặc treo ngẫu nhiên ở những chỗ không liên quan nhau thường gợi ý RAM không ổn định. Trước khi mua RAM, hãy đưa CPU, RAM và card đồ họa về thông số mặc định nếu đang ép xung, rồi chạy phép thử bộ nhớ. Hỏi máy có được lắp sẵn hoặc mua lại từ người khác không."),
    (10857, "Cáp USB-C không xuất được hình ra màn hình",
     "USB-C chỉ là kiểu đầu cắm. Nhiều cáp USB-C, nhất là cáp sạc điện thoại, chỉ truyền dữ liệu USB 2.0 và không truyền hình. Muốn xuất hình, cả cổng trên máy lẫn cáp đều phải hỗ trợ truyền hình ảnh, ví dụ DisplayPort hoặc Thunderbolt. Hãy tra thông số từng cổng USB-C của máy và thử cáp có ghi rõ hỗ trợ video."),
]

# (topic, maker, title, page the text was checked against on 2026-12-26, summary)
MAKERS = [
    ("BEEP", "ASUS", "PC phát tiếng bíp khi bật máy (mã bíp BIOS bo mạch ASUS)",
     "https://dlcdnets.asus.com/pub/ASUS/mb/SocketAM4/ROG_STRIX_B550-I_GAMING/E17234_ROG_STRIX_B550-I_GAMING_UM_V3_WEB.pdf",
     "Với bo mạch ASUS ROG STRIX B550-I: một tiếng bíp ngắn là đã nhận card đồ họa. Một tiếng dài rồi hai tiếng ngắn lặp lại là không nhận RAM. Một tiếng dài rồi ba tiếng ngắn là không nhận card đồ họa. Một tiếng dài rồi bốn tiếng ngắn là lỗi phần cứng. Mỗi hãng và mỗi dòng máy có bảng mã riêng, nên cần hỏi tên bo mạch hoặc model, số tiếng và độ dài trước khi kết luận."),
    ("SCREEN-LINES", "Dell", "Màn hình laptop bị sọc ngang hoặc sọc dọc",
     "https://www.dell.com/support/contents/en-us/article/product-support/self-support-knowledgebase/monitor-screen-video/laptop-display-screen-not-working",
     "Sọc trên màn hình laptop có thể do tấm nền, cáp màn hình, card đồ họa hoặc trình điều khiển đồ họa. Hãy nối màn hình ngoài và bấm Windows + P: màn hình ngoài bình thường thì nghiêng về màn hình laptop, cả hai cùng sọc thì nghiêng về phần đồ họa. Laptop Dell có phép thử màn hình: tắt máy, giữ phím D rồi bấm nút nguồn. Sọc vẫn hiện trong phép thử này là dấu hiệu lỗi phần cứng. Nếu không, cập nhật trình điều khiển đồ họa và BIOS."),
    ("KEYBOARD-LAPTOP", "Dell", "Bàn phím liền laptop bị liệt một số phím",
     "https://www.dell.com/support/contents/en-us/article/product-support/self-support-knowledgebase/mouse-keyboard-touchpad/laptop-keyboard-not-working",
     "Kiểm tra phím có bị kẹt, lỏng hoặc có bụi, làm sạch bằng khăn mềm và khí nén. Rút các thiết bị ngoài, khởi động lại rồi thử. Dùng bàn phím ngoài để so sánh: bàn phím ngoài gõ tốt thì lỗi nằm ở bàn phím laptop. Có thể gỡ thiết bị trong mục Keyboards của Device Manager và khởi động lại để Windows cài lại. Vẫn liệt sau các bước này thì cần kiểm tra phần cứng."),
    ("LIQUID", "Dell", "Laptop bị đổ nước hoặc chất lỏng vào bàn phím",
     "https://www.dell.com/support/contents/en-us/article/product-support/self-support-knowledgebase/mouse-keyboard-touchpad/laptop-keyboard-not-working",
     "Tắt laptop ngay để tránh hư hỏng do điện, nghiêng máy cho chất lỏng chảy ra và thấm bằng khăn mềm. Để máy ở nơi khô ráo ít nhất 24 đến 48 giờ và không bật khi chưa khô. Mức hư hỏng tùy lượng và loại chất lỏng: nước lọc có thể khô mà không để lại hậu quả, nước ngọt hoặc cà phê dễ gây hỏng lâu dài. Nên nhờ kỹ thuật viên kiểm tra bên trong trước khi dùng lại."),
]


def draft_rows(conn: psycopg.Connection) -> list[tuple[str, str, str, dict, str]]:
    rows = []
    for issue, title, body in COMMUNITY:
        code = f"KAGGLE-ISS-{issue:06d}"
        source = conn.execute("""SELECT source_url,metadata,version FROM knowledge_documents
            WHERE code=%s AND NOT is_demo ORDER BY version DESC LIMIT 1""", (code,)).fetchone()
        if not source:
            raise ValueError("Missing source " + code)
        url, data, version = source
        if not url.startswith("https://superuser.com/questions/") or data.get("license") != "CC BY-SA 4.0" or not data.get("author"):
            raise ValueError("Unexpected attribution for " + code)
        rows.append(("VI-" + code, title, url, {
            "source_code": code, "source_version": version, "author": data["author"], "author_url": data.get("author_url"),
            "license": "CC BY-SA 4.0", "license_url": LICENSE_URL, "locale": "vi", "review": "ai_drafted",
            "changes": "Tóm lược, Việt hóa, bổ sung câu hỏi làm rõ",
        }, f"{title}\n{body}\nViệt hóa từ Super User • {data['author']} • CC BY-SA 4.0"))
    for topic, maker, title, url, body in MAKERS:
        rows.append(("VI-SUPPORT-" + topic, title, url, {
            "topic": topic, "source": maker, "locale": "vi", "review": "ai_drafted"}, f"{title}\n{body}"))
    return rows


def insert_drafts(conn: psycopg.Connection) -> list[str]:
    added = []
    for code, title, url, metadata, content in draft_rows(conn):
        doc = conn.execute("""INSERT INTO knowledge_documents(code,title,version,source_url,metadata,is_demo,status)
            VALUES (%s,%s,'1',%s,%s,false,'draft') ON CONFLICT (code,version) DO NOTHING RETURNING id""",
            (code, title, url, json.dumps(metadata, ensure_ascii=False))).fetchone()
        if doc:
            conn.execute("INSERT INTO knowledge_chunks(doc_id,chunk_no,content) VALUES (%s,0,%s)", (doc[0], content))
            added.append(code)
    return added


def main() -> None:
    parser = argparse.ArgumentParser(description="Add Vietnamese drafts for review in the admin portal.")
    parser.add_argument("--apply", action="store_true", help="Write the drafts (default: preview, rolled back)")
    args = parser.parse_args()
    with project_connection() as conn:
        added = insert_drafts(conn)
        if not args.apply:
            conn.rollback()
    print(json.dumps({"applied": args.apply, "new_drafts": len(added), "codes": added}, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
