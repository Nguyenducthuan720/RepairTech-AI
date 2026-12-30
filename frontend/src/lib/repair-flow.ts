/** The six steps of a repair, the same on the home page, the booking page and the tracking page (BR-077). */
export const REPAIR_FLOW: { name: string; detail: string; statuses: string[] }[] = [
  { name: 'Đặt lịch', detail: 'Đặt trên web hoặc gọi hotline. Chọn mang máy tới hoặc sửa tận nơi.', statuses: ['open', 'requested', 'submitted', 'accepted', 'quoted', 'scheduled'] },
  { name: 'Kiểm tra', detail: 'Cửa hàng ghi nhận tình trạng máy, kỹ thuật viên tìm nguyên nhân.', statuses: ['inspecting'] },
  { name: 'Duyệt giá', detail: 'Bạn xem báo giá rồi quyết định. Không sửa thì miễn phí kiểm tra.', statuses: ['awaiting_approval'] },
  { name: 'Sửa chữa', detail: 'Có phát sinh thì bạn duyệt trước, thợ mới làm tiếp.', statuses: ['repairing', 'awaiting_additional_approval'] },
  { name: 'Chạy thử', detail: 'Kỹ thuật viên chạy thử và ghi kết quả cho bạn xem.', statuses: ['testing'] },
  { name: 'Trả máy, bảo hành', detail: 'Nghiệm thu, thanh toán, nhận phiếu bảo hành tra bằng số điện thoại.', statuses: ['awaiting_acceptance', 'awaiting_settlement', 'completed'] },
]

/** A booking stores its service code in front of the description, which only the system needs. */
export const faultText = (symptoms: string) => symptoms.replace(/^\[[A-Z_]+\]\s*/, '')
