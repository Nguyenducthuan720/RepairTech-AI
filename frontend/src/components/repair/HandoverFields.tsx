import { Field } from '@/components/ui/Field'

export const SERIAL_PATTERN = '\\s*[A-Za-z0-9][A-Za-z0-9 \\-]{3,38}[A-Za-z0-9]\\s*'

/** What is written down whenever a device changes hands, by the clerk or the technician. */
export function HandoverFields({ serial }: { serial?: string | null }) {
  return <>
    <Field label="Tình trạng máy" name="condition" maxLength={500} placeholder="Xước nắp, còn nguyên tem"/>
    <Field label="Phụ kiện kèm theo" name="accessories" maxLength={300} placeholder="Sạc, túi. Không có thì ghi Không"/>
    <Field label="Số sê-ri hoặc IMEI" name="serial" defaultValue={serial ?? ''} maxLength={40} pattern={SERIAL_PATTERN} title="5 đến 40 chữ, số"/>
  </>
}

export function readHandover(form: HTMLFormElement) {
  const data = new FormData(form)
  const text = (name: string) => String(data.get(name) ?? '').trim()
  const condition = [text('condition'), text('accessories') && 'Phụ kiện: ' + text('accessories')].filter(Boolean).join('. ')
  return { condition: condition || undefined, serialNumber: text('serial') || undefined }
}
