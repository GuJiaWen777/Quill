import { useState } from 'react'
import type { DesktopApi, DesktopStatus } from '@shared/types'
import { formatError } from '../lib/errors'

interface Props {
  api: DesktopApi
  status: DesktopStatus
}

export default function DesktopSettings({ api, status }: Props): React.ReactElement {
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [recording, setRecording] = useState(false)
  const run = async (action: string, task: () => Promise<void>): Promise<void> => {
    setBusy(action)
    setError('')
    try {
      await task()
    } catch (err) {
      setError(formatError(err))
    } finally {
      setBusy('')
    }
  }
  const saveShortcut = (value: string): void => {
    setRecording(false)
    void run('shortcut', () => api.set('shortcut', value))
  }
  const record = (e: React.KeyboardEvent): void => {
    if (!recording || e.key === 'Tab') return
    e.preventDefault()
    if (e.key === 'Escape') {
      setRecording(false)
      setError('')
      return
    }
    if (e.repeat || ['Control','Shift','Alt','Meta'].includes(e.key)) return
    const key = e.code.replace(/^(Key|Digit)/, '')
    if (!(e.ctrlKey || e.altKey) || e.metaKey || !/^(Space|[A-Z0-9]|F[1-9]|F1[0-2])$/.test(key)) {
      setError('请按住 Ctrl 或 Alt，再按字母、数字、空格或 F1–F12，可同时按 Shift。')
      return
    }
    saveShortcut([e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', key].filter(Boolean).join('+'))
  }
  const disabled = !!busy
  return (
    <section className="card desktop-options">
      <h3>桌面偏好<span>{status.portable ? '便携版 · 数据保存在程序目录下的 data 文件夹' : '更改立即生效'}</span></h3>
      <div className="preference">
        <div><strong>开机自启</strong><p>{status.portable ? '便携版不会修改系统启动项。' : '静默启动只保留托盘和快捷键。'}</p></div>
        <select className="input" aria-label="开机自启" value={status.startup}
          disabled={disabled || status.startup === 'portable' || status.startup === 'unknown'}
          onChange={(e) => {
            const value = e.target.value
            void run('startup', () => api.set('startup', value))
          }}>
          <option value="off">关闭</option>
          <option value="normal">打开主窗口</option>
          <option value="silent">静默启动</option>
          {status.startup === 'other' && <option disabled value="other">其他安装位置</option>}
          {status.startup === 'unknown' && <option value="unknown">无法读取启动项</option>}
          {status.startup === 'portable' && <option value="portable">{status.portable ? '便携版不可用' : '隔离配置不可用'}</option>}
        </select>
      </div>
      <div className="preference">
        <div><strong>快速复制快捷键</strong>
          <p>{recording ? '按下新组合键，Esc 取消。' : status.registered ? '点击右侧按键即可更改。' : '当前组合键不可用，请更换或退出占用它的应用。'}</p>
        </div>
        <button className="btn-ghost" disabled={disabled} onClick={() => saveShortcut('Ctrl+Shift+Space')}>恢复默认</button>
        <button className="btn-secondary" aria-label="录制快捷键" aria-pressed={recording} disabled={disabled}
          onBlur={() => setRecording(false)} onKeyDown={record}
          onClick={() => { setError(''); setRecording(!recording) }}>
          {recording ? '等待按键…' : status.shortcut}
        </button>
      </div>
      <div className="preference">
        <div><strong>每日自动备份</strong>
          <p>运行期间备份 Prompt、配置和归档，保留最近 7 份。不含已安装的 Skill。</p>
          {status.lastBackup && <p>最近备份 · {status.lastBackup}</p>}
          {status.autoBackup && status.backupError && <p role="alert">{status.backupError}</p>}
        </div>
        <button className="btn-ghost" disabled={disabled} onClick={() => void run('folder', api.openBackups)}>打开目录</button>
        <input type="checkbox" aria-label="每日自动备份" checked={status.autoBackup} disabled={disabled}
          onChange={() => void run('backup', () => api.set('autoBackup', !status.autoBackup))} />
      </div>
      <div className="preference">
        <div><strong>版本更新 · {status.version}</strong>
          <p>{status.checkError || (status.available ? '发现 Quill ' + status.available :
            status.lastCheck ? status.lastCheck + ' · 未发现更新的 Quill 版本' : '从 GitHub 检查正式版，仅提示，不会自动安装。')}</p>
        </div>
        <label><input type="checkbox" disabled={disabled} checked={status.autoCheck}
          onChange={() => void run('updates', () => api.set('autoCheck', !status.autoCheck))} />每天检查</label>
        {status.available && <button className="btn-primary" onClick={() => void run('release', api.releases)}>前往下载</button>}
        <button className="btn-secondary" disabled={disabled} onClick={() => void run('check', api.check)}>
          {busy === 'check' ? '检查中…' : '检查更新'}
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
    </section>
  )
}
