import { tr, message } from '../lib/i18n'
import { useState } from 'react'
import type { DesktopApi, DesktopStatus } from '@shared/types'
import { formatError } from '../lib/errors'

interface Props {
  part: 'general' | 'shortcut' | 'backup' | 'updates'
  api: DesktopApi
  status: DesktopStatus
}

export default function DesktopSettings({ api, status, part }: Props): React.ReactElement {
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
      setError(tr("请按住 Ctrl 或 Alt，再按字母、数字、空格或 F1–F12，可同时按 Shift。"))
      return
    }
    saveShortcut([e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', key].filter(Boolean).join('+'))
  }
  const disabled = !!busy
  return (
    <section className="card desktop-options">
      {part === 'general' && <>
      <h3>{tr("常规")}<span>{status.portable ? tr("便携版 · 数据保存在程序目录下的 data 文件夹") : tr("更改立即生效")}</span></h3>
      <div className="preference">
        <div><strong>{tr("开机自启")}</strong><p>{status.portable ? tr("便携版不会修改系统启动项。") : tr("静默启动只保留托盘和快捷键。")}</p></div>
        <select className="input" aria-label={tr("开机自启")} value={status.startup}
          disabled={disabled || status.startup === 'portable' || status.startup === 'unknown'}
          onChange={(e) => {
            const value = e.target.value
            void run('startup', () => api.set('startup', value))
          }}>
          <option value="off">{tr("关闭")}</option>
          <option value="normal">{tr("打开主窗口")}</option>
          <option value="silent">{tr("静默启动")}</option>
          {status.startup === 'other' && <option disabled value="other">{tr("其他安装位置")}</option>}
          {status.startup === 'unknown' && <option value="unknown">{tr("无法读取启动项")}</option>}
          {status.startup === 'portable' && <option value="portable">{status.portable ? tr("便携版不可用") : tr("隔离配置不可用")}</option>}
        </select>
      </div>
      <div className="preference">
        <div><strong>{tr("关闭主窗口时")}</strong><p>{tr("退出后，托盘和全局快捷键也会关闭。")}</p></div>
        <select className="input" aria-label={tr("关闭主窗口时")} value={status.closeAction} disabled={disabled}
          onChange={e => void run('close', () => api.set('closeAction', e.target.value))}>
          <option value="tray">{tr("保留托盘")}</option>
          <option value="exit">{tr("退出应用")}</option>
          <option value="ask">{tr("每次询问")}</option>
        </select>
      </div>
      <button className="btn-ghost" disabled={disabled} onClick={() => void run('reset', async () => {
        await api.set('closeAction', 'tray')
        if (['normal','silent'].includes(status.startup)) await api.set('startup','off')
      })}>{tr("恢复常规默认值")}</button>
      </>}
      {part === 'shortcut' && <>
      <h3>{tr("快捷键")}</h3>
      <div className="preference">
        <div><strong>{tr("快速复制快捷键")}</strong>
          <p>{recording ? tr("按下新组合键，Esc 取消。") : status.registered ? tr("点击右侧按键即可更改。") : tr("当前组合键不可用，请更换或退出占用它的应用。")}</p>
        </div>
        <button className="btn-ghost" disabled={disabled} onClick={() => saveShortcut('Ctrl+Shift+Space')}>{tr("恢复默认")}</button>
        <button className="btn-secondary" aria-label={tr("录制快捷键")} aria-pressed={recording} disabled={disabled}
          onBlur={() => setRecording(false)} onKeyDown={record}
          onClick={() => { setError(''); setRecording(!recording) }}>
          {recording ? tr("等待按键…") : status.shortcut}
        </button>
      </div>
      <p className="library-note mt-3">{tr("快捷面板中用 ↑ ↓ 选择，Enter 复制，Esc 关闭。录制时按 Esc 取消。")}</p>
      </>}
      {part === 'backup' && <>
      <h3>{tr("自动备份")}</h3>
      <div className="preference">
        <div><strong>{tr("每日自动备份")}</strong>
          <p>{tr("运行期间备份 Prompt、配置和归档，不含已安装的 Skill 或版本库历史。")}</p>
          {status.lastBackup && <p>{tr("最近备份 ·")} {status.lastBackup}</p>}
          {status.autoBackup && status.backupError && <p role="alert">{message(status.backupError)}</p>}
        </div>
        <button className="btn-ghost" disabled={disabled} onClick={() => void run('folder', api.openBackups)}>{tr("打开目录")}</button>
        <input type="checkbox" aria-label={tr("每日自动备份")} checked={status.autoBackup} disabled={disabled}
          onChange={() => void run('backup', () => api.set('autoBackup', !status.autoBackup))} />
      </div>
      <button className="btn-ghost" disabled={disabled} onClick={() => {
        if (confirm(tr('恢复自动备份默认值？将关闭自动备份并保留最近 7 份，现有备份不变。'))) void run('reset', async () => {
          await api.set('autoBackup',false)
          await api.set('retention',7)
        })
      }}>{tr('恢复备份默认值')}</button>
      <Retention key={status.retention} count={status.retention} apply={n => void run('retention',() => api.set('retention',n))} />
      </>}
      {part === 'updates' && <>
      <h3>{tr("关于 Quill")}</h3>
      <div className="preference">
        <div><strong>{tr("版本更新 ·")} {status.version}</strong>
          <p>{(status.checkError && message(status.checkError)) || (status.available ? tr("发现 Quill") + " " + status.available :
            status.lastCheck ? status.lastCheck + " " + tr("· 未发现更新的 Quill 版本") : tr("从 GitHub 检查正式版，仅提示，不会自动安装。"))}</p>
        </div>
        <label><input type="checkbox" disabled={disabled} checked={status.autoCheck}
          onChange={() => void run('updates', () => api.set('autoCheck', !status.autoCheck))} />{tr("每天检查")}</label>
        {status.available && <button className="btn-primary" onClick={() => void run('release', api.releases)}>{tr("前往下载")}</button>}
        <button className="btn-secondary" disabled={disabled} onClick={() => void run('check', api.check)}>
          {busy === 'check' ? tr("检查中…") : tr("检查更新")}
        </button>
      </div>
      </>}
      {error && <p role="alert">{error}</p>}
    </section>
  )
}

function Retention({count,apply}:{count:number; apply:(n:number)=>void}) {
  const options = [7,14,30]
  const [custom,setCustom] = useState(!options.includes(count))
  const [value,setValue] = useState(String(count))
  const valid = Number.isInteger(+value) && +value >= 1 && +value <= 365
  return <div className="preference">
    <div><strong>{tr("保留份数")}</strong><p>{tr("下一次备份成功后才移除超出数量的自动备份。手动备份不受影响。")}</p></div>
    <select className="input" aria-label={tr("保留份数")} value={custom ? 'custom' : count} onChange={e => {
      setCustom(e.target.value === 'custom')
      if (e.target.value !== 'custom') apply(Number(e.target.value))
    }}>
      {options.map(n => <option key={n} value={n}>{n}</option>)}
      <option value="custom">{tr("自定义")}</option>
    </select>
    {custom && <>
      <input className="input" type="number" aria-label={tr("自定义份数")} min="1" max="365" value={value} onChange={e=>setValue(e.target.value)} />
      <button className="btn-secondary" disabled={!valid} onClick={()=>apply(+value)}>{tr("应用")}</button>
      {!valid && <small role="alert">{tr("请输入 1 到 365 的整数")}</small>}
    </>}
  </div>
}
