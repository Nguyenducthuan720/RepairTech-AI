/** The five steps of a repair, the same for the customer, the counter and the technician (BR-077). */
export const REPAIR_FLOW: { name: string; detail: string; statuses: string[] }[] = [
  { name: 'Đặt lịch', detail: 'Chọn cửa hàng và giờ, nhận mã hẹn. Hoặc gọi hotline.', statuses: ['open', 'requested', 'submitted', 'accepted', 'quoted'] },
  { name: 'Nhận máy', detail: 'Bạn mang máy tới, hoặc cửa hàng tới lấy. Bạn nhận phiếu ghi tình trạng máy.', statuses: ['scheduled', 'collected'] },
  { name: 'Kiểm tra, báo giá', detail: 'Kiểm tra miễn phí. Cửa hàng gọi điện báo lỗi và giá, bạn đồng ý mới sửa.', statuses: ['inspecting', 'awaiting_approval'] },
  { name: 'Sửa chữa', detail: 'Có phát sinh thì hỏi bạn trước. Sửa xong thợ chạy thử và ghi kết quả.', statuses: ['repairing', 'awaiting_additional_approval', 'testing'] },
  { name: 'Trả máy', detail: 'Bạn kiểm tra máy rồi trả tiền. Phiếu bảo hành tra bằng số điện thoại, trừ việc vệ sinh máy.', statuses: ['awaiting_acceptance', 'awaiting_settlement', 'completed'] },
]
export const stepOf = (status: string) => REPAIR_FLOW.findIndex(s => s.statuses.includes(status))

/** A booking stores its service code in front of the description, which only the system needs. */
export const faultText = (symptoms: string) => symptoms.replace(/^\[[A-Z_]+\]\s*/, '')
