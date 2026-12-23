import { tr } from '../lib/i18n'
import { useEffect, useState } from 'react'
import type { SetupLink, SyncTools } from '@shared/types'
import { formatError } from '../lib/errors'

const api = window.quill.library

export default function SyncSetup({ login }: { login: (manager: boolean) => void }) {
  const [tools, setTools] = useState<SyncTools>()
  const [error, setError] = useState('')
  function detect() {
    setError('')
    setTools(undefined)
    void api.environment().then(setTools).catch(e => setError(formatError(e)))
  }
  useEffect(detect, [])
  const visit = (link: SetupLink) => api.setup(link).catch(e => setError(formatError(e)))
  return <section className="library-box space-y-2">
    <div className="flex flex-wrap items-center gap-2">
      <h3 className="mr-auto">{tr("1 · 准备 GitHub 同步")}</h3>
      <button className="btn-ghost" onClick={detect}>{tr("重新检测")}</button>
      {tools?.git && tools.manager && <button className="btn-secondary" onClick={() => login(true)}>{tr("用浏览器登录")}</button>}
      {tools?.git && tools.gh && <button className="btn-secondary" onClick={() => login(false)}>{tr("用 GitHub CLI 登录")}</button>}
    </div>
    {tools ? <>
      <p className="library-note">Git {tools.git ? tr("已安装") : tr("未检测到")} {tr("· Git 凭据管理器")} {tools.manager ? tr("可用") : tr("未检测到")} · GitHub CLI {tools.gh ? tr("可用") : tr("未检测到（可选）")}</p>
      {!tools.git || (!tools.manager && !tools.gh) ? <div className="flex flex-wrap items-center gap-2">
        <p className="library-note mr-auto">{tools.git ? tr("需要一种登录工具。") : tr("请安装 Git for Windows 并保留凭据管理器。")}{tr("安装后从托盘退出再启动。本地功能可直接使用。")}</p>
        <button className="btn-secondary" onClick={() => visit(tools.git ? 'gh' : 'git')}>{tools.git ? tr("下载 GitHub CLI") : tr("下载 Git for Windows")}</button>
      </div> : <p className="library-note">{tr("已有登录可直接检查连接。")}{tools.gh && tools.manager && tr("优先使用 GitHub CLI，未登录时尝试 Git 凭据管理器。")}</p>}
    </> : !error && <p className="library-note">{tr("正在检测本机工具…")}</p>}
    {error && <p className="library-error" role="alert">{error}</p>}
  </section>
}
