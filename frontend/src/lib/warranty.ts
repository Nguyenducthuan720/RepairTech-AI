export const claimLabels: Record<string, string> = {
  pending: 'Chờ tiếp nhận', accepted: 'Đang xử lý', ready: 'Đã xong, chờ nhận lại', rejected: 'Từ chối', resolved: 'Đã xử lý xong',
}
export const outcomeLabels: Record<string, string> = {
  repaired: 'Đã sửa', replaced: 'Đổi mới', refunded: 'Hoàn tiền', no_fault: 'Kiểm tra không có lỗi',
}
/** A calendar day such as 2027-01-02, or a full timestamp. */
export const showDay = (value: string) => value.length === 10 ? value.split('-').reverse().join('/')
  : new Date(value).toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', year: 'numeric' })
export const daysLeft = (endsAt: string) => Math.ceil((Date.parse(endsAt) - Date.now()) / 86400_000)
export const coverText = (endsAt: string) => {
  const days = daysLeft(endsAt)
  return days <= 0 ? 'Đã hết hạn' : days <= 60 ? `Còn ${days} ngày` : `Còn ${Math.floor(days / 30.4)} tháng`
}
