import { tr } from '../lib/i18n'
import { useState, useEffect, useRef } from 'react'
import type { AppConfig, DesktopStatus, StorageReport, ThemeMode } from '@shared/types'
import Modal from '../components/Modal'
import PlatformSettings from '../components/PlatformSettings'
import DesktopSettings from '../components/DesktopSettings'
import BackupRestoreSection from '../components/BackupRestoreSection'
import HealthSection from '../components/HealthSection'
import { showError } from '../lib/errors'

interface Props {
  desktop?: DesktopStatus
  config: AppConfig
  onSaved: () => Promise<void>
}

export default function SettingsView({ desktop, config, onSaved }: Props): React.ReactElement {
  const [draft, setDraft] = useState<AppConfig>(config)
  const api = window.quill.desktop
  const [active,setActive] = useState('general')
  const layout = (c: AppConfig) => ({frameworks:c.frameworks,disabledPlatforms:c.disabledPlatforms,
    archivePath:c.archivePath,exportPath:c.exportPath})
  const pending = JSON.stringify(layout(draft)) !== JSON.stringify(layout(config))
  const sections = [
    ['general',tr("常规")],['appearance',tr("外观与语言")],['platforms',tr("平台与目录")],['shortcut',tr("快捷键")],
    ['backup',tr("备份与恢复")],['storage',tr("存储与数据")],['health',tr("健康检查")],['about',tr("关于 Quill")]
  ]
  const scroll = useRef<HTMLDivElement>(null)
  function track() {
    const root=scroll.current
    if (!root) return
    const top=root.getBoundingClientRect().top
    const section=Array.from(root.querySelectorAll<HTMLElement>('[data-section]'))
      .filter(el=>el.getBoundingClientRect().top <= top+40).pop()
    setActive(root.scrollHeight-root.scrollTop-root.clientHeight < 2 ? 'about' : section?.dataset.section ?? 'general')
  }
  async function reset() {
    if (!desktop || pending || !confirm(tr("重置桌面偏好、外观、语言、快捷键、备份策略和列表显示？保留平台与目录、Prompt、Skill 和所有历史。"))) return
    try {
      let shortcutKept = false
      if (desktop.shortcut !== 'Ctrl+Shift+Space') {
        try { await api.set('shortcut','Ctrl+Shift+Space') }
        catch { shortcutKept = true }
      }
      if (['normal','silent'].includes(desktop.startup)) await api.set('startup','off')
      await api.set('closeAction','tray')
      await api.set('autoBackup',false)
      await api.set('retention',7)
      await api.set('autoCheck',false)
      await api.set('language','system')
      await setTheme('system')
      for (const key of ['sidebar','quill.welcome.done','quill.compare.strict']) localStorage.removeItem(key)
      window.dispatchEvent(new Event('quill:reset'))
      alert(shortcutKept ? tr('默认快捷键不可用，已保留原快捷键。其他偏好已重置。') : tr('已重置偏好'))
    } catch (e) { showError(e) }
  }
  const save = async (): Promise<void> => {
    try {
      setDraft(await window.quill.config.update(layout(draft)))
      await onSaved()
      alert(tr("设置已保存"))
    } catch (error) {
      showError(error, tr("保存设置失败"))
    }
  }

  const setTheme = async (theme: ThemeMode): Promise<void> => {
    setDraft((current) => ({ ...current, theme }))
    const isDark = await window.quill.theme.setMode(theme)
    document.documentElement.classList.toggle('dark', isDark)
    await onSaved()
  }

  const handleRestored = async (): Promise<void> => {
    // A restore may replace config.json; drop any stale draft so saving the
    // form later cannot overwrite the restored settings.
    setDraft(await window.quill.config.get())
    await onSaved()
  }

  const pickPath = async (key: 'archivePath' | 'exportPath'): Promise<void> => {
    const dir = await window.quill.shell.pickDirectory()
    if (dir) setDraft({ ...draft, [key]: dir })
  }

  return (
    <div className="page-shell settings-page" data-pending-settings={pending || undefined}>
      <nav className="settings-rail" aria-label={tr("设置分类")}>
        {sections.map(([id,label])=><button key={id} data-testid={'settings-'+id}
          aria-current={active===id?'location':undefined}
          onClick={()=>document.getElementById('settings-'+id)?.scrollIntoView({block:'start'})}>{label}</button>)}
      </nav>
      <div className="content-scroll" onScroll={track} ref={scroll}>
        <div className="max-w-5xl space-y-4">
          <div id="settings-general" data-section="general">
            {desktop && <DesktopSettings part="general" status={desktop} api={api} />}
          </div>
          <div id="settings-appearance" data-section="appearance">
          <section className="card space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="font-semibold text-slate-950 dark:text-white">{tr("外观与语言")}</h3>
                <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                  {tr("主题切换会立即生效，不需要等待保存设置。")}
                </p>
              </div>
              <div className="segmented">
                {[
                  { value: 'system', label: tr("跟随系统") },
                  { value: 'light', label: tr("浅色") },
                  { value: 'dark', label: tr("深色") }
                ].map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    data-testid={`theme-${option.value}`}
                    className={
                      draft.theme === option.value
                        ? 'segmented-item segmented-active'
                        : 'segmented-item'
                    }
                    onClick={() => void setTheme(option.value as ThemeMode)}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>
            {desktop && <div className="preference">
              <div><strong>{tr("界面语言")}</strong><p>{tr("切换语言不会修改你的 Prompt 或 Skill。")}</p></div>
              <select className="input" data-testid="language" aria-label={tr("界面语言")} value={desktop.language}
                onChange={e=>void api.set('language',e.target.value).catch(showError)}>
                <option value="system">{tr("跟随系统")}</option>
                <option value="zh-CN">简体中文</option>
                <option value="en">English</option>
              </select>
            </div>}
            <button className="btn-ghost" onClick={async()=>{await api.set('language','system'); await setTheme('system')}}>{tr("恢复外观默认值")}</button>
          </section>
          </div>
          <div id="settings-platforms" data-section="platforms">
            <PlatformSettings config={draft} onChange={setDraft} />
          </div>
          <div id="settings-shortcut" data-section="shortcut">
            {desktop && <DesktopSettings part="shortcut" status={desktop} api={api} />}
          </div>
          <div id="settings-backup" data-section="backup" className="space-y-4">
            {desktop && <DesktopSettings part="backup" status={desktop} api={api} />}
            <BackupRestoreSection onRestored={handleRestored} />
          </div>
          <div id="settings-storage" data-section="storage" className="space-y-4">
          <Storage />
          <section className="card space-y-4">
            <div>
              <h3 className="font-semibold text-slate-950 dark:text-white">{tr("数据目录")}</h3>
              <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                {tr("指定归档与 Prompt 导出位置。")}
              </p>
            </div>
            <div>
              <span className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                {tr("归档目录")}
              </span>
              <div className="mt-1 flex gap-2">
                <input className="input font-mono text-xs" value={draft.archivePath} readOnly />
                <button
                  type="button"
                  className="btn-secondary shrink-0"
                  onClick={() => void pickPath('archivePath')}
                >
                  {tr("浏览")}
                </button>
              </div>
            </div>
            <div>
              <span className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                {tr("Prompt 导出目录")}
              </span>
              <div className="mt-1 flex gap-2">
                <input className="input font-mono text-xs" value={draft.exportPath} readOnly />
                <button
                  type="button"
                  className="btn-secondary shrink-0"
                  onClick={() => void pickPath('exportPath')}
                >
                  {tr("浏览")}
                </button>
              </div>
            </div>
          </section>

          </div>
          <div id="settings-health" data-section="health"><HealthSection /></div>
          <div id="settings-about" data-section="about" className="space-y-4">
            {desktop && <DesktopSettings part="updates" status={desktop} api={api} />}
            {desktop && <About desktop={desktop} pending={pending} />}
            <button disabled={pending} className="btn-secondary" onClick={()=>void reset()}>{tr("重置全部偏好")}</button>
            <p className="library-note">{tr("不会重置平台、目录或用户内容。平台排序和开关可在平台设置中单独恢复。")}</p>
          </div>
        </div>
      </div>
      {pending && <div className="settings-save">
        <strong>{tr("目录设置尚未保存")}</strong>
        <button className="btn-ghost ml-auto" onClick={()=>setDraft(config)}>{tr("放弃更改")}</button>
        <button className="btn-primary" onClick={()=>void save()}>{tr("保存设置")}</button>
      </div>}
    </div>
  )
}

function Storage(){
  const [report,setReport]=useState<StorageReport>()
  const [busy,setBusy]=useState(false)
  const [cleared,setCleared]=useState(false)
  const api=window.quill.desktop
  const labels: Record<keyof StorageReport,string>={database:tr("Prompt 数据库"),archive:tr("归档"),backups:tr("自动备份"),library:tr("版本库"),cache:tr("磁盘缓存")}
  const bytes=(n:number)=>n<1024?n+' B':n<1048576?(n/1024).toFixed(1)+' KiB':(n/1048576).toFixed(2)+' MiB'
  async function refresh(clear=false){
    if (clear && !confirm(tr("仅清理 WebView2 磁盘缓存？不会清除偏好、登录信息、备份或用户文件。"))) return
    setBusy(true)
    try {
      if (clear) await api.action('cache')
      setReport(await api.storage())
      setCleared(clear)
    } catch(e){showError(e)} finally{setBusy(false)}
  }
  const area=useRef<HTMLElement>(null)
  useEffect(()=>{
    const observer=new IntersectionObserver(entries=>{
      if (entries.some(e=>e.isIntersecting)){observer.disconnect();void refresh()}
    })
    if (area.current) observer.observe(area.current)
    return ()=>observer.disconnect()
  },[])
  return <section className="card space-y-4" ref={area}>
    <h3 className="font-semibold">{tr("存储空间")}</h3>
    <div className="usage-grid">
      {(Object.keys(labels) as (keyof StorageReport)[]).map(k=><div key={k}>
        <span className="library-note">{labels[k]}</span><strong>{report?bytes(report[k]):'—'}</strong>
      </div>)}
    </div>
    <p className="library-note">{tr("缓存大小为估算值。清理后浏览器可能立即写入新缓存。")}</p>
    <div className="flex flex-wrap gap-2">
      <button className="btn-secondary" disabled={busy} onClick={()=>void refresh()}>{tr("重新统计")}</button>
      <button className="btn-secondary" disabled={busy} onClick={()=>void refresh(true)}>{tr("清理缓存")}</button>
      <button className="btn-ghost" onClick={()=>void api.action('data')}>{tr("打开数据目录")}</button>
    </div>
    {cleared && <p role="status">{tr("磁盘缓存已清理")}</p>}
  </section>
}

function About({desktop:d,pending}:{desktop:DesktopStatus;pending:boolean}){
  const [help,setHelp]=useState(false)
  const [copied,setCopied]=useState(false)
  const api=window.quill.desktop
  async function copy(){
    const diagnostic = ['Quill '+d.version, 'Windows x64', 'Mode: '+(d.portable?'portable':d.installed?'installed':'isolated'),
      'Locale: '+d.locale,'Close: '+d.closeAction, 'Shortcut registered: '+d.registered,
      'Daily backups: '+d.autoBackup, 'Check for updates: '+d.autoCheck,
      'WebView2: '+(navigator.userAgent.match(/Edg\/([\d.]+)/)?.[1] ?? 'unknown')]
    await navigator.clipboard.writeText(diagnostic.join('\n'))
    setCopied(true)
  }
  const links=[['repository',tr("GitHub 仓库")],['guide',tr("使用文档")],['issues',tr("反馈问题")],['install',tr("打开程序目录")],['notices',tr("第三方许可")]] as const
  return <section className="card space-y-3">
    <h3 className="font-semibold">Quill · Windows x64</h3>
    <div className="flex flex-wrap gap-2">
      {links.map(([target,label])=><button className="btn-ghost" key={target} onClick={()=>target === 'guide' ? setHelp(true) : void api.action(target)}>{label}</button>)}
      <button className="btn-ghost" onClick={()=>void api.releases()}>{tr("更新日志")}</button>
    </div>
    <div className="preference">
      <div><strong>{tr("诊断信息")}</strong><p>{tr("仅复制版本、运行环境和偏好状态，不含路径、账号或私人内容。")}</p></div>
      <button className="btn-secondary" onClick={()=>void copy()}>{copied?tr("已复制"):tr("复制诊断信息")}</button>
    </div>
    {help && <Modal open title={tr('使用说明')} onClose={()=>setHelp(false)}>
      <div className="space-y-4 text-sm leading-relaxed">
        {[
          [tr('平台与目录'),tr('在「平台与目录」选择常用工具，展开平台调整路径，然后点「保存设置」。共享目录只扫描一次，编辑时会影响共用它的工具。')],
          ['Skills', tr('从 Skills 打开副本，先看差异再同步。可以为不同平台保留有意的差异。覆盖和修复前会归档原件。')],
          ['Prompts', tr('在正文中写 {{主题}}，复制时填写。点击托盘图标或按下快捷键打开快速复制。')],
          [tr('版本库'),tr('版本库可离线保存 Skill 历史。换机时先在旧设备推送，再在新设备拉取并预览恢复。常规 ZIP 备份不包含版本库历史。')],
          [tr('检查更新'),tr('安装版升级前从托盘退出，再运行安装程序。便携版请保留程序旁的 data 文件夹。')]
        ].map(([title,body])=><div key={title}><h4 className="font-semibold">{title}</h4><p>{body}</p></div>)}
      </div>
    </Modal>}
    {d.portable && <p className="library-note">{tr("便携版无需卸载。退出后保留 data 目录，再移除程序文件。")}</p>}
    {d.installed && <div className="preference">
      <div><strong>{tr("卸载 Quill")}</strong><p>{tr("打开 Windows 卸载向导。建议先备份，默认保留用户数据和外部 Skill。")}</p></div>
      <button className="btn-danger" disabled={pending} onClick={()=> {
        if (confirm(tr("退出 Quill 并启动卸载向导？请先保存工作。"))) void api.action('uninstall').catch(e => showError(e))
      }}>{tr("卸载 Quill")}</button>
    </div>}
  </section>
}
