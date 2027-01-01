/** "1000 GB" reads as "1 TB", the way the parts are sold and named. */
export const specText = (value: string) => value.replace(/^(\d{4,}) GB$/, (_, n) => `${(+n / (+n % 1024 ? 1000 : 1024)).toLocaleString('vi-VN')} TB`)
