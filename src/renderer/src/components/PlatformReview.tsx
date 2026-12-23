import { tr } from '../lib/i18n'
import { useState } from 'react'
import { showError } from '../lib/errors'

interface Props {
  dirName: string
  reviewId: string
  confirmed: boolean
  disabled?: boolean
  refresh?: () => Promise<void>
}

export default function PlatformReview({ dirName, reviewId, confirmed, disabled, refresh }: Props) {
  const [pending, setPending] = useState(false)

  async function toggle() {
    setPending(true)
    try {
      await window.quill.skills.setPlatformReview(dirName, reviewId, !confirmed)
    } catch (error) {
      showError(error, tr("更新平台适配确认失败"))
    } finally {
      setPending(false)
      await refresh?.()
    }
  }

  return (
    <div className="platform-review">
      <span>{confirmed
        ? tr("已确认平台适配。默认隐藏本次差异，副本变化后重新比较。")
        : tr("平台配置文件不同。确认后默认从「只看差异」中隐藏，不修改文件。")}
      </span>
      <button type="button" className="btn-secondary shrink-0" disabled={pending || disabled}
        onClick={() => void toggle()}>{confirmed ? tr("撤销确认") : tr("确认平台适配")}</button>
    </div>
  )
}
